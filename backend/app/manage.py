"""CLI for managing watchlist accounts.

There's no public self-registration - accounts are created by you, on the
server, with this script. Run it inside the running container:

    docker compose exec watchlist python -m app.manage create-user jan
    docker compose exec watchlist python -m app.manage list-users
    docker compose exec watchlist python -m app.manage set-password jan
    docker compose exec watchlist python -m app.manage delete-user jan
    docker compose exec watchlist python -m app.manage backup-now
    docker compose exec watchlist python -m app.manage decrypt-backup /app/backup/watchlist-....db.enc /app/backup/restored.db

Passwords (and the backup passphrase) are always asked for interactively
(getpass, not a command-line argument), so they never end up in shell
history or `docker compose logs`.
"""
import argparse
import getpass
import sys

from sqlmodel import select

from . import backup as backup_module
from .auth import hash_password
from .db import User, WatchlistItem, get_session, init_db

MIN_PASSWORD_LENGTH = 8


def _prompt_new_password() -> str:
    while True:
        password = getpass.getpass("Passwort: ")
        if len(password) < MIN_PASSWORD_LENGTH:
            print(f"Passwort muss mindestens {MIN_PASSWORD_LENGTH} Zeichen haben.", file=sys.stderr)
            continue
        confirm = getpass.getpass("Passwort (wiederholen): ")
        if password != confirm:
            print("Passwoerter stimmen nicht ueberein, bitte erneut.", file=sys.stderr)
            continue
        return password


def create_user(username: str) -> None:
    init_db()
    with get_session() as db:
        if db.exec(select(User).where(User.username == username)).first():
            print(f"Fehler: Benutzer '{username}' existiert bereits.", file=sys.stderr)
            sys.exit(1)

        password = _prompt_new_password()
        user = User(username=username, password_hash=hash_password(password))
        db.add(user)
        db.commit()
        print(f"Benutzer '{username}' angelegt.")


def list_users() -> None:
    init_db()
    with get_session() as db:
        users = db.exec(select(User)).all()
        if not users:
            print("Keine Benutzer vorhanden.")
            return
        for u in users:
            item_count = len(
                db.exec(select(WatchlistItem).where(WatchlistItem.user_id == u.id)).all()
            )
            print(f"- {u.username} (seit {u.created_at.date()}, {item_count} Watchlist-Eintraege)")


def set_password(username: str) -> None:
    init_db()
    with get_session() as db:
        user = db.exec(select(User).where(User.username == username)).first()
        if not user:
            print(f"Fehler: Benutzer '{username}' nicht gefunden.", file=sys.stderr)
            sys.exit(1)

        password = _prompt_new_password()
        user.password_hash = hash_password(password)
        db.add(user)
        db.commit()
        print(f"Passwort fuer '{username}' aktualisiert.")


def delete_user(username: str) -> None:
    init_db()
    with get_session() as db:
        user = db.exec(select(User).where(User.username == username)).first()
        if not user:
            print(f"Fehler: Benutzer '{username}' nicht gefunden.", file=sys.stderr)
            sys.exit(1)

        items = db.exec(select(WatchlistItem).where(WatchlistItem.user_id == user.id)).all()
        confirm = input(
            f"Konto '{username}' und dessen {len(items)} Watchlist-Eintraege WIRKLICH loeschen? (ja/nein): "
        )
        if confirm.strip().lower() != "ja":
            print("Abgebrochen.")
            return

        for item in items:
            db.delete(item)
        db.delete(user)
        db.commit()
        print(f"Benutzer '{username}' und {len(items)} Watchlist-Eintraege geloescht.")


def backup_now() -> None:
    path = backup_module.create_backup()
    if path is None:
        print(
            "Backups sind deaktiviert (BACKUP_DIR ist nicht gesetzt). "
            "Siehe .env.example fuer die BACKUP_*-Variablen.",
            file=sys.stderr,
        )
        sys.exit(1)
    print(f"Backup geschrieben: {path}")


def decrypt_backup_cli(input_path: str, output_path: str) -> None:
    passphrase = getpass.getpass("Backup-Passphrase (BACKUP_ENCRYPTION_KEY): ")
    try:
        backup_module.decrypt_backup(input_path, output_path, passphrase)
    except (FileNotFoundError, ValueError) as exc:
        print(f"Fehler: {exc}", file=sys.stderr)
        sys.exit(1)
    print(f"Entschluesselt nach: {output_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Watchlist Benutzerverwaltung")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create-user", help="Neues Konto anlegen")
    p_create.add_argument("username")

    sub.add_parser("list-users", help="Alle Konten auflisten")

    p_setpw = sub.add_parser("set-password", help="Passwort eines Kontos aendern")
    p_setpw.add_argument("username")

    p_del = sub.add_parser("delete-user", help="Konto (und dessen Watchlist) loeschen")
    p_del.add_argument("username")

    sub.add_parser("backup-now", help="Sofort ein Backup erstellen (ausserhalb des Zeitplans)")

    p_decrypt = sub.add_parser(
        "decrypt-backup", help="Eine verschluesselte Backup-Datei entschluesseln"
    )
    p_decrypt.add_argument("input_path", help="Pfad zur .db.enc-Datei")
    p_decrypt.add_argument("output_path", help="Pfad fuer die entschluesselte .db-Datei")

    args = parser.parse_args()

    if args.command == "create-user":
        create_user(args.username)
    elif args.command == "list-users":
        list_users()
    elif args.command == "set-password":
        set_password(args.username)
    elif args.command == "delete-user":
        delete_user(args.username)
    elif args.command == "backup-now":
        backup_now()
    elif args.command == "decrypt-backup":
        decrypt_backup_cli(args.input_path, args.output_path)


if __name__ == "__main__":
    main()
