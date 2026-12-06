"""Multi-account auth for the watchlist service.

Each account is a row in the `User` table (see db.py), created via the
`app.manage` CLI (no public self-registration). Login is username/password;
a successful login creates a server-side session (in-memory, so a backend
restart logs everyone out - the extension/web UI just show the login
screen again, nothing is lost).

A session can be presented back to the server two ways, both accepted by
`get_current_user`:

1. **Session cookie** (`watchlist_session`, httponly) - used by the web UI.
2. **`Authorization: Bearer <token>`** header - used by the Firefox
   extension, which can't reliably rely on third-party/cross-site cookies
   from a moz-extension:// context.

Passwords are hashed with PBKDF2-HMAC-SHA256 (stdlib `hashlib`, no extra
dependency) with a random salt per user.
"""
import binascii
import hashlib
import hmac
import os
import secrets
import time
from typing import Optional

from fastapi import Cookie, Header, HTTPException

from .db import User, get_session

# Set AUTH_COOKIE_SECURE=false only for local testing over plain HTTP
# (e.g. http://127.0.0.1:8000). Leave it at the default (true) in
# production, since the real deployment sits behind HTTPS (Apache/certbot).
COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "true").lower() != "false"

SESSION_COOKIE_NAME = "watchlist_session"
SESSION_TTL_SECONDS = 30 * 24 * 3600  # 30 days

_PBKDF2_ITERATIONS = 200_000

# token -> {"user_id": int, "expiry": float}. In-memory by design: fine for
# a small personal/family home service, and a restart simply logs everyone
# out rather than silently keeping stale sessions valid forever.
_sessions: dict[str, dict] = {}


# ---------- Password hashing ----------


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    return f"{binascii.hexlify(salt).decode()}${binascii.hexlify(derived).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, derived_hex = stored_hash.split("$", 1)
        salt = binascii.unhexlify(salt_hex)
        expected = binascii.unhexlify(derived_hex)
    except (ValueError, binascii.Error):
        return False
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    return hmac.compare_digest(derived, expected)


# ---------- Sessions ----------


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    _sessions[token] = {"user_id": user_id, "expiry": time.time() + SESSION_TTL_SECONDS}
    return token


def destroy_session(token: Optional[str]) -> None:
    if token:
        _sessions.pop(token, None)


def _resolve_user_id(token: Optional[str]) -> Optional[int]:
    if not token:
        return None
    session = _sessions.get(token)
    if not session:
        return None
    if session["expiry"] < time.time():
        _sessions.pop(token, None)
        return None
    return session["user_id"]


# ---------- FastAPI dependency ----------


def get_current_user(
    authorization: str = Header(default=""),
    watchlist_session: Optional[str] = Cookie(default=None),
) -> User:
    """Resolve the logged-in account from either an Authorization: Bearer
    token (extension) or the session cookie (web UI), in that order.
    """
    token = None
    if authorization.startswith("Bearer "):
        token = authorization[len("Bearer ") :].strip()
    if not token:
        token = watchlist_session

    user_id = _resolve_user_id(token)
    if user_id is None:
        raise HTTPException(status_code=401, detail="Nicht angemeldet. Bitte einloggen.")

    with get_session() as db:
        user = db.get(User, user_id)
    if not user:
        # The session outlived the account (e.g. it was deleted via the CLI).
        destroy_session(token)
        raise HTTPException(status_code=401, detail="Konto existiert nicht mehr.")
    return user
