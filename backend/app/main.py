import json
from datetime import datetime
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlmodel import select

from . import tmdb
from .auth import require_api_key
from .db import WatchlistItem, get_session, init_db

app = FastAPI(title="Watchlist Home Service")

# The Firefox extension calls this API from a moz-extension:// origin, and
# the browser-based web UI may be opened from any host/port during local
# testing, so CORS is wide open here. The X-API-Key requirement is what
# actually protects the data, not CORS.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


# ---------- Schemas ----------


class AddItemRequest(BaseModel):
    tmdb_id: int
    media_type: str  # "movie" | "tv"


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
    added_at: str


def _to_out(item: WatchlistItem) -> WatchlistItemOut:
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
        added_at=item.added_at.isoformat(),
    )


# ---------- Search (TMDb passthrough) ----------


@app.get("/api/search", dependencies=[Depends(require_api_key)])
async def search(q: str):
    if not q or len(q.strip()) < 2:
        raise HTTPException(status_code=400, detail="Suchbegriff zu kurz.")
    try:
        return await tmdb.search_multi(q.strip())
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- Watchlist CRUD ----------


@app.get("/api/watchlist", dependencies=[Depends(require_api_key)])
def list_watchlist() -> list[WatchlistItemOut]:
    with get_session() as session:
        items = session.exec(select(WatchlistItem).order_by(WatchlistItem.added_at.desc())).all()
        return [_to_out(i) for i in items]


@app.post("/api/watchlist", dependencies=[Depends(require_api_key)])
async def add_to_watchlist(req: AddItemRequest) -> WatchlistItemOut:
    if req.media_type not in ("movie", "tv"):
        raise HTTPException(status_code=400, detail="media_type muss 'movie' oder 'tv' sein.")

    with get_session() as session:
        existing = session.exec(
            select(WatchlistItem).where(
                WatchlistItem.tmdb_id == req.tmdb_id, WatchlistItem.media_type == req.media_type
            )
        ).first()
        if existing:
            return _to_out(existing)

        try:
            details = await tmdb.get_details(req.media_type, req.tmdb_id)
        except tmdb.TMDbError as e:
            raise HTTPException(status_code=500, detail=str(e))

        item = WatchlistItem(**details)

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
        return _to_out(item)


@app.delete("/api/watchlist/{item_id}", dependencies=[Depends(require_api_key)])
def delete_from_watchlist(item_id: int):
    with get_session() as session:
        item = session.get(WatchlistItem, item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Nicht gefunden.")
        session.delete(item)
        session.commit()
    return {"ok": True}


@app.post("/api/watchlist/{item_id}/refresh", dependencies=[Depends(require_api_key)])
async def refresh_providers(item_id: int) -> WatchlistItemOut:
    """Re-check default-region (DE) availability for one item."""
    with get_session() as session:
        item = session.get(WatchlistItem, item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Nicht gefunden.")

        try:
            providers = await tmdb.get_watch_providers(item.media_type, item.tmdb_id)
        except tmdb.TMDbError as e:
            raise HTTPException(status_code=500, detail=str(e))

        item.providers_json = json.dumps(providers)
        item.providers_checked_at = datetime.utcnow()
        session.add(item)
        session.commit()
        session.refresh(item)
        return _to_out(item)


@app.get("/api/watchlist/{item_id}/providers", dependencies=[Depends(require_api_key)])
async def providers_for_region(item_id: int, region: str):
    """Manual, on-demand lookup for a *different* region than the default,
    e.g. when you've switched your VPN to another country and want to check
    availability there. Not cached, always a live TMDb call.
    """
    with get_session() as session:
        item = session.get(WatchlistItem, item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Nicht gefunden.")

    if not region or len(region) != 2:
        raise HTTPException(status_code=400, detail="region muss ein 2-Buchstaben-Laendercode sein, z.B. 'US'.")

    try:
        return await tmdb.get_watch_providers(item.media_type, item.tmdb_id, region=region.upper())
    except tmdb.TMDbError as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- Simple health check (no auth, useful for the VM's reverse proxy) ----------


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ---------- Static web UI ----------

app.mount("/static", StaticFiles(directory="app/static"), name="static")


@app.get("/")
def index():
    return FileResponse("app/static/index.html")
