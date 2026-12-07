"""Thin client around the free TMDb (themoviedb.org) API.

TMDb is used for two things:
1. Searching movies/series by title (multi-search).
2. Looking up "watch providers" (which streaming service carries a title,
   per country) via TMDb's /watch/providers endpoints. This data is sourced
   from JustWatch and is free to use with a TMDb API key.
"""
import os
from typing import Any, Optional

import httpx

TMDB_API_BASE = "https://api.themoviedb.org/3"
TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/w342"

API_KEY = os.environ.get("TMDB_API_KEY", "")
DEFAULT_REGION = os.environ.get("TMDB_REGION", "DE")


class TMDbError(Exception):
    pass


def _client() -> httpx.AsyncClient:
    if not API_KEY:
        raise TMDbError(
            "TMDB_API_KEY ist nicht gesetzt. Siehe README fuer die kostenlose "
            "Registrierung auf themoviedb.org."
        )
    return httpx.AsyncClient(
        base_url=TMDB_API_BASE,
        params={"api_key": API_KEY, "language": "de-DE"},
        timeout=10.0,
    )


def _poster_url(poster_path: Optional[str]) -> Optional[str]:
    if not poster_path:
        return None
    return f"{TMDB_IMAGE_BASE}{poster_path}"


async def _get(client: httpx.AsyncClient, path: str, **kwargs) -> dict[str, Any]:
    """GET helper that turns any network/HTTP problem into a TMDbError with a
    message that's actually useful to whoever's reading the API response,
    instead of a bare 500 with a swallowed stack trace.
    """
    try:
        resp = await client.get(path, **kwargs)
    except httpx.HTTPError as e:
        raise TMDbError(f"TMDb war nicht erreichbar: {e}") from e

    if resp.status_code == 401:
        raise TMDbError("TMDb hat den API-Key abgelehnt (401). Pruefe TMDB_API_KEY.")
    if resp.status_code == 404:
        raise TMDbError("TMDb: Titel nicht gefunden (404).")
    try:
        resp.raise_for_status()
    except httpx.HTTPStatusError as e:
        raise TMDbError(f"TMDb-Fehler (HTTP {resp.status_code}): {e}") from e

    return resp.json()


async def search_multi(query: str) -> list[dict[str, Any]]:
    """Search movies and TV series by title, return a normalized list."""
    async with _client() as client:
        data = await _get(client, "/search/multi", params={"query": query, "include_adult": "false"})

    results = []
    for item in data.get("results", []):
        media_type = item.get("media_type")
        if media_type not in ("movie", "tv"):
            continue
        title = item.get("title") or item.get("name")
        date = item.get("release_date") or item.get("first_air_date") or ""
        results.append(
            {
                "tmdb_id": item["id"],
                "media_type": media_type,
                "title": title,
                "original_title": item.get("original_title") or item.get("original_name"),
                "year": date[:4] if date else None,
                "overview": item.get("overview"),
                "poster_url": _poster_url(item.get("poster_path")),
            }
        )
    return results


def _extract_region(data: dict[str, Any], region: str) -> dict[str, Any]:
    region_data = data.get("results", {}).get(region)
    if not region_data:
        return {"region": region, "available": False}

    def _providers(key: str) -> list[dict[str, str]]:
        return [
            {"name": p["provider_name"], "logo_url": _poster_url(p.get("logo_path"))}
            for p in region_data.get(key, [])
        ]

    return {
        "region": region,
        "available": True,
        "link": region_data.get("link"),
        "flatrate": _providers("flatrate"),
        "rent": _providers("rent"),
        "buy": _providers("buy"),
        "free": _providers("free"),
        "ads": _providers("ads"),
    }


async def get_watch_providers(media_type: str, tmdb_id: int, region: Optional[str] = None) -> dict[str, Any]:
    """Fetch streaming availability for one title in one region.

    Returns a dict like:
        {
          "region": "DE",
          "link": "https://www.themoviedb.org/movie/...",
          "flatrate": [{"name": "Netflix", "logo_url": "..."}, ...],
          "rent": [...],
          "buy": [...],
        }
    or {"region": region, "available": False} if nothing was found.
    """
    region = (region or DEFAULT_REGION).upper()
    path = f"/movie/{tmdb_id}/watch/providers" if media_type == "movie" else f"/tv/{tmdb_id}/watch/providers"

    async with _client() as client:
        data = await _get(client, path)

    return _extract_region(data, region)


async def get_watch_providers_multi(
    media_type: str, tmdb_id: int, regions: list[str]
) -> dict[str, dict[str, Any]]:
    """Fetch streaming availability for one title across several regions at
    once. TMDb's /watch/providers endpoint always returns every region's
    data in a single response, so this costs exactly one TMDb request no
    matter how many regions are requested - used by the "In gaengigen
    Laendern pruefen" button instead of one request per country.
    """
    path = f"/movie/{tmdb_id}/watch/providers" if media_type == "movie" else f"/tv/{tmdb_id}/watch/providers"

    async with _client() as client:
        data = await _get(client, path)

    return {region: _extract_region(data, region) for region in regions}


async def get_details(media_type: str, tmdb_id: int) -> dict[str, Any]:
    """Fetch full title details (used when adding an item from its TMDb id,
    and when re-syncing an existing item's metadata via manual refresh).
    """
    path = f"/movie/{tmdb_id}" if media_type == "movie" else f"/tv/{tmdb_id}"
    async with _client() as client:
        item = await _get(client, path)

    title = item.get("title") or item.get("name")
    date = item.get("release_date") or item.get("first_air_date") or ""

    if media_type == "movie":
        runtime_minutes = item.get("runtime") or None
    else:
        # episode_run_time is a list (TMDb sometimes has several historical
        # values, e.g. a show that changed episode length between seasons) -
        # the first entry is the best single "how long is one episode" guess.
        episode_run_times = item.get("episode_run_time") or []
        runtime_minutes = episode_run_times[0] if episode_run_times else None

    return {
        "tmdb_id": item["id"],
        "media_type": media_type,
        "title": title,
        "original_title": item.get("original_title") or item.get("original_name"),
        "year": date[:4] if date else None,
        "overview": item.get("overview"),
        "poster_url": _poster_url(item.get("poster_path")),
        "genres": [g["name"] for g in item.get("genres", []) if g.get("name")],
        "release_date": date or None,
        "runtime_minutes": runtime_minutes,
    }


async def get_trailer_key(media_type: str, tmdb_id: int) -> Optional[str]:
    """Return the YouTube video key of the best available trailer, or None
    if TMDb has no trailer on file for this title. Prefers an official
    "Trailer" over a "Teaser"; falls back to any YouTube video if neither
    is tagged as a trailer.
    """
    path = f"/movie/{tmdb_id}/videos" if media_type == "movie" else f"/tv/{tmdb_id}/videos"
    async with _client() as client:
        data = await _get(client, path)

    videos = [v for v in data.get("results", []) if v.get("site") == "YouTube"]
    if not videos:
        return None

    def _rank(v: dict) -> int:
        if v.get("type") == "Trailer" and v.get("official"):
            return 0
        if v.get("type") == "Trailer":
            return 1
        if v.get("type") == "Teaser":
            return 2
        return 3

    videos.sort(key=_rank)
    return videos[0].get("key")


async def get_recommendations(media_type: str, tmdb_id: int) -> list[dict[str, Any]]:
    """Titles TMDb considers similar to/recommended alongside this one.
    Normalized to the same shape as search_multi() so the web UI can reuse
    its result-card rendering and "+ Watchlist" flow unchanged.
    """
    path = (
        f"/movie/{tmdb_id}/recommendations" if media_type == "movie" else f"/tv/{tmdb_id}/recommendations"
    )
    async with _client() as client:
        data = await _get(client, path)

    results = []
    for item in data.get("results", []):
        title = item.get("title") or item.get("name")
        date = item.get("release_date") or item.get("first_air_date") or ""
        results.append(
            {
                "tmdb_id": item["id"],
                "media_type": media_type,
                "title": title,
                "original_title": item.get("original_title") or item.get("original_name"),
                "year": date[:4] if date else None,
                "overview": item.get("overview"),
                "poster_url": _poster_url(item.get("poster_path")),
            }
        )
    return results
