"""Multi-account auth for the watchlist service.

Each account is a row in the `User` table (see db.py), created via the
`app.manage` CLI (no public self-registration). Login is username/password;
a successful login creates a server-side session, persisted in the
AuthSession table (see db.py) so a backend restart/redeploy doesn't log
everyone out - only an actually expired (30-day) or explicitly logged-out
session is rejected.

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
from datetime import datetime, timedelta
from typing import Optional

from fastapi import Cookie, Header, HTTPException
from sqlmodel import select

from .db import AuthSession, User, get_session

# Set AUTH_COOKIE_SECURE=false only for local testing over plain HTTP
# (e.g. http://127.0.0.1:8000). Leave it at the default (true) in
# production, since the real deployment sits behind HTTPS (Apache/certbot).
COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "true").lower() != "false"

SESSION_COOKIE_NAME = "watchlist_session"
SESSION_TTL_SECONDS = 30 * 24 * 3600  # 30 days

_PBKDF2_ITERATIONS = 200_000

# Two-factor login is a two-step exchange: POST /api/login with a correct
# password for a 2FA-enabled account doesn't issue a real session yet - it
# issues one of these short-lived pending tokens instead, which the client
# then has to exchange for a real session at POST /api/login/totp together
# with a valid TOTP code. Deliberately kept in-memory/ephemeral (unlike the
# real sessions above, which are now DB-backed) - its 5-minute lifetime
# makes "lost on restart" a non-issue, and it's not worth a DB round trip.
_PENDING_2FA_TTL_SECONDS = 5 * 60
_MAX_2FA_ATTEMPTS = 5
_pending_2fa: dict[str, dict] = {}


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


def _prune_expired(db) -> None:
    """Opportunistically delete expired rows so this table doesn't grow
    unbounded. Called on every new login rather than on a timer - cheap
    enough for a home-use account count, and needs no background job.
    """
    expired = db.exec(select(AuthSession).where(AuthSession.expiry < datetime.utcnow())).all()
    for row in expired:
        db.delete(row)
    if expired:
        db.commit()


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expiry = datetime.utcnow() + timedelta(seconds=SESSION_TTL_SECONDS)
    with get_session() as db:
        _prune_expired(db)
        db.add(AuthSession(token=token, user_id=user_id, expiry=expiry))
        db.commit()
    return token


def destroy_session(token: Optional[str]) -> None:
    if not token:
        return
    with get_session() as db:
        row = db.get(AuthSession, token)
        if row:
            db.delete(row)
            db.commit()


def _resolve_user_id(token: Optional[str]) -> Optional[int]:
    if not token:
        return None
    with get_session() as db:
        row = db.get(AuthSession, token)
        if not row:
            return None
        if row.expiry < datetime.utcnow():
            db.delete(row)
            db.commit()
            return None
        return row.user_id


# ---------- Pending two-factor login exchange ----------


def create_pending_2fa(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    _pending_2fa[token] = {"user_id": user_id, "expiry": time.time() + _PENDING_2FA_TTL_SECONDS, "attempts": 0}
    return token


def peek_pending_2fa(token: Optional[str]) -> Optional[int]:
    """Look up which account a pending-2FA token belongs to, without
    consuming it - call this before checking the submitted code, so a wrong
    code can still be retried (up to register_2fa_attempt's limit) rather
    than forcing a fresh login on every typo.
    """
    if not token:
        return None
    entry = _pending_2fa.get(token)
    if not entry:
        return None
    if entry["expiry"] < time.time():
        _pending_2fa.pop(token, None)
        return None
    return entry["user_id"]


def register_2fa_attempt(token: str) -> bool:
    """Call after a failed TOTP code check. Returns True if the pending
    token is still usable (try again), or False if it just got invalidated
    for too many failed attempts (_MAX_2FA_ATTEMPTS) - bounds brute-forcing
    the 6-digit code within the token's 5-minute lifetime.
    """
    entry = _pending_2fa.get(token)
    if not entry:
        return False
    entry["attempts"] += 1
    if entry["attempts"] >= _MAX_2FA_ATTEMPTS:
        _pending_2fa.pop(token, None)
        return False
    return True


def consume_pending_2fa(token: Optional[str]) -> None:
    if token:
        _pending_2fa.pop(token, None)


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
