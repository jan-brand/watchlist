"""Database setup and models for the watchlist service."""
import os
import sqlite3
from datetime import datetime
from typing import Optional

from sqlmodel import SQLModel, Field, create_engine, Session

DATABASE_URL = "sqlite:///./data/watchlist.db"
DB_FILE_PATH = "./data/watchlist.db"

# check_same_thread=False is fine here: FastAPI's default sync endpoints run
# each request in its own worker thread, and SQLite handles that fine for a
# single-instance, low-concurrency home service.
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})

STATUS_PLANNED = "geplant"
STATUS_WATCHING = "schaue"
STATUS_DONE = "fertig"
VALID_STATUSES = {STATUS_PLANNED, STATUS_WATCHING, STATUS_DONE}

SUGGESTION_PENDING = "pending"
SUGGESTION_ACCEPTED = "accepted"
SUGGESTION_DISMISSED = "dismissed"


class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True)
    password_hash: str
    created_at: datetime = Field(default_factory=datetime.utcnow)

    # JSON-encoded list of provider names (as TMDb/JustWatch spells them,
    # e.g. "Netflix", "Amazon Prime Video") this account is subscribed to.
    # Used to highlight "you already have this" in badges and to filter
    # which new-availability notifications actually get sent.
    subscribed_providers_json: Optional[str] = None

    # Notification targets - either/both can be set. Empty/None disables
    # that channel for this account.
    notify_email: Optional[str] = None
    notify_ntfy_topic: Optional[str] = None

    # Opt-in, unauthenticated read-only share link (see /share/{token} and
    # GET /api/public/{token}). None = sharing disabled. A random,
    # unguessable token (see totp.py's shared secrets.token_urlsafe usage
    # pattern) - knowing it is the only "auth" for that read-only view.
    public_share_token: Optional[str] = Field(default=None, index=True, unique=True)

    # TOTP two-factor auth (RFC 6238). totp_secret is set as soon as setup
    # starts (see /api/account/2fa/setup) but totp_enabled stays False until
    # confirmed with a valid code (/api/account/2fa/confirm) - this avoids
    # locking an account out from a setup that was never actually finished
    # (e.g. the authenticator app was never actually configured correctly).
    totp_secret: Optional[str] = None
    totp_enabled: bool = Field(default=False)


class WatchlistItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)

    # Nullable (not a hard FK constraint at the SQLite level) so that a
    # pre-multi-account database can be migrated in place without crashing
    # on old rows that have no owner yet.
    user_id: Optional[int] = Field(default=None, foreign_key="user.id", index=True)

    tmdb_id: int = Field(index=True)
    media_type: str  # "movie" or "tv"
    title: str
    original_title: Optional[str] = None
    year: Optional[str] = None
    overview: Optional[str] = None
    poster_url: Optional[str] = None

    # Cached DE (or whatever TMDB_REGION is set to) watch providers, stored as
    # a JSON string so we don't need a separate table for a prototype.
    providers_json: Optional[str] = None
    providers_checked_at: Optional[datetime] = None

    # "geplant" | "schaue" | "fertig" - see VALID_STATUSES. Stored as plain
    # text rather than a DB-level enum so SQLite ALTER TABLE migration stays
    # simple; validated in the API layer instead.
    status: str = Field(default=STATUS_PLANNED)
    rating: Optional[int] = None  # 1-5, or None if not rated yet
    notes: Optional[str] = None

    # JSON-encoded list of genre names (e.g. ["Action", "Science Fiction"]),
    # fetched from TMDb at add-time (and refreshed on manual "DE neu
    # pruefen", but not by the automatic background job, to avoid doubling
    # its TMDb request count). Used for the genre filter chips.
    genres_json: Optional[str] = None

    # Full ISO release/first-air date (e.g. "2026-03-15"), as opposed to
    # `year` above which only stores the year. Used for the "not released
    # yet" release-reminder notification.
    release_date: Optional[str] = None
    release_notified: bool = Field(default=False)

    # Minutes: for a movie, its total runtime; for a series, one episode's
    # runtime (TMDb's episode_run_time) - the latter is what actually
    # matters for "how long do I have right now", not the show's total
    # length across every season. None if TMDb had no runtime on file.
    runtime_minutes: Optional[int] = None

    # Only meaningful for media_type == "tv"; which season/episode the
    # account has last watched. None/None if not tracked.
    watched_season: Optional[int] = None
    watched_episode: Optional[int] = None

    # If true, this item belongs to the single server-wide shared/family
    # list rather than to `user_id`'s personal list - visible to and
    # editable by every account, not just the one that added it. `user_id`
    # is still set on a shared item (to who added it, shown as
    # "hinzugefuegt von ..."), it's just no longer an ownership/visibility
    # restriction for that row.
    is_shared: bool = Field(default=False)

    added_at: datetime = Field(default_factory=datetime.utcnow)


class Suggestion(SQLModel, table=True):
    """A title one account recommends to another. Deliberately a separate,
    lightweight table rather than reusing WatchlistItem: a suggestion isn't
    on anyone's watchlist yet, and accepting one creates an independent
    WatchlistItem row for the recipient (so the sender removing their own
    item later doesn't affect the recipient's copy).
    """

    id: Optional[int] = Field(default=None, primary_key=True)
    tmdb_id: int
    media_type: str
    title: str
    year: Optional[str] = None
    poster_url: Optional[str] = None

    from_user_id: int = Field(foreign_key="user.id", index=True)
    to_user_id: int = Field(foreign_key="user.id", index=True)

    status: str = Field(default=SUGGESTION_PENDING)  # pending | accepted | dismissed
    created_at: datetime = Field(default_factory=datetime.utcnow)


class AuthSession(SQLModel, table=True):
    """A logged-in web/extension session token (see app/auth.py). Persisted
    in the DB rather than kept in memory, so a backend restart/redeploy
    (e.g. `docker compose up -d --build`) doesn't force everyone to log
    back in - that would defeat the point of a 30-day session.
    """

    token: str = Field(primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    expiry: datetime


def _ensure_columns(conn: sqlite3.Connection, table: str, columns: dict) -> None:
    """Add any of `columns` (name -> SQLite type clause) that don't already
    exist on `table`, if the table itself exists. Lets older databases pick
    up new fields in place instead of requiring a fresh database on every
    schema change.
    """
    table_exists = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    if not table_exists:
        return  # table doesn't exist yet - create_all() will build it with the full schema directly

    existing = [row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()]
    for name, sql_type in columns.items():
        if name not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}")
    conn.commit()


def _run_migrations() -> None:
    """Bring an existing database file up to the current schema. No-op for
    a brand-new install (create_all() below builds the full schema in one
    go in that case).
    """
    if not os.path.exists(DB_FILE_PATH):
        return

    conn = sqlite3.connect(DB_FILE_PATH)
    try:
        _ensure_columns(
            conn,
            "watchlistitem",
            {
                "user_id": "INTEGER",
                "status": f"TEXT DEFAULT '{STATUS_PLANNED}'",
                "rating": "INTEGER",
                "notes": "TEXT",
                "genres_json": "TEXT",
                "release_date": "TEXT",
                "release_notified": "BOOLEAN DEFAULT 0",
                "watched_season": "INTEGER",
                "watched_episode": "INTEGER",
                "is_shared": "BOOLEAN DEFAULT 0",
                "runtime_minutes": "INTEGER",
            },
        )
        _ensure_columns(
            conn,
            "user",
            {
                "subscribed_providers_json": "TEXT",
                "notify_email": "TEXT",
                "notify_ntfy_topic": "TEXT",
                "public_share_token": "TEXT",
                "totp_secret": "TEXT",
                "totp_enabled": "BOOLEAN DEFAULT 0",
            },
        )
        # No migration needed for "suggestion": it's new, create_all() below
        # creates it from scratch if missing.
    finally:
        conn.close()


def init_db() -> None:
    os.makedirs("./data", exist_ok=True)
    _run_migrations()
    SQLModel.metadata.create_all(engine)


def get_session() -> Session:
    return Session(engine)
