import asyncio
import csv
import io
import json
import logging
import os
import secrets
from datetime import date, datetime
from typing import Optional

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlmodel import select

from . import auth, backup, notifications, tmdb, totp
from .db import (
    SUGGESTION_ACCEPTED,
    SUGGESTION_DISMISSED,
    SUGGESTION_PENDING,
    VALID_STATUSES,
    Suggestion,
    User,
    WatchlistItem,
    get_session,
    init_db,
)
from .known_providers import KNOWN_PROVIDERS_DE
from .regions import COMMON_REGIONS

logger = logging.getLogger("watchlist")

app = FastAPI(title="Watchlist Home Service")

# The Firefox extension calls this API from a moz-extension:// origin, and
# the browser-based web UI may be opened from any host/port during local
# testing, so CORS is wide open here. Per-account auth (session cookie or
# Authorization header, see auth.py) is what actually protects the data.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# How often the background job re-checks default-region (DE) availability
# for every watchlist item (across all accounts), in hours. Set
# REFRESH_INTERVAL_HOURS=0 to disable the background job entirely and rely
# only on manual "Neu pruefen" clicks.
REFRESH_INTERVAL_HOURS = float(os.environ.get("REFRESH_INTERVAL_HOURS", "24"))

_background_task: Optional[asyncio.Task] = None


def _maybe_notify_new_availability(session, item: WatchlistItem, old_providers_json: Optional[str], new_providers: dict) -> None:
    """If `new_providers` adds any provider that wasn't there before, and
    the item's owner either has no subscription list configured (then any
    new provider counts) or has that provider on their subscribed-services
    list, send them a notification. No-op if the owner has no notification
    channel configured either - notify_user() itself handles that.
    """
    if not item.user_id:
        return

    old_providers = json.loads(old_providers_json) if old_providers_json else None
    newly = notifications.newly_available_providers(old_providers, new_providers)
    if not newly:
        return

    owner = session.get(User, item.user_id)
    if not owner:
        return

    subscribed = json.loads(owner.subscribed_providers_json) if owner.subscribed_providers_json else []
    relevant = [p for p in newly if p in subscribed] if subscribed else newly
    if not relevant:
        return

    year_suffix = f" ({item.year})" if item.year else ""
    notifications.notify_user(
        owner,
        title=f"{item.title} ist jetzt verfuegbar!",
        message=f"{item.title}{year_suffix} ist jetzt bei {', '.join(relevant)} verfuegbar.",
    )


def _maybe_notify_release(session, item: WatchlistItem) -> None:
    """If this item has a cached release_date in the past (or today) and we
    haven't already notified about it, send one "ist jetzt erschienen"
    notification and mark it as sent. Uses only the already-cached
    release_date - no extra TMDb call, so this is safe to run on every
    background refresh pass regardless of how many items there are.
    """
    if not item.user_id or not item.release_date or item.release_notified:
        return

    try:
        release = date.fromisoformat(item.release_date)
    except ValueError:
        return
    if release > date.today():
        return

    owner = session.get(User, item.user_id)
    if owner:
        year_suffix = f" ({item.year})" if item.year else ""
        notifications.notify_user(
            owner,
            title=f"{item.title} ist jetzt erschienen!",
            message=f"{item.title}{year_suffix} ist seit {item.release_date} erschienen/veroeffentlicht.",
        )

    item.release_notified = True
    session.add(item)


async def _refresh_one(item_id: int) -> None:
    """Re-check default-region availability for a single item, save it, and
    notify the owner if a subscribed service newly carries it (or if the
    title has just been released). Swallows TMDb errors so one bad lookup
    doesn't stop the whole batch.
    """
    with get_session() as session:
        item = session.get(WatchlistItem, item_id)
        if not item:
            return

        _maybe_notify_release(session, item)

        try:
            providers = await tmdb.get_watch_providers(item.media_type, item.tmdb_id)
        except tmdb.TMDbError as e:
            logger.warning("Auto-refresh fuer '%s' (id=%s) fehlgeschlagen: %s", item.title, item.id, e)
            session.commit()  # still persist the release-reminder flag set above, if any
            return

        _maybe_notify_new_availability(session, item, item.providers_json, providers)

        item.providers_json = json.dumps(providers)
        item.providers_checked_at = datetime.utcnow()
        session.add(item)
        session.commit()


async def _refresh_all_once() -> None:
    # Watch-provider data (DE availability) is the same for a given title
    # regardless of whose watchlist it's on, so this still refreshes every
    # item across every account in one pass rather than per-user.
    with get_session() as session:
        ids = [i.id for i in session.exec(select(WatchlistItem)).all()]

    logger.info("Auto-refresh: pruefe %d Eintraege (Region %s)...", len(ids), tmdb.DEFAULT_REGION)
    for item_id in ids:
        await _refresh_one(item_id)
        # Small delay between calls to stay well clear of TMDb's rate limits
        # when the watchlist has many entries.
        await asyncio.sleep(0.3)
    logger.info("Auto-refresh: fertig.")


async def _background_refresh_loop() -> None:
    # Run once shortly after startup, then on a fixed interval.
    await asyncio.sleep(30)
    while True:
        try:
            await _refresh_all_once()
        except Exception:
            logger.exception("Auto-refresh-Durchlauf fehlgeschlagen, versuche es beim naechsten Intervall erneut.")
        await asyncio.sleep(REFRESH_INTERVAL_HOURS * 3600)


_backup_task: Optional[asyncio.Task] = None


async def _background_backup_loop() -> None:
    # Give the app a minute to finish starting up before the first backup,
    # then run on a fixed interval. create_backup() does blocking file I/O
    # and a sqlite snapshot, so it runs in a worker thread (asyncio.to_thread)
    # rather than blocking the event loop (and therefore every request)
    # while it writes a potentially large file.
    await asyncio.sleep(60)
    while True:
        try:
            await asyncio.to_thread(backup.create_backup)
        except Exception:
            logger.exception("Backup fehlgeschlagen, versuche es beim naechsten Intervall erneut.")
        await asyncio.sleep(backup.BACKUP_INTERVAL_HOURS * 3600)


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    global _background_task, _backup_task
    if REFRESH_INTERVAL_HOURS > 0:
        _background_task = asyncio.create_task(_background_refresh_loop())
        logger.info("Automatische Verfuegbarkeitspruefung aktiv (alle %sh).", REFRESH_INTERVAL_HOURS)
    else:
        logger.info("Automatische Verfuegbarkeitspruefung deaktiviert (REFRESH_INTERVAL_HOURS=0).")

    if backup.BACKUP_DIR and backup.BACKUP_INTERVAL_HOURS > 0:
        _backup_task = asyncio.create_task(_background_backup_loop())
        logger.info(
            "Automatisches Backup aktiv (alle %sh nach %s, verschluesselt: %s).",
            backup.BACKUP_INTERVAL_HOURS,
            backup.BACKUP_DIR,
            bool(backup.BACKUP_ENCRYPTION_KEY),
        )
    else:
        logger.info("Automatisches Backup deaktiviert (BACKUP_DIR nicht gesetzt oder BACKUP_INTERVAL_HOURS=0).")


@app.on_event("shutdown")
def on_shutdown() -> None:
    if _background_task:
        _background_task.cancel()
    if _backup_task:
        _backup_task.cancel()


# ---------- Schemas ----------


class AddItemRequest(BaseModel):
    tmdb_id: int
    media_type: str  # "movie" | "tv"
    shared: bool = False  # True = add to the server-wide shared/family list instead of this account's own


class UpdateItemRequest(BaseModel):
    status: Optional[str] = None
    rating: Optional[int] = None
    notes: Optional[str] = None
    watched_season: Optional[int] = None
    watched_episode: Optional[int] = None


class LoginRequest(BaseModel):
    username: str
    password: str


class ProvidersUpdate(BaseModel):
    subscribed: list[str]


class NotificationSettings(BaseModel):
    email: Optional[str] = None
    ntfy_topic: Optional[str] = None


class PublicShareSettings(BaseModel):
    enabled: bool
    regenerate: bool = False  # only meaningful with enabled=True: issue a new token, invalidating the old link


class PublicWatchlistItemOut(BaseModel):
    """Deliberately a smaller shape than WatchlistItemOut: no notes (those
    feel more private than the rest, even for a list the account owner
    chose to share), and no internal id (nothing here is editable anyway).
    """
    title: str
    media_type: str
    year: Optional[str]
    poster_url: Optional[str]
    overview: Optional[str]
    providers: Optional[dict]
    status: str
    rating: Optional[int]
    genres: list[str]
    release_date: Optional[str]


def _to_public_out(item: WatchlistItem) -> PublicWatchlistItemOut:
    return PublicWatchlistItemOut(
        title=item.title,
        media_type=item.media_type,
        year=item.year,
        poster_url=item.poster_url,
        overview=item.overview,
        providers=json.loads(item.providers_json) if item.providers_json else None,
        status=item.status or "geplant",
        rating=item.rating,
        genres=json.loads(item.genres_json) if item.genres_json else [],
        release_date=item.release_date,
    )


class SuggestRequest(BaseModel):
    to_username: str


class WatchlistItemOut(BaseModel):
    id: int
    tmdb_id: int
    media_type: str
    title: str
    original_title: Optional[str]
    year: Optional[str]
    overview: Optional[str]
    poster_url: Optional[str]
    providers: Optional[dict]
    providers_checked_at: Optional[str]
    status: str
    rating: Optional[int]
    notes: Optional[str]
    genres: list[str]
    release_date: Optional[str]
    runtime_minutes: Optional[int]
    watched_season: Optional[int]
    watched_episode: Optional[int]
    is_shared: bool
    added_by_username: Optional[str]
    added_at: str


class SuggestionOut(BaseModel):
    id: int
    tmdb_id: int
    media_type: str
    title: str
    year: Optional[str]
    poster_url: Optional[str]
    from_username: str
    created_at: str


def _to_out(item: WatchlistItem, added_by_username: Optional[str] = None) -> WatchlistItemOut:
    return WatchlistItemOut(
        id=item.id,
        tmdb_id=item.tmdb_id,
        media_type=item.media_type,
        title=item.title,
        original_title=item.original_title,
        year=item.year,
        overview=item.overview,
        poster_url=item.poster_url,
        providers=json.loads(item.providers_json) if item.providers_json else None,
        providers_checked_at=item.providers_checked_at.isoformat() if item.providers_checked_at else None,
        status=item.status or "geplant",
        rating=item.rating,
        notes=item.notes,
        genres=json.loads(item.genres_json) if item.genres_json else [],
        release_date=item.release_date,
        runtime_minutes=item.runtime_minutes,
        watched_season=item.watched_season,
        watched_episode=item.watched_episode,
        is_shared=item.is_shared,
        added_by_username=added_by_username if item.is_shared else None,
        added_at=item.added_at.isoformat(),
    )


def _make_watchlist_item(user_id: int, details: dict) -> WatchlistItem:
    """Build a new WatchlistItem from a tmdb.get_details()-shaped dict. Pops
    the "genres" key (a plain list) since the model stores it pre-encoded
    as genres_json - every other key in `details` maps 1:1 to a model
    field.
    """
    details = dict(details)
    genres = details.pop("genres", None)
    item = WatchlistItem(user_id=user_id, **details)
    item.genres_json = json.dumps(genres) if genres else None
    return item


def _resolve_added_by(session, item: WatchlistItem) -> Optional[str]:
    """Username to show as "hinzugefuegt von ..." for a shared-list item.
    Only ever looked up for is_shared items (see _to_out), so this is a
    single extra query at most, not an N+1 concern for the single-item
    endpoints that call it.
    """
    if not item.is_shared or not item.user_id:
        return None
    owner = session.get(User, item.user_id)
    return owner.username if owner else None


def _get_accessible_item_or_404(session, item_id: int, user: User) -> WatchlistItem:
    """Fetch a watchlist item and make sure the logged-in account may see/
    edit it: either it's on the shared/family list (is_shared=True, visible
    and editable by every account), or it belongs to this account
    personally. An item that exists but belongs to someone else's personal
    list is reported as 404, not 403 - don't reveal that the id exists on
    another account.
    """
    item = session.get(WatchlistItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Nicht gefunden.")
    if item.is_shared:
        return item
    if item.user_id != user.id:
        raise HTTPException(status_code=404, detail="Nicht gefunden.")
    return item


# ---------- Login (per-account session; accounts are created via the CLI, see app/manage.py) ----------


def _issue_session(response: Response, user: User) -> dict:
    token = auth.create_session(user.id)
    response.set_cookie(
        key=auth.SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=auth.COOKIE_SECURE,
        samesite="lax",
        max_age=auth.SESSION_TTL_SECONDS,
        path="/",
    )
    # The token is also returned in the body for the Firefox extension,
    # which stores it and sends it back as "Authorization: Bearer <token>"
    # (a moz-extension:// context can't rely on this cookie being sent).
    # The web UI ignores this field and relies on the cookie instead.
    return {"ok": True, "token": token, "username": user.username}


class TotpLoginRequest(BaseModel):
    pending_token: str
    code: str


@app.post("/api/login")
def login(req: LoginRequest, response: Response):
    with get_session() as session:
        user = session.exec(select(User).where(User.username == req.username)).first()

    if not user or not auth.verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Benutzername oder Passwort falsch.")

    if user.totp_enabled:
        # Password was correct, but this account also requires a TOTP code -
        # don't issue a real session yet. The client exchanges this
        # short-lived pending_token for a session at POST /api/login/totp.
        pending_token = auth.create_pending_2fa(user.id)
        return {"ok": True, "requires_totp": True, "pending_token": pending_token}

    return _issue_session(response, user)


@app.post("/api/login/totp")
def login_totp(req: TotpLoginRequest, response: Response):
    """Second step of login for a 2FA-enabled account: exchanges the
    pending_token from POST /api/login plus a valid TOTP code for a real
    session, identically to a normal login's result.
    """
    user_id = auth.peek_pending_2fa(req.pending_token)
    if user_id is None:
        raise HTTPException(status_code=401, detail="Anmeldevorgang abgelaufen. Bitte erneut einloggen.")

    with get_session() as session:
        user = session.get(User, user_id)

    if not user or not user.totp_enabled or not user.totp_secret:
        auth.consume_pending_2fa(req.pending_token)
        raise HTTPException(status_code=401, detail="Ungueltiger Anmeldevorgang. Bitte erneut einloggen.")

    if not totp.verify_totp(user.totp_secret, req.code):
        if not auth.register_2fa_attempt(req.pending_token):
            raise HTTPException(
                status_code=401, detail="Zu viele Fehlversuche. Bitte erneut einloggen."
            )
        raise HTTPException(status_code=401, detail="Code falsch oder abgelaufen.")

    auth.consume_pending_2fa(req.pending_token)
    return _issue_session(response, user)


@app.post("/api/logout")
def logout(
    response: Response,
    authorization: str = Header(default=""),
    watchlist_session: Optional[str] = Cookie(default=None),
):
    token = None
    if authorization.startswith("Bearer "):
        token = authorization[len("Bearer ") :].strip()
    if not token:
        token = watchlist_session
    auth.destroy_session(token)
    response.delete_cookie(auth.SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(current_user: User = Depends(auth.get_current_user)):
    """Used by the web UI / extension on load to check whether there's
    already a valid session, and to show which account is logged in."""
    return {"username": current_user.username}


# ---------- Search (TMDb passthrough) ----------


@app.get("/api/search")
async def search(q: str, current_user: User = Depends(auth.get_current_user)):
    if not q or len(q.strip()) < 2:
        raise HTTPException(status_code=400, detail="Suchbegriff zu kurz.")
    try:
        return await tmdb.search_multi(q.strip())
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/tmdb/{media_type}/{tmdb_id}")
async def tmdb_details(
    media_type: str, tmdb_id: int, current_user: User = Depends(auth.get_current_user)
):
    """Full TMDb details (incl. overview + genres) for a title that may not
    be on any watchlist yet - used by the "Aehnliche Titel"/search-result
    detail expand-on-click, which needs richer info than the compact
    recommendation/search result already shown (that one only has
    overview, not genres).
    """
    if media_type not in ("movie", "tv"):
        raise HTTPException(status_code=400, detail="media_type muss 'movie' oder 'tv' sein.")
    try:
        return await tmdb.get_details(media_type, tmdb_id)
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- Watchlist CRUD (every item is scoped to the logged-in account) ----------


@app.get("/api/watchlist")
def list_watchlist(
    scope: str = "mine", current_user: User = Depends(auth.get_current_user)
) -> list[WatchlistItemOut]:
    """scope=mine (default): this account's own, personal items. scope=shared:
    the single server-wide shared/family list, visible identically to every
    account.
    """
    if scope not in ("mine", "shared"):
        raise HTTPException(status_code=400, detail="scope muss 'mine' oder 'shared' sein.")

    with get_session() as session:
        if scope == "shared":
            items = session.exec(
                select(WatchlistItem)
                .where(WatchlistItem.is_shared == True)  # noqa: E712 - SQLModel/SQLAlchemy wants `== True`
                .order_by(WatchlistItem.added_at.desc())
            ).all()
            usernames = {
                u.id: u.username
                for u in session.exec(select(User)).all()
            }
            return [_to_out(i, added_by_username=usernames.get(i.user_id)) for i in items]

        items = session.exec(
            select(WatchlistItem)
            .where(WatchlistItem.user_id == current_user.id, WatchlistItem.is_shared == False)  # noqa: E712
            .order_by(WatchlistItem.added_at.desc())
        ).all()
        return [_to_out(i) for i in items]


@app.post("/api/watchlist")
async def add_to_watchlist(
    req: AddItemRequest, current_user: User = Depends(auth.get_current_user)
) -> WatchlistItemOut:
    if req.media_type not in ("movie", "tv"):
        raise HTTPException(status_code=400, detail="media_type muss 'movie' oder 'tv' sein.")

    with get_session() as session:
        existing_query = select(WatchlistItem).where(
            WatchlistItem.tmdb_id == req.tmdb_id,
            WatchlistItem.media_type == req.media_type,
            WatchlistItem.is_shared == req.shared,  # noqa: E712
        )
        if not req.shared:
            existing_query = existing_query.where(WatchlistItem.user_id == current_user.id)
        existing = session.exec(existing_query).first()
        if existing:
            return _to_out(existing, added_by_username=_resolve_added_by(session, existing))

        try:
            details = await tmdb.get_details(req.media_type, req.tmdb_id)
        except tmdb.TMDbError as e:
            raise HTTPException(status_code=500, detail=str(e))

        item = _make_watchlist_item(current_user.id, details)
        item.is_shared = req.shared

        # Fetch and cache default-region (DE) providers right away so the
        # watchlist view doesn't need a round-trip per item on every load.
        try:
            providers = await tmdb.get_watch_providers(req.media_type, req.tmdb_id)
            item.providers_json = json.dumps(providers)
            item.providers_checked_at = datetime.utcnow()
        except tmdb.TMDbError:
            pass  # still save the item even if the provider lookup fails

        session.add(item)
        session.commit()
        session.refresh(item)
        return _to_out(item, added_by_username=current_user.username if item.is_shared else None)


@app.patch("/api/watchlist/{item_id}")
def update_watchlist_item(
    item_id: int, req: UpdateItemRequest, current_user: User = Depends(auth.get_current_user)
) -> WatchlistItemOut:
    """Partial update for status/rating/notes/episode-progress. Only fields
    actually present in the request body are touched (so e.g. setting a
    rating doesn't require re-sending the current status).
    """
    updates = req.model_dump(exclude_unset=True)

    if "status" in updates and updates["status"] not in VALID_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"status muss einer von {sorted(VALID_STATUSES)} sein.",
        )
    if "rating" in updates and updates["rating"] is not None and not (1 <= updates["rating"] <= 5):
        raise HTTPException(status_code=400, detail="rating muss zwischen 1 und 5 liegen (oder null).")
    for field in ("watched_season", "watched_episode"):
        if field in updates and updates[field] is not None and updates[field] < 0:
            raise HTTPException(status_code=400, detail=f"{field} darf nicht negativ sein.")

    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)
        for field, value in updates.items():
            setattr(item, field, value)
        session.add(item)
        session.commit()
        session.refresh(item)
        return _to_out(item, added_by_username=_resolve_added_by(session, item))


@app.delete("/api/watchlist/{item_id}")
def delete_from_watchlist(item_id: int, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)
        session.delete(item)
        session.commit()
    return {"ok": True}


@app.post("/api/watchlist/{item_id}/refresh")
async def refresh_providers(
    item_id: int, current_user: User = Depends(auth.get_current_user)
) -> WatchlistItemOut:
    """Re-check default-region (DE) availability for one item, and (unlike
    the automatic background refresh, which only re-checks availability to
    keep its TMDb request count down) also re-sync genres/release date in
    case TMDb's metadata changed since the item was added.
    """
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

        try:
            providers = await tmdb.get_watch_providers(item.media_type, item.tmdb_id)
        except tmdb.TMDbError as e:
            raise HTTPException(status_code=500, detail=str(e))

        _maybe_notify_new_availability(session, item, item.providers_json, providers)

        item.providers_json = json.dumps(providers)
        item.providers_checked_at = datetime.utcnow()

        try:
            details = await tmdb.get_details(item.media_type, item.tmdb_id)
            item.genres_json = json.dumps(details["genres"]) if details.get("genres") else None
            item.release_date = details.get("release_date")
            item.runtime_minutes = details.get("runtime_minutes")
        except tmdb.TMDbError:
            pass  # keep whatever genres/release_date/runtime we already had cached

        session.add(item)
        session.commit()
        session.refresh(item)
        return _to_out(item, added_by_username=_resolve_added_by(session, item))


@app.get("/api/watchlist/{item_id}/providers")
async def providers_for_region(
    item_id: int, region: str, current_user: User = Depends(auth.get_current_user)
):
    """Manual, on-demand lookup for a *different* region than the default,
    e.g. when you've switched your VPN to another country and want to check
    availability there. Not cached, always a live TMDb call.
    """
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

    if not region or len(region) != 2:
        raise HTTPException(status_code=400, detail="region muss ein 2-Buchstaben-Laendercode sein, z.B. 'US'.")

    try:
        return await tmdb.get_watch_providers(item.media_type, item.tmdb_id, region=region.upper())
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/watchlist/{item_id}/providers/common")
async def providers_for_common_regions(item_id: int, current_user: User = Depends(auth.get_current_user)):
    """Check availability across a fixed list of common VPN/streaming
    countries (see regions.py) in one go - this is one TMDb request total
    (TMDb returns every region's data in a single response), not one per
    country, so it's cheap enough to run on every click.
    """
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

    codes = [code for code, _ in COMMON_REGIONS]
    labels = dict(COMMON_REGIONS)

    try:
        results = await tmdb.get_watch_providers_multi(item.media_type, item.tmdb_id, codes)
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))

    return [{"label": labels[code], **results[code]} for code in codes]


@app.get("/api/watchlist/{item_id}/trailer")
async def item_trailer(item_id: int, current_user: User = Depends(auth.get_current_user)):
    """YouTube video key of the best available trailer, or null if TMDb has
    none on file. Not cached - trailers are looked up rarely enough (one
    click) that a fresh TMDb call each time is simpler than adding more
    columns/invalidation logic for data that barely ever changes anyway.
    """
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

    try:
        key = await tmdb.get_trailer_key(item.media_type, item.tmdb_id)
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {"youtube_key": key}


@app.get("/api/watchlist/{item_id}/similar")
async def item_similar(item_id: int, current_user: User = Depends(auth.get_current_user)):
    """Titles TMDb recommends alongside this one - same shape as /api/search
    results, so the web UI can reuse its result-card + "+ Watchlist" logic."""
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

    try:
        return await tmdb.get_recommendations(item.media_type, item.tmdb_id)
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/watchlist/export")
def export_watchlist(
    format: str = "json", scope: str = "mine", current_user: User = Depends(auth.get_current_user)
):
    """Download a watchlist as JSON or CSV - a simple personal backup/
    portability option, independent of the server's own (undocumented-here,
    admin-run) SQLite file backup. scope=mine (default): this account's own
    personal items only. scope=shared: the server-wide shared list.
    """
    if format not in ("json", "csv"):
        raise HTTPException(status_code=400, detail="format muss 'json' oder 'csv' sein.")
    if scope not in ("mine", "shared"):
        raise HTTPException(status_code=400, detail="scope muss 'mine' oder 'shared' sein.")

    with get_session() as session:
        query = select(WatchlistItem).where(WatchlistItem.is_shared == (scope == "shared"))  # noqa: E712
        if scope == "mine":
            query = query.where(WatchlistItem.user_id == current_user.id)
        items = session.exec(query.order_by(WatchlistItem.added_at.desc())).all()
        usernames = {u.id: u.username for u in session.exec(select(User)).all()} if scope == "shared" else {}
        rows = [_to_out(i, added_by_username=usernames.get(i.user_id)).model_dump() for i in items]

    if format == "json":
        return JSONResponse(
            content=rows,
            headers={"Content-Disposition": "attachment; filename=watchlist.json"},
        )

    # CSV: flatten the nested/list fields (providers, genres) into plain
    # strings so the file opens cleanly in any spreadsheet app.
    fieldnames = [
        "id", "tmdb_id", "media_type", "title", "original_title", "year",
        "status", "rating", "notes", "genres", "release_date", "runtime_minutes",
        "watched_season", "watched_episode", "added_by_username", "added_at",
    ]
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        row = dict(row)
        row["genres"] = ", ".join(row.get("genres") or [])
        writer.writerow(row)

    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=watchlist.csv"},
    )


# ---------- Public read-only share link (opt-in, unauthenticated) ----------


@app.get("/api/account/public-share")
def get_public_share(current_user: User = Depends(auth.get_current_user)):
    return {"enabled": bool(current_user.public_share_token), "token": current_user.public_share_token}


@app.put("/api/account/public-share")
def set_public_share(req: PublicShareSettings, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        user = session.get(User, current_user.id)
        if req.enabled:
            if not user.public_share_token or req.regenerate:
                # A collision is astronomically unlikely (32 random bytes),
                # but loop just in case rather than trust that blindly.
                while True:
                    candidate = secrets.token_urlsafe(32)
                    clash = session.exec(
                        select(User).where(User.public_share_token == candidate)
                    ).first()
                    if not clash:
                        break
                user.public_share_token = candidate
        else:
            user.public_share_token = None
        session.add(user)
        session.commit()
        return {"enabled": bool(user.public_share_token), "token": user.public_share_token}


@app.get("/api/public/{token}")
def public_watchlist(token: str):
    """Unauthenticated: knowing the token is the only access control. Only
    ever returns the one account's own personal list (never the shared
    list, never other accounts' data) - and only if that account currently
    has sharing enabled (public_share_token set).
    """
    with get_session() as session:
        user = session.exec(select(User).where(User.public_share_token == token)).first()
        if not user:
            raise HTTPException(status_code=404, detail="Nicht gefunden oder nicht mehr freigegeben.")

        items = session.exec(
            select(WatchlistItem)
            .where(WatchlistItem.user_id == user.id, WatchlistItem.is_shared == False)  # noqa: E712
            .order_by(WatchlistItem.added_at.desc())
        ).all()
        return {"username": user.username, "items": [_to_public_out(i).model_dump() for i in items]}


@app.get("/share/{token}")
def public_share_page(token: str):
    """Serves the same static page regardless of whether `token` is valid -
    the page itself calls GET /api/public/{token} and shows a "not found"
    state client-side if it 404s, so an invalid/revoked link doesn't leak
    anything through a different server response shape.
    """
    return FileResponse("app/static/public.html")


# ---------- Account settings: subscribed streaming services ----------


@app.get("/api/providers/known")
def list_known_providers():
    return KNOWN_PROVIDERS_DE


@app.get("/api/account/providers")
def get_subscribed_providers(current_user: User = Depends(auth.get_current_user)):
    subscribed = (
        json.loads(current_user.subscribed_providers_json) if current_user.subscribed_providers_json else []
    )
    return {"subscribed": subscribed}


@app.put("/api/account/providers")
def set_subscribed_providers(req: ProvidersUpdate, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        user = session.get(User, current_user.id)
        user.subscribed_providers_json = json.dumps(sorted(set(req.subscribed)))
        session.add(user)
        session.commit()
    return {"ok": True}


# ---------- Account settings: notifications ----------


@app.get("/api/account/notifications")
def get_notification_settings(current_user: User = Depends(auth.get_current_user)):
    return {"email": current_user.notify_email, "ntfy_topic": current_user.notify_ntfy_topic}


@app.put("/api/account/notifications")
def set_notification_settings(req: NotificationSettings, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        user = session.get(User, current_user.id)
        user.notify_email = (req.email or "").strip() or None
        user.notify_ntfy_topic = (req.ntfy_topic or "").strip() or None
        session.add(user)
        session.commit()
    return {"ok": True}


# ---------- Account settings: two-factor login (TOTP) ----------


class TotpConfirmRequest(BaseModel):
    code: str


class TotpDisableRequest(BaseModel):
    password: str


@app.get("/api/account/2fa")
def get_2fa_status(current_user: User = Depends(auth.get_current_user)):
    return {"enabled": current_user.totp_enabled}


@app.post("/api/account/2fa/setup")
def setup_2fa(current_user: User = Depends(auth.get_current_user)):
    """Starts (or restarts) 2FA setup: generates a new secret and stores it,
    but does NOT enable 2FA yet - that only happens once the user proves
    they've actually configured their authenticator app correctly by
    submitting a valid code to /api/account/2fa/confirm. Calling this again
    before confirming simply replaces the pending secret.
    """
    secret = totp.generate_secret()
    with get_session() as session:
        user = session.get(User, current_user.id)
        user.totp_secret = secret
        user.totp_enabled = False
        session.add(user)
        session.commit()
    return {"secret": secret, "otpauth_uri": totp.otpauth_uri(secret, current_user.username)}


@app.post("/api/account/2fa/confirm")
def confirm_2fa(req: TotpConfirmRequest, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        user = session.get(User, current_user.id)
        if not user.totp_secret:
            raise HTTPException(
                status_code=400, detail="Kein 2FA-Setup begonnen. Bitte zuerst 2FA-Einrichtung starten."
            )
        if not totp.verify_totp(user.totp_secret, req.code):
            raise HTTPException(status_code=400, detail="Code falsch. Bitte erneut versuchen.")
        user.totp_enabled = True
        session.add(user)
        session.commit()
    return {"ok": True, "enabled": True}


@app.post("/api/account/2fa/disable")
def disable_2fa(req: TotpDisableRequest, current_user: User = Depends(auth.get_current_user)):
    """Requires re-entering the account password (not just an active
    session) before turning 2FA off, since this is a security-reducing
    action - a session alone (e.g. left open on a shared/public device)
    shouldn't be enough to disable the account's second factor.
    """
    with get_session() as session:
        user = session.get(User, current_user.id)
        if not auth.verify_password(req.password, user.password_hash):
            raise HTTPException(status_code=401, detail="Passwort falsch.")
        user.totp_enabled = False
        user.totp_secret = None
        session.add(user)
        session.commit()
    return {"ok": True, "enabled": False}


# ---------- Suggestions between accounts ----------


@app.get("/api/users")
def list_other_users(current_user: User = Depends(auth.get_current_user)):
    """Other accounts on this server, for the "suggest to..." picker. Just
    usernames - nothing else about another account is exposed here.
    """
    with get_session() as session:
        users = session.exec(select(User).where(User.id != current_user.id)).all()
    return [{"username": u.username} for u in users]


@app.post("/api/watchlist/{item_id}/suggest")
def suggest_to_user(
    item_id: int, req: SuggestRequest, current_user: User = Depends(auth.get_current_user)
):
    with get_session() as session:
        item = _get_accessible_item_or_404(session, item_id, current_user)

        target = session.exec(select(User).where(User.username == req.to_username)).first()
        if not target:
            raise HTTPException(status_code=404, detail="Konto nicht gefunden.")
        if target.id == current_user.id:
            raise HTTPException(status_code=400, detail="Kann nicht an das eigene Konto vorgeschlagen werden.")

        existing = session.exec(
            select(Suggestion).where(
                Suggestion.to_user_id == target.id,
                Suggestion.tmdb_id == item.tmdb_id,
                Suggestion.media_type == item.media_type,
                Suggestion.status == SUGGESTION_PENDING,
            )
        ).first()
        if existing:
            return {"ok": True, "already_suggested": True}

        suggestion = Suggestion(
            tmdb_id=item.tmdb_id,
            media_type=item.media_type,
            title=item.title,
            year=item.year,
            poster_url=item.poster_url,
            from_user_id=current_user.id,
            to_user_id=target.id,
        )
        session.add(suggestion)
        session.commit()
    return {"ok": True}


@app.get("/api/suggestions")
def list_suggestions(current_user: User = Depends(auth.get_current_user)) -> list[SuggestionOut]:
    with get_session() as session:
        rows = session.exec(
            select(Suggestion)
            .where(Suggestion.to_user_id == current_user.id, Suggestion.status == SUGGESTION_PENDING)
            .order_by(Suggestion.created_at.desc())
        ).all()
        out = []
        for s in rows:
            sender = session.get(User, s.from_user_id)
            out.append(
                SuggestionOut(
                    id=s.id,
                    tmdb_id=s.tmdb_id,
                    media_type=s.media_type,
                    title=s.title,
                    year=s.year,
                    poster_url=s.poster_url,
                    from_username=sender.username if sender else "?",
                    created_at=s.created_at.isoformat(),
                )
            )
        return out


@app.post("/api/suggestions/{suggestion_id}/accept")
async def accept_suggestion(
    suggestion_id: int, current_user: User = Depends(auth.get_current_user)
) -> WatchlistItemOut:
    with get_session() as session:
        suggestion = session.get(Suggestion, suggestion_id)
        if not suggestion or suggestion.to_user_id != current_user.id or suggestion.status != SUGGESTION_PENDING:
            raise HTTPException(status_code=404, detail="Vorschlag nicht gefunden.")

        existing = session.exec(
            select(WatchlistItem).where(
                WatchlistItem.user_id == current_user.id,
                WatchlistItem.tmdb_id == suggestion.tmdb_id,
                WatchlistItem.media_type == suggestion.media_type,
            )
        ).first()
        if existing:
            suggestion.status = SUGGESTION_ACCEPTED
            session.add(suggestion)
            session.commit()
            return _to_out(existing)

        try:
            details = await tmdb.get_details(suggestion.media_type, suggestion.tmdb_id)
        except tmdb.TMDbError:
            # Fall back to the snapshot taken when the suggestion was made,
            # rather than failing the whole accept just because TMDb is
            # briefly unreachable.
            details = {
                "tmdb_id": suggestion.tmdb_id,
                "media_type": suggestion.media_type,
                "title": suggestion.title,
                "original_title": None,
                "year": suggestion.year,
                "overview": None,
                "poster_url": suggestion.poster_url,
            }

        item = _make_watchlist_item(current_user.id, details)
        try:
            providers = await tmdb.get_watch_providers(suggestion.media_type, suggestion.tmdb_id)
            item.providers_json = json.dumps(providers)
            item.providers_checked_at = datetime.utcnow()
        except tmdb.TMDbError:
            pass

        session.add(item)
        suggestion.status = SUGGESTION_ACCEPTED
        session.add(suggestion)
        session.commit()
        session.refresh(item)
        return _to_out(item)


@app.post("/api/suggestions/{suggestion_id}/dismiss")
def dismiss_suggestion(suggestion_id: int, current_user: User = Depends(auth.get_current_user)):
    with get_session() as session:
        suggestion = session.get(Suggestion, suggestion_id)
        if not suggestion or suggestion.to_user_id != current_user.id:
            raise HTTPException(status_code=404, detail="Vorschlag nicht gefunden.")
        suggestion.status = SUGGESTION_DISMISSED
        session.add(suggestion)
        session.commit()
    return {"ok": True}


# ---------- Simple health check (no auth, useful for the VM's reverse proxy) ----------


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ---------- Static web UI ----------

app.mount("/static", StaticFiles(directory="app/static"), name="static")


@app.get("/")
def index():
    return FileResponse("app/static/index.html")
