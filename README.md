# Watchlist Home Service

Ein selbstgehosteter Service fuer deine Film-/Serien-Watchlist mit automatischer
Streaming-Verfuegbarkeitspruefung (Netflix, Prime, Disney+, ...) fuer Deutschland,
plus eine Firefox-Erweiterung (Desktop & Android), mit der du direkt aus der
Erweiterungs-Suche Titel zur Watchlist hinzufuegen kannst.

**Status:** funktionierender Prototyp. Siehe "Bekannte Grenzen" unten fuer das,
was fuer einen produktiven Dauerbetrieb noch fehlt.

## Architektur

- **Backend**: Python/FastAPI + SQLite, laeuft als Docker-Container.
  Nutzt die kostenlose [TMDb-API](https://www.themoviedb.org/) (Daten stammen
  von JustWatch) fuer Suche und Streaming-Verfuegbarkeit.
- **Web-UI**: eine einzelne HTML-Seite, vom Backend selbst ausgeliefert
  (`http://deine-vm:8000/`). Zeigt die Watchlist, erlaubt Suche/Hinzufuegen/
  Entfernen und manuelle Regionspruefung.
- **Firefox-Erweiterung**: Popup mit Suche + "Watchlist"-Button, Kontextmenue
  ("Text markieren -> zur Watchlist suchen") auf Desktop, Einstellungsseite
  fuer Backend-URL + API-Key. Laeuft auf Firefox Desktop und Firefox fuer
  Android (Manifest V3, ab Firefox 118 auf Android unterstuetzt).

Die Standard-Region fuer die automatische Pruefung ist **DE**. Jeder
Watchlist-Eintrag hat zusaetzlich ein Feld "Region pruefen", mit dem du
**manuell** eine andere Region abfragen kannst (z.B. wenn du dein VPN auf die
USA umgestellt hast und wissen willst, ob der Titel dort verfuegbar ist). Das
passiert nur auf Knopfdruck, nie automatisch.

## Schritt 1: TMDb-API-Key besorgen (kostenlos)

1. Account anlegen auf https://www.themoviedb.org/signup
2. Danach: Einstellungen -> API -> "API Key (v3 auth)" anfordern
   (Verwendungszweck z.B. "privates Watchlist-Tool" angeben)
3. Den Key brauchst du gleich fuer `TMDB_API_KEY`

## Schritt 2: Backend auf der Strato-VM deployen

Voraussetzung: Docker + Docker Compose auf der VM installiert.

```bash
# Projekt auf die VM kopieren, z.B. per scp oder git
scp -r watchlist-project/ user@deine-vm:/opt/

ssh user@deine-vm
cd /opt/watchlist-project

cp .env.example .env
nano .env   # TMDB_API_KEY eintragen, API_KEY auf einen langen Zufallswert setzen
            # (z.B. generieren mit: openssl rand -hex 24)

docker compose up -d --build
```

Danach ist die Watchlist erreichbar unter `http://<vm-ip>:8000/`.

### Wichtig: oeffentlicher Zugriff absichern

Die VM ist oeffentlich erreichbar. Der Service selbst verlangt bei **jedem**
API-Aufruf den Header `X-API-Key` (der Wert aus deiner `.env`) - ohne den
Key bekommt man nur HTTP 401. Trotzdem empfohlen fuer echten Dauerbetrieb:

1. **HTTPS**: Port 8000 nicht direkt offen lassen, sondern einen
   Reverse-Proxy mit TLS davorschalten, z.B. [Caddy](https://caddyserver.com/)
   (ein `Caddyfile` mit `watchlist.deine-domain.de { reverse_proxy localhost:8000 }`
   reicht und holt automatisch ein Let's-Encrypt-Zertifikat). Ohne HTTPS geht
   dein API-Key unverschluesselt uebers Netz.
2. In `docker-compose.yml` dann den Port auf `127.0.0.1:8000:8000` binden,
   damit nur der lokale Reverse-Proxy zugreifen kann, nicht direkt das Internet.
3. Firewall der Strato-VM: nur Port 80/443 (fuer den Reverse-Proxy) und 22 (SSH)
   oeffnen, 8000 nicht direkt ins Internet.

## Schritt 3: Firefox-Erweiterung installieren

### Desktop (temporaer, zum Testen)

1. `about:debugging#/runtime/this-firefox` oeffnen
2. "Temporaeres Add-on laden" -> die Datei `extension/manifest.json` auswaehlen
3. Fertig - Icon erscheint in der Symbolleiste

Das temporaere Add-on verschwindet beim Firefox-Neustart. Fuer dauerhafte
Nutzung musst du die Erweiterung signieren lassen (siehe unten) oder
`xpinstall.signatures.required` in `about:config` auf Firefox Developer
Edition / Nightly deaktivieren.

### Dauerhaft signieren (Desktop + Android)

1. Ordner `extension/` als `.zip` packen
2. Kostenlosen Account auf https://addons.mozilla.org/developers/ anlegen
3. "Submit a New Add-on" -> "On your own" (unlisted, nur fuer dich, landet
   nicht im oeffentlichen Store) -> zip hochladen
4. Mozilla signiert automatisch -> du bekommst eine `.xpi`-Datei zum Download
5. Diese `.xpi` in Firefox Desktop per Drag&Drop installieren

### Firefox fuer Android

1. Firefox fuer Android (ab Version 118) installieren
2. Die oben erzeugte signierte `.xpi`-Datei auf dem Handy oeffnen
   (z.B. per Link, den du dir selbst schickst, oder ueber den Dateimanager) -
   Firefox bietet dann "Installieren" an
3. Alternativ: in Firefox Android unter Einstellungen -> "Add-ons" nach
   deinem (unlisted) Add-on-Link suchen, den AMO dir nach dem Upload gibt

### Erweiterung konfigurieren

1. Rechtsklick auf das Erweiterungs-Icon -> "Einstellungen verwalten" (oder
   beim ersten Oeffnen des Popups auf "Jetzt einrichten" klicken)
2. **Backend-URL** eintragen: `https://watchlist.deine-domain.de` (oder
   `http://<vm-ip>:8000` falls ohne Reverse-Proxy)
3. **API-Key** eintragen: der gleiche Wert wie `API_KEY` in deiner `.env`
4. Speichern

Danach: Erweiterungs-Icon klicken -> Titel suchen -> "+ Watchlist" klicken.

## API-Uebersicht (fuer eigene Erweiterungen/Skripte)

Alle Endpunkte (ausser `/api/health`) benoetigen den Header `X-API-Key: <dein-key>`.

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/search?q=matrix` | TMDb-Suche (Filme + Serien) |
| GET | `/api/watchlist` | Watchlist mit gecachten DE-Anbietern |
| POST | `/api/watchlist` | `{tmdb_id, media_type}` hinzufuegen |
| DELETE | `/api/watchlist/{id}` | Eintrag entfernen |
| POST | `/api/watchlist/{id}/refresh` | DE-Verfuegbarkeit neu pruefen |
| GET | `/api/watchlist/{id}/providers?region=US` | manuelle Pruefung einer anderen Region |

Interaktive API-Doku (Swagger): `http://<vm-ip>:8000/docs`

## Bekannte Grenzen des Prototyps

- **Ein Nutzer, ein API-Key**: kein Mehrbenutzer-Login, der Key schuetzt die
  komplette Watchlist als Ganzes.
- **TMDb-Daten sind nicht immer 100% exakt** (JustWatch-Datenbasis, kann bei
  neuen Titeln verzoegert oder luecenhaft sein).
- **Keine automatischen Benachrichtigungen**, wenn ein Titel neu bei einem
  Anbieter verfuegbar wird - die DE-Pruefung passiert aktuell nur beim
  Hinzufuegen und auf manuellen "Neu pruefen"-Klick. Liesse sich leicht als
  taeglicher Cron-Job ergaenzen, der `/refresh` fuer alle Eintraege aufruft.
- **SQLite** reicht fuer eine private Watchlist locker aus, ist aber nicht
  fuer viele gleichzeitige Nutzer gedacht.
- Kein automatisches Backup der `watchlist_data`-Docker-Volume - bei Bedarf
  regelmaessig `docker run --rm -v watchlist-project_watchlist_data:/data ...`
  sichern.
