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
  (`https://watchlist.services.jan-brand.space/`). Zeigt die Watchlist,
  erlaubt Suche/Hinzufuegen/Entfernen und manuelle Regionspruefung.
- **Caddy**: Reverse-Proxy vor dem Backend, holt automatisch ein kostenloses
  Let's-Encrypt-Zertifikat fuer die Domain.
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

## Schritt 2: Backend + Caddy auf dem Ubuntu-Server deployen

Zieldomain fuer dieses Setup: **watchlist.services.jan-brand.space** (bereits
im mitgelieferten `Caddyfile` eingetragen). Lege dafuer **vorher** einen
A-Record (und falls dein Server IPv6 hat, zusaetzlich einen AAAA-Record) auf
die oeffentliche IP des Servers an - Caddy braucht das, um das Zertifikat zu
holen.

Die vollstaendige, kopierbare Befehlskette fuer Ubuntu steht in
[`DEPLOY.md`](./DEPLOY.md). Kurzfassung:

```bash
# 1) Docker installieren (falls noch nicht vorhanden)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

# 2) Repo klonen
git clone https://github.com/jan-brand/watchlist.git
cd watchlist

# 3) Konfiguration anlegen
cp .env.example .env
nano .env   # TMDB_API_KEY + API_KEY eintragen (siehe Schritt 1 oben)

# 4) Firewall: nur 80/443/22 nach aussen
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

# 5) Starten
docker compose up -d --build
docker compose logs -f
```

Danach ist die Watchlist unter **https://watchlist.services.jan-brand.space/**
erreichbar - Caddy holt beim ersten Start automatisch das Let's-Encrypt-Zertifikat.

### Wichtig: oeffentlicher Zugriff absichern

Der Server ist oeffentlich erreichbar. Der Service selbst verlangt bei
**jedem** API-Aufruf den Header `X-API-Key` (der Wert aus deiner `.env`) -
ohne den Key bekommt man nur HTTP 401. Dazu kommt bereits eingerichtet:

1. **HTTPS**: `Caddyfile` + der `caddy`-Dienst in `docker-compose.yml`
   terminieren TLS automatisch fuer `watchlist.services.jan-brand.space`.
2. **Kein direkter Zugriff aufs Backend**: Port 8000 ist in
   `docker-compose.yml` auf `127.0.0.1:8000` gebunden, also nur vom Server
   selbst (bzw. von Caddy) erreichbar, nicht direkt aus dem Internet.
3. **Firewall**: nur 80/443 (Caddy/HTTPS) und 22 (SSH) offen halten (siehe
   `ufw`-Befehle oben) - Port 8000 nicht zusaetzlich oeffnen.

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
2. **Backend-URL** eintragen: `https://watchlist.services.jan-brand.space`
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

Interaktive API-Doku (Swagger): `https://watchlist.services.jan-brand.space/docs`

## Automatische Verfuegbarkeitspruefung

Das Backend prueft im Hintergrund automatisch alle `REFRESH_INTERVAL_HOURS`
Stunden (Standard: 24) die DE-Verfuegbarkeit jedes Watchlist-Eintrags neu und
cached das Ergebnis - der manuelle "Neu pruefen"-Button bleibt zusaetzlich
verfuegbar, falls du sofort einen aktuellen Stand sehen willst. Zum
Deaktivieren `REFRESH_INTERVAL_HOURS=0` in der `.env` setzen und
`docker compose up -d` erneut ausfuehren.

## Bekannte Grenzen des Prototyps

- **Ein Nutzer, ein API-Key**: kein Mehrbenutzer-Login, der Key schuetzt die
  komplette Watchlist als Ganzes.
- **TMDb-Daten sind nicht immer 100% exakt** (JustWatch-Datenbasis, kann bei
  neuen Titeln verzoegert oder luecenhaft sein).
- **SQLite** reicht fuer eine private Watchlist locker aus, ist aber nicht
  fuer viele gleichzeitige Nutzer gedacht.
- Kein automatisches Backup der `watchlist_data`-Docker-Volume - bei Bedarf
  regelmaessig sichern:
  `docker run --rm -v watchlist_watchlist_data:/data -v $(pwd):/backup alpine tar czf /backup/watchlist-backup.tar.gz -C /data .`
