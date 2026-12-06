"""Very small API-key auth: since this service is meant to run on a public
VM, every write/read of your personal watchlist is gated behind one shared
secret key that you set yourself (API_KEY env var) and put into the Firefox
extension's settings. This is a prototype-level safeguard, not real
multi-user auth.
"""
import os
import secrets

from fastapi import Header, HTTPException

API_KEY = os.environ.get("API_KEY", "")


def require_api_key(x_api_key: str = Header(default="")) -> None:
    if not API_KEY:
        # Fail closed: if no key was configured on the server, refuse all
        # requests rather than silently running an open public watchlist.
        raise HTTPException(
            status_code=500,
            detail="Server ist falsch konfiguriert: API_KEY env var fehlt.",
        )
    if not secrets.compare_digest(x_api_key, API_KEY):
        raise HTTPException(status_code=401, detail="Ungueltiger oder fehlender X-API-Key Header.")
