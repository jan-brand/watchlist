"""Auth for the watchlist service.

Two ways in, both gating the same endpoints:

1. **X-API-Key header** - used by the Firefox extension and any scripts.
   One shared secret, set via the API_KEY env var.
2. **Session cookie** - used by the web UI after a username/password login
   (AUTH_USERNAME / AUTH_PASSWORD env vars). This is a single-user login
   (one account, like the rest of this prototype), not real multi-user auth.

Sessions are kept in an in-memory dict, which is fine for a single-process
personal home service: restarting the backend logs the web UI out (the
extension is unaffected, since it never used sessions).
"""
import os
import secrets
import time
from typing import Optional

from fastapi import Cookie, Header, HTTPException

API_KEY = os.environ.get("API_KEY", "")
AUTH_USERNAME = os.environ.get("AUTH_USERNAME", "")
AUTH_PASSWORD = os.environ.get("AUTH_PASSWORD", "")

# Set AUTH_COOKIE_SECURE=false only for local testing over plain HTTP
# (e.g. http://127.0.0.1:8000). Leave it at the default (true) in
# production, since the real deployment sits behind HTTPS (Apache/certbot).
COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "true").lower() != "false"

SESSION_COOKIE_NAME = "watchlist_session"
SESSION_TTL_SECONDS = 30 * 24 * 3600  # 30 days

_sessions: dict[str, float] = {}  # token -> expiry (unix timestamp)


def create_session() -> str:
    token = secrets.token_urlsafe(32)
    _sessions[token] = time.time() + SESSION_TTL_SECONDS
    return token


def destroy_session(token: Optional[str]) -> None:
    if token:
        _sessions.pop(token, None)


def _session_valid(token: Optional[str]) -> bool:
    if not token:
        return False
    expiry = _sessions.get(token)
    if expiry is None:
        return False
    if expiry < time.time():
        _sessions.pop(token, None)
        return False
    return True


def check_login(username: str, password: str) -> bool:
    if not AUTH_USERNAME or not AUTH_PASSWORD:
        raise HTTPException(
            status_code=500,
            detail="Server ist falsch konfiguriert: AUTH_USERNAME/AUTH_PASSWORD env vars fehlen.",
        )
    # Compare both parts with constant-time comparison and don't short-circuit
    # on the username check, so a wrong username doesn't respond faster than
    # a wrong password (keeps the timing side-channel closed either way).
    username_ok = secrets.compare_digest(username, AUTH_USERNAME)
    password_ok = secrets.compare_digest(password, AUTH_PASSWORD)
    return username_ok and password_ok


def require_api_key(
    x_api_key: str = Header(default=""),
    watchlist_session: Optional[str] = Cookie(default=None),
) -> None:
    """Gate for every data endpoint: accepts either a valid X-API-Key header
    or a valid session cookie from /api/login.
    """
    if not API_KEY:
        # Fail closed: if no key was configured on the server, refuse all
        # requests rather than silently running an open public watchlist.
        raise HTTPException(
            status_code=500,
            detail="Server ist falsch konfiguriert: API_KEY env var fehlt.",
        )

    if x_api_key and secrets.compare_digest(x_api_key, API_KEY):
        return
    if _session_valid(watchlist_session):
        return
    raise HTTPException(
        status_code=401,
        detail="Nicht angemeldet. Bitte einloggen oder gueltigen X-API-Key Header senden.",
    )
