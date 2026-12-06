"""Database setup and models for the watchlist service."""
from datetime import datetime
from typing import Optional

from sqlmodel import SQLModel, Field, create_engine, Session

DATABASE_URL = "sqlite:///./data/watchlist.db"

# check_same_thread=False is fine here: FastAPI's default sync endpoints run
# each request in its own worker thread, and SQLite handles that fine for a
# single-instance, low-concurrency home service.
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})


class WatchlistItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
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


def init_db() -> None:
    import os

    os.makedirs("./data", exist_ok=True)
    SQLModel.metadata.create_all(engine)


def get_session() -> Session:
    return Session(engine)
