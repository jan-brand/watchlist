"""Periodic, optionally-encrypted backups of the watchlist SQLite database
to an external location (``BACKUP_DIR`` - typically a different disk, a
network share, or a cloud-sync folder mounted into the container, so a
backup survives the container or even the host it was taken on being lost
entirely).

Uses sqlite3's own backup API (``Connection.backup()``) rather than copying
the database file directly, so a backup taken while the app is reading or
writing stays a consistent snapshot instead of risking a half-written file.

Encryption is optional but strongly recommended, since a backup leaves the
server's own access controls behind the moment it's copied to a USB stick,
a cloud-sync folder, etc. It uses this project's own `crypto_util` module
(ChaCha20 + HMAC-SHA256, Encrypt-then-MAC, standard library only - see that
module's docstring for why no third-party crypto dependency is used), with
a key derived from ``BACKUP_ENCRYPTION_KEY`` via PBKDF2-HMAC-SHA256 (stdlib
`hashlib`, the same primitive already used for password hashing in
auth.py). The salt used for that derivation is generated once and stored
alongside the backups - it isn't secret (only the passphrase is), but it's
needed to re-derive the same key when decrypting later, so it must travel
with the backup files.
"""
import glob
import hashlib
import logging
import os
import sqlite3
from datetime import datetime, timezone
from typing import Optional

from . import crypto_util
from .db import DB_FILE_PATH

logger = logging.getLogger("watchlist.backup")

BACKUP_DIR = os.environ.get("BACKUP_DIR", "").strip()
BACKUP_ENCRYPTION_KEY = os.environ.get("BACKUP_ENCRYPTION_KEY", "").strip()
BACKUP_INTERVAL_HOURS = float(os.environ.get("BACKUP_INTERVAL_HOURS", "24"))
BACKUP_KEEP_COUNT = int(os.environ.get("BACKUP_KEEP_COUNT", "14"))

_SALT_FILE_NAME = "salt.bin"
_PBKDF2_ITERATIONS = 200_000


def _get_or_create_salt(backup_dir: str) -> bytes:
    salt_path = os.path.join(backup_dir, _SALT_FILE_NAME)
    if os.path.exists(salt_path):
        with open(salt_path, "rb") as f:
            return f.read()
    salt = os.urandom(16)
    with open(salt_path, "wb") as f:
        f.write(salt)
    return salt


def _derive_key(passphrase: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"), salt, _PBKDF2_ITERATIONS)


def _snapshot_sqlite(dest_path: str) -> None:
    """Writes a consistent copy of the live database to dest_path using
    sqlite3's own backup API, safe to call while the app is actively
    reading from or writing to the database.
    """
    src = sqlite3.connect(DB_FILE_PATH)
    dst = sqlite3.connect(dest_path)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def create_backup() -> Optional[str]:
    """Creates one timestamped backup file in BACKUP_DIR (encrypted if
    BACKUP_ENCRYPTION_KEY is set, otherwise a plain .db copy with a logged
    warning) and prunes old backups beyond BACKUP_KEEP_COUNT. Returns the
    path written, or None if BACKUP_DIR isn't configured (backups are
    disabled in that case).
    """
    if not BACKUP_DIR:
        return None

    os.makedirs(BACKUP_DIR, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    tmp_snapshot = os.path.join(BACKUP_DIR, f".tmp-snapshot-{timestamp}.db")

    try:
        _snapshot_sqlite(tmp_snapshot)

        with open(tmp_snapshot, "rb") as f:
            data = f.read()

        if BACKUP_ENCRYPTION_KEY:
            salt = _get_or_create_salt(BACKUP_DIR)
            key = _derive_key(BACKUP_ENCRYPTION_KEY, salt)
            data = crypto_util.encrypt(key, data)
            out_path = os.path.join(BACKUP_DIR, f"watchlist-{timestamp}.db.enc")
        else:
            logger.warning(
                "BACKUP_ENCRYPTION_KEY ist nicht gesetzt - Backup wird unverschluesselt "
                "abgelegt. Fuer Backups außerhalb des Servers wird eine Verschluesselung "
                "dringend empfohlen."
            )
            out_path = os.path.join(BACKUP_DIR, f"watchlist-{timestamp}.db")

        with open(out_path, "wb") as f:
            f.write(data)
    finally:
        if os.path.exists(tmp_snapshot):
            os.remove(tmp_snapshot)

    _prune_old_backups()
    logger.info("Backup geschrieben: %s", out_path)
    return out_path


def _prune_old_backups() -> None:
    if not BACKUP_DIR or BACKUP_KEEP_COUNT <= 0:
        return
    files = sorted(
        glob.glob(os.path.join(BACKUP_DIR, "watchlist-*.db*")),
        key=os.path.getmtime,
        reverse=True,
    )
    for old in files[BACKUP_KEEP_COUNT:]:
        try:
            os.remove(old)
        except OSError:
            pass


def decrypt_backup(input_path: str, output_path: str, passphrase: str) -> None:
    """Standalone decrypt helper for the `app.manage decrypt-backup` CLI
    command. Reads salt.bin from the same directory as the input file (that
    is where create_backup() put it), re-derives the key from the given
    passphrase, and writes the plain .db file to output_path.
    """
    backup_dir = os.path.dirname(os.path.abspath(input_path))
    salt_path = os.path.join(backup_dir, _SALT_FILE_NAME)
    if not os.path.exists(salt_path):
        raise FileNotFoundError(
            f"Keine {_SALT_FILE_NAME} in {backup_dir} gefunden. Sie muss im selben "
            "Ordner wie die Backup-Datei liegen, sonst kann der Schluessel nicht "
            "rekonstruiert werden."
        )
    with open(salt_path, "rb") as f:
        salt = f.read()
    key = _derive_key(passphrase, salt)

    with open(input_path, "rb") as f:
        encrypted = f.read()

    decrypted = crypto_util.decrypt(key, encrypted)  # raises ValueError on wrong key/corruption

    with open(output_path, "wb") as f:
        f.write(decrypted)
