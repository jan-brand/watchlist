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


class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True)
    password_hash: str
    created_at: datetime = Field(default_factory=datetime.utcnow)


class WatchlistItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)

    # Nullable (not a hard FK constraint at the SQLite level) so that a
    # pre-multi-account database can be migrated in place (see
    # _migrate_add_user_id_column below) without crashing on old rows that
    # have no owner yet.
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

    added_at: datetime = Field(default_factory=datetime.utcnow)


def _migrate_add_user_id_column() -> None:
    """One-off migration for databases created before multi-account support
    existed: back then `watchlistitem` had no `user_id` column at all, which
    would make every query against the new model crash. If such a table is
    found, add the column (existing rows get user_id=NULL, i.e. they become
    invisible to every account - this is a prototype, not a data-preserving
    migration path for that old single-user data).

    Uses the stdlib sqlite3 module directly rather than the SQLModel engine,
    since this needs to run once, before any SQLModel session/engine usage,
    and a plain ALTER TABLE is simplest done directly against the file.
    """
    if not os.path.exists(DB_FILE_PATH):
        return  # fresh install - create_all() below builds the right schema directly

    conn = sqlite3.connect(DB_FILE_PATH)
    try:
        table_exists = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='watchlistitem'"
        ).fetchone()
        if not table_exists:
            return

        columns = [row[1] for row in conn.execute("PRAGMA table_info(watchlistitem)").fetchall()]
        if "user_id" not in columns:
            conn.execute("ALTER TABLE watchlistitem ADD COLUMN user_id INTEGER")
            conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    os.makedirs("./data", exist_ok=True)
    _migrate_add_user_id_column()
    SQLModel.metadata.create_all(engine)


def get_session() -> Session:
    return Session(engine)
