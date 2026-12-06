"""Minimal RFC 6238 TOTP (Time-based One-Time Password) implementation
using only the standard library - the algorithm is small and well-specified
enough that a third-party dependency isn't worth it for something this
security-sensitive (fewer moving parts to audit).

Compatible with any standard authenticator app (Google Authenticator, Aegis,
Authy, Bitwarden, ...): SHA1, 6 digits, 30-second step - the universal
defaults every app assumes when no algorithm/digits/period is specified in
the otpauth:// URI.
"""
import base64
import hmac
import os
import struct
import time
import urllib.parse
from hashlib import sha1
from typing import Optional

STEP_SECONDS = 30
DIGITS = 6


def generate_secret() -> str:
    """A random base32-encoded secret - the format every authenticator app
    expects for manual entry (no "=" padding, which some apps choke on)."""
    return base64.b32encode(os.urandom(20)).decode("ascii").rstrip("=")


def _hotp(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % (10**DIGITS)
    return f"{code:0{DIGITS}d}"


def generate_totp(secret: str, for_time: Optional[float] = None) -> str:
    counter = int((for_time if for_time is not None else time.time()) // STEP_SECONDS)
    return _hotp(secret, counter)


def verify_totp(secret: str, code: str, window: int = 1) -> bool:
    """Accepts a code from the current 30s step or +/- `window` steps either
    side, to tolerate minor clock drift between the server and the phone.
    window=1 (default) means a code is valid for up to ~90 seconds total.
    """
    code = (code or "").strip()
    if not code.isdigit() or len(code) != DIGITS:
        return False

    now = time.time()
    counter_now = int(now // STEP_SECONDS)
    for offset in range(-window, window + 1):
        expected = _hotp(secret, counter_now + offset)
        if hmac.compare_digest(expected, code):
            return True
    return False


def otpauth_uri(secret: str, username: str, issuer: str = "Watchlist") -> str:
    """otpauth:// URI for manual entry or for the user to run through their
    own QR-code generator - this app doesn't render a QR code image itself,
    to avoid pulling in an image-generation dependency for something this
    small; the secret/URI are shown as plain text instead (see README)."""
    label = urllib.parse.quote(f"{issuer}:{username}")
    params = urllib.parse.urlencode({"secret": secret, "issuer": issuer})
    return f"otpauth://totp/{label}?{params}"
