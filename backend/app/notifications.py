"""Sends "your title is now available" notifications for an account,
through whichever channel(s) that account has configured (see
User.notify_ntfy_topic / User.notify_email in db.py). Both are optional;
nothing is sent on a channel that isn't configured, and a failure on one
channel never raises - this runs from the background refresh loop, where a
network hiccup sending a push notification shouldn't take down the whole
refresh pass.

- **ntfy** (https://ntfy.sh or a self-hosted instance, see NTFY_SERVER): a
  single HTTP POST, no account/credentials needed on the free public
  server - just a topic name the account picks (ideally hard to guess,
  since anyone who knows a public ntfy.sh topic can read it).
- **E-Mail**: plain SMTP (STARTTLS), needs SMTP_* env vars configured on
  the server (shared mail-relay credentials; the per-account part is just
  the destination address in User.notify_email).
"""
import logging
import os
import smtplib
from email.mime.text import MIMEText
from typing import Optional

import httpx

from .db import User

logger = logging.getLogger("watchlist.notifications")

NTFY_SERVER = os.environ.get("NTFY_SERVER", "https://ntfy.sh").rstrip("/")

SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USERNAME = os.environ.get("SMTP_USERNAME", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USERNAME)


def _send_ntfy(topic: str, title: str, message: str, click_url: Optional[str] = None) -> None:
    try:
        headers = {"Title": title.encode("ascii", "ignore").decode() or "Watchlist"}
        if click_url:
            headers["Click"] = click_url
        httpx.post(f"{NTFY_SERVER}/{topic}", content=message.encode("utf-8"), headers=headers, timeout=10.0)
    except Exception as e:  # noqa: BLE001 - must never raise into the caller (sync endpoint or background loop)
        logger.warning("ntfy-Benachrichtigung fehlgeschlagen (Topic '%s'): %s", topic, e)


def _send_email(to_addr: str, subject: str, body: str) -> None:
    if not SMTP_HOST:
        logger.warning("E-Mail-Benachrichtigung uebersprungen: SMTP_HOST ist nicht konfiguriert.")
        return
    try:
        msg = MIMEText(body, "plain", "utf-8")
        msg["Subject"] = subject
        msg["From"] = SMTP_FROM
        msg["To"] = to_addr

        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            server.starttls()
            if SMTP_USERNAME:
                server.login(SMTP_USERNAME, SMTP_PASSWORD)
            server.sendmail(SMTP_FROM, [to_addr], msg.as_string())
    except Exception as e:  # noqa: BLE001 - must never raise into the caller (sync endpoint or background loop)
        logger.warning("E-Mail-Benachrichtigung an '%s' fehlgeschlagen: %s", to_addr, e)


def notify_user(user: User, title: str, message: str, click_url: Optional[str] = None) -> None:
    """Send a notification to every channel this account has configured.
    No-op (silently) if neither channel is set up.
    """
    if user.notify_ntfy_topic:
        _send_ntfy(user.notify_ntfy_topic, title, message, click_url)
    if user.notify_email:
        _send_email(user.notify_email, title, message)


def _provider_names(providers: Optional[dict]) -> set:
    if not providers or not providers.get("available"):
        return set()
    names = set()
    for key in ("flatrate", "free", "ads"):
        for p in providers.get(key) or []:
            names.add(p["name"])
    return names


def newly_available_providers(old_providers: Optional[dict], new_providers: dict) -> list:
    """Provider names present in `new_providers` but not in `old_providers`
    (e.g. after a re-check finds the title newly added to a service). Used
    to decide whether a refresh is worth notifying an account about at all.
    """
    return sorted(_provider_names(new_providers) - _provider_names(old_providers))

