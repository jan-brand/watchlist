# Popcornliste

Markenname des Services: **Popcornliste**. Dieses Dokument beschreibt weiterhin
den technischen Aufbau (Repos, Code, Variablen heissen intern weiterhin
"Watchlist") - der Name, den Nutzer in der Web-App, der Firefox-Erweiterung
und im Login sehen, ist Popcornliste.

Ein selbstgehosteter Service fuer Film-/Serien-Watchlists mit automatischer
Streaming-Verfuegbarkeitspruefung (Netflix, Prime, Disney+, ...) fuer Deutschland,
plus eine Firefox-Erweiterung (Desktop & Android), mit der man direkt aus der
Erweiterungs-Suche Titel zur eigenen Watchlist hinzufuegen kann.

**Mehrere Konten**: jedes Konto (z.B. fuer dich und Familie/Freunde) hat eine
eigene, getrennte Watchlist. Konten werden vom Server-Admin per CLI angelegt,
es gibt keine oeffentliche Selbstregistrierung.

**Status:** funktionierender Prototyp. Siehe "Bekannte Grenzen" unten fuer das,
was fuer einen produktiven Dauerbetrieb noch fehlt.

## Architektur

- **Backend**: Python/FastAPI + SQLite, laeuft als Docker-Container.
  Nutzt die kostenlose [TMDb-API](https://www.themoviedb.org/) (Daten stammen
  von JustWatch) fuer Suche und Streaming-Verfuegbarkeit.
- **Web-UI**: eine einzelne HTML-Seite, vom Backend selbst ausgeliefert
  (`https://watchlist.services.jan-brand.space/`). Zeigt nach Login die
  eigene Watchlist, erlaubt Suche/Hinzufuegen/Entfernen, Pruefung in
  gaengigen VPN-Laendern per Knopfdruck sowie manuelle Einzel-Regionspruefung.
- **Reverse-Proxy**: der bestehende Apache auf dem Server bekommt einen
  zusaetzlichen vHost (`deploy/apache-watchlist.conf`), der per
  `certbot --apache` ein Let's-Encrypt-Zertifikat fuer die Domain holt und
  auf den Backend-Container proxyt. Kein zweiter Webserver noetig.
- **Firefox-Erweiterung**: Popup mit eigenem Login (Benutzername/Passwort),
  Suche + "Watchlist"-Button, Kontextmenue ("Text markieren -> zur Watchlist
  suchen") auf Desktop, Einstellungsseite fuer die Backend-URL. Laeuft auf
  Firefox Desktop und Firefox fuer Android (Manifest V3, ab Firefox 140 auf
  Android 142 unterstuetzt).

### Konten

- Es gibt **kein** Registrierungsformular. Konten werden auf dem Server per
  CLI angelegt (`docker compose exec watchlist node scripts/create-user.mjs
  <name> <passwort>`, siehe Schritt 3 unten).
- Jedes Konto hat eine komplett eigene Watchlist - weder die Web-UI noch die
  Erweiterung zeigen Eintraege anderer Konten.
- Login funktioniert fuer Web-UI und Erweiterung identisch (gleicher
  Benutzername/Passwort), aber als getrennte Sessions: Web-UI nutzt ein
  Cookie, die Erweiterung ein in ihren Einstellungen gespeichertes Token -
  ein Logout in der Web-UI loggt die Erweiterung also nicht mit aus (und
  umgekehrt).

Die Standard-Region fuer die automatische Pruefung ist **DE**. Jeder
Watchlist-Eintrag hat zusaetzlich einen Button "In gaengigen Laendern
pruefen", der auf Knopfdruck (nie automatisch) in einem Rutsch nachsieht, ob
ein Streaming-Dienst den Titel in einer festen Liste gaengiger
VPN-Laender anbietet - Deutschland, Oesterreich, Schweiz, USA,
Grossbritannien, Frankreich, Spanien, Italien, Niederlande, Kanada, Schweden,
Polen (siehe `backend/app/regions.py`). Das kostet dank TMDb's API genau
**eine** Anfrage pro Titel, egal fuer wie viele Laender geprueft wird - TMDb
liefert ohnehin alle Laender in einer Antwort zurueck. Fuer Laender, die nicht
auf dieser Liste stehen, gibt es zusaetzlich ein Feld fuer die manuelle
Einzelabfrage eines beliebigen Laender-Codes.

### Weitere Features (Web-UI)

Diese Funktionen gibt es nur in der Web-UI, nicht in der Firefox-Erweiterung
(die bleibt bewusst auf Suche + Hinzufuegen beschraenkt):

- **Status pro Eintrag**: Geplant / Am Schauen / Fertig, mit Filter-Tabs ueber
  der Watchlist.
- **Bewertung & Notizen**: 5-Sterne-Bewertung und ein freies Notizfeld pro
  Eintrag.
- **Abonnierte Streaming-Dienste** (Einstellungen-Tab): welche Dienste man
  selbst hat, wird fuer Badge-Hervorhebung ("habe ich schon") und zur
  Filterung von Benachrichtigungen genutzt.
- **Benachrichtigungen bei neuer Verfuegbarkeit**: wenn die automatische
  Hintergrund-Pruefung (oder ein manuelles "Neu pruefen") feststellt, dass ein
  Titel neu bei einem abonnierten Dienst verfuegbar ist, bekommt das
  jeweilige Konto eine Push-Benachrichtigung (ueber [ntfy](https://ntfy.sh),
  kostenlos, App fuer Android/iOS/Desktop) und/oder eine E-Mail - beide
  Kanaele werden pro Konto in den Einstellungen konfiguriert und sind
  optional. Ohne hinterlegte Abo-Liste wird bei jedem neu erkannten Anbieter
  benachrichtigt.
- **Vorschlaege zwischen Konten**: ein Eintrag kann an ein anderes Konto auf
  demselben Server "vorgeschlagen" werden; das Zielkonto sieht den Vorschlag
  im Tab "Vorschlaege" und kann ihn mit einem Klick in die eigene Watchlist
  uebernehmen oder ablehnen.
- **Trailer**: Button "▶ Trailer" pro Eintrag oeffnet den (via TMDb
  gefundenen) offiziellen YouTube-Trailer in einem neuen Tab.
- **Aehnliche Titel**: Button pro Eintrag zeigt TMDb-Empfehlungen zum Titel,
  jeweils mit direktem "+ Watchlist"-Button.
- **Genres & Genre-Filter**: beim Hinzufuegen werden die TMDb-Genres
  mitgespeichert; ueber der Watchlist gibt es anklickbare Genre-Chips zum
  Filtern (zusaetzlich zu den Status-Filter-Tabs).
- **Episodenfortschritt bei Serien**: Felder "Staffel"/"Folge zuletzt
  geschaut" pro Serien-Eintrag.
- **Sortierung**: Dropdown ueber der Watchlist (neueste zuerst, Titel A-Z,
  Bewertung, Jahr).
- **"Was soll ich heute schauen?"**: Zufallsbutton waehlt einen Titel aus der
  "Geplant"-Liste aus.
- **Export**: Buttons "Export (CSV)"/"Export (JSON)" laden die eigene
  Watchlist als Datei herunter (persoenliches Backup/Portabilitaet).
- **Release-Erinnerung**: wird beim automatischen Hintergrund-Check ein noch
  nicht erschienener Titel als inzwischen erschienen erkannt (anhand des bei
  Verfuegbarkeitspruefungen mitgefuehrten TMDb-Erscheinungsdatums, ohne
  zusaetzlichen TMDb-Request), bekommt das Konto einmalig eine
  Benachrichtigung ueber denselben Kanal wie bei neuer Streaming-Verfuegbarkeit.
- **Gemeinsame Familien-/Gruppenliste**: oberhalb der Watchlist laesst sich
  zwischen "Meine Liste" und "Gemeinsame Liste" umschalten. Ein Eintrag kann
  wahlweise in die eigene oder in die gemeinsame Liste aufgenommen werden
  (Auswahlfeld neben der Suche); die gemeinsame Liste ist fuer alle Konten
  auf diesem Server gleichermassen sichtbar und bearbeitbar (Status,
  Bewertung, Notizen, Entfernen), Eintraege zeigen dabei an, welches Konto
  sie hinzugefuegt hat. Export (CSV/JSON) respektiert die aktuell gewaehlte
  Liste.
- **Oeffentlicher Lese-Link**: in den Einstellungen laesst sich pro Konto ein
  Link aktivieren, ueber den die eigene (persoenliche, nicht die gemeinsame)
  Watchlist ohne Login nur-lesend angesehen werden kann - ohne Notizen, zum
  Teilen z.B. mit Leuten ohne eigenes Konto. Der Link laesst sich jederzeit
  neu erzeugen (macht den alten ungueltig) oder wieder deaktivieren.
- **Zwei-Faktor-Login (2FA)**: optionaler zusaetzlicher Code aus einer
  Standard-Authenticator-App (Google Authenticator, Aegis, Authy, Bitwarden,
  ...) beim Login, pro Konto in den Einstellungen aktivierbar. Es wird kein
  QR-Code gerendert - die App bekommt das Secret bzw. die otpauth-URI als
  Text zum manuellen Eintragen/Importieren (siehe Einstellungen-Tab).

## Schritt 1: TMDb-API-Key besorgen (kostenlos)

1. Account anlegen auf https://www.themoviedb.org/signup
2. Danach: Einstellungen -> API -> "API Key (v3 auth)" anfordern
   (Verwendungszweck z.B. "privates Watchlist-Tool" angeben)
3. Den Key brauchst du gleich fuer `TMDB_API_KEY`

## Schritt 2: Backend auf dem Ubuntu-Server deployen

Zieldomain fuer dieses Setup: **watchlist.services.jan-brand.space**. Lege
dafuer **vorher** einen A-Record (und falls dein Server IPv6 hat, zusaetzlich
einen AAAA-Record) auf die oeffentliche IP des Servers an - certbot braucht
das, um das Zertifikat zu holen.

Auf diesem Server laeuft bereits ein Apache fuer andere Domains, daher bindet
der Watchlist-Container nur lokal (`127.0.0.1:8000`) und Apache bekommt
zusaetzlich einen vHost, der per Reverse-Proxy darauf zeigt - es laeuft kein
zweiter Webserver parallel auf Port 80/443.

Die vollstaendige, kopierbare Befehlskette steht in [`DEPLOY.md`](./DEPLOY.md).
Kurzfassung:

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
nano .env   # TMDB_API_KEY eintragen (siehe Schritt 1 oben)

# 4) Backend-Container starten (bindet nur 127.0.0.1:8000)
docker compose up -d --build
curl -s http://127.0.0.1:8000/api/health   # erwartet: {"status":"ok"}

# 5) Erstes Konto anlegen
docker compose exec watchlist node scripts/create-user.mjs dein-name dein-passwort

# 6) Apache-vHost + Zertifikat (Details & Troubleshooting in DEPLOY.md)
sudo a2enmod proxy proxy_http headers
sudo cp deploy/apache-watchlist.conf /etc/apache2/sites-available/watchlist.conf
sudo a2ensite watchlist
sudo apache2ctl configtest && sudo systemctl reload apache2
sudo certbot --apache -d watchlist.services.jan-brand.space
```

Danach ist die Watchlist unter **https://watchlist.services.jan-brand.space/**
erreichbar.

### Weitere Konten anlegen (z.B. fuer Familie/Freunde)

```bash
docker compose exec watchlist node scripts/create-user.mjs <name> <passwort>
```

Weitere Befehle:

```bash
docker compose exec watchlist node scripts/list-users.mjs
docker compose exec watchlist node scripts/set-password.mjs <name> <neues-passwort>
docker compose exec watchlist node scripts/delete-user.mjs <name>
```

Anders als bei der alten Python-Version werden Benutzername/Passwort hier
als Argument uebergeben statt interaktiv abgefragt (einfacher per
`docker compose exec` aufzurufen) - nur `delete-user` fragt wegen der
Loeschbestaetigung weiterhin interaktiv nach. Passwoerter landen dadurch in
der Shell-History; auf einem geteilten Server stattdessen z.B. `history -d`
danach nutzen, oder die Historie fuer diese Zeile vorher mit einem
fuehrenden Leerzeichen unterdruecken (`HISTCONTROL=ignorespace`, falls
gesetzt).

### Wichtig: oeffentlicher Zugriff absichern

Der Server ist oeffentlich erreichbar. Jeder Zugriff - Web-UI wie
Erweiterung - verlangt ein Login mit einem per CLI angelegten Konto
(Benutzername/Passwort). Web-UI bekommt dabei ein `httponly`-Session-Cookie
(30 Tage gueltig), die Erweiterung ein Token, das sie als
`Authorization: Bearer`-Header mitschickt - beides vom selben `/api/login`
ausgestellt, aber unabhaengige Sessions.

Dazu kommt:

1. **HTTPS**: der Apache-vHost + `certbot --apache` terminieren TLS fuer
   `watchlist.services.jan-brand.space`.
2. **Kein direkter Zugriff aufs Backend**: Port 8000 ist in
   `docker-compose.yml` auf `127.0.0.1:8000` gebunden, also nur vom Server
   selbst (bzw. von Apache) erreichbar, nicht direkt aus dem Internet.
3. **Firewall**: nur 80/443 (Apache/HTTPS) und 22 (SSH) offen halten, Port
   8000 nicht zusaetzlich oeffnen.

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
4. Mozilla fragt beim Upload nach der Datenerhebungs-Deklaration
   (`data_collection_permissions` im Manifest, seit November 2025 fuer alle
   neuen Add-ons Pflicht): die Erweiterung ist dort bereits ehrlich als
   `authenticationInfo` (Login-Zugangsdaten) + `searchTerms` (Suchbegriffe)
   deklariert - beides geht ausschliesslich an den von dir selbst
   eingetragenen Backend-Server, nirgendwo sonst hin.
5. Mozilla signiert automatisch -> du bekommst eine `.xpi`-Datei zum Download
6. Diese `.xpi` in Firefox Desktop per Drag&Drop installieren

### Firefox fuer Android

1. Firefox fuer Android (ab Version 142) installieren
2. Die oben erzeugte signierte `.xpi`-Datei auf dem Handy oeffnen
   (z.B. per Link, den du dir selbst schickst, oder ueber den Dateimanager) -
   Firefox bietet dann "Installieren" an
3. Alternativ: in Firefox Android unter Einstellungen -> "Add-ons" nach
   deinem (unlisted) Add-on-Link suchen, den AMO dir nach dem Upload gibt

### Erweiterung konfigurieren

1. Rechtsklick auf das Erweiterungs-Icon -> "Einstellungen verwalten" (oder
   beim ersten Oeffnen des Popups auf "Jetzt einrichten" klicken)
2. **Backend-URL** eintragen: `https://watchlist.services.jan-brand.space`,
   speichern
3. Erweiterungs-Icon erneut klicken -> im Popup mit dem eigenen
   Benutzernamen/Passwort einloggen (Konto muss vorher per CLI angelegt sein,
   siehe oben)

Danach: Erweiterungs-Icon klicken -> Titel suchen -> "+ Watchlist" klicken.
Landet in der Watchlist des eingeloggten Kontos. Mehrere Personen auf
demselben Geraet/Firefox-Profil muessten sich jeweils aus- und wieder
einloggen (es gibt keine Profil-Umschaltung innerhalb der Erweiterung).

## API-Uebersicht (fuer eigene Erweiterungen/Skripte)

Alle Endpunkte (ausser `/api/health`, `/api/login`) benoetigen entweder
einen `Authorization: Bearer <token>`-Header oder ein gueltiges
Session-Cookie - beide kommen aus `/api/login`.

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/login` | `{username, password}` -> bei 2FA-Konto `{requires_totp: true, pending_token}`, sonst Session-Cookie + Token im Response-Body |
| POST | `/api/login/totp` | `{pending_token, code}` -> zweiter Schritt bei aktivem 2FA, liefert wie ein normaler Login Session-Cookie + Token |
| POST | `/api/logout` | Eigene Session invalidieren |
| GET | `/api/me` | Prueft Login, liefert `{username}` |
| GET | `/api/search?q=matrix` | TMDb-Suche (Filme + Serien) |
| GET | `/api/watchlist?scope=mine\|shared` | Watchlist mit gecachten DE-Anbietern - `mine` (Standard) die eigene, `shared` die gemeinsame Liste aller Konten |
| POST | `/api/watchlist` | `{tmdb_id, media_type, shared?}` hinzufuegen - `shared: true` legt den Eintrag in der gemeinsamen statt der eigenen Liste an |
| DELETE | `/api/watchlist/{id}` | Eigenen Eintrag entfernen |
| POST | `/api/watchlist/{id}/refresh` | DE-Verfuegbarkeit neu pruefen (nur eigene Eintraege) |
| GET | `/api/watchlist/{id}/providers?region=US` | manuelle Pruefung einer einzelnen anderen Region (nur eigene Eintraege) |
| GET | `/api/watchlist/{id}/providers/common` | Pruefung in allen gaengigen VPN-Laendern auf einmal, kostet 1 TMDb-Anfrage (nur eigene Eintraege) |
| PATCH | `/api/watchlist/{id}` | `{status?, rating?, notes?}` teilweise aktualisieren (nur eigene Eintraege) |
| GET | `/api/providers/known` | Liste bekannter DE-Streaming-Dienste (fuer die Abo-Auswahl) |
| GET/PUT | `/api/account/providers` | eigene abonnierte Dienste lesen/setzen (`{subscribed: [...]}`) |
| GET/PUT | `/api/account/notifications` | eigene Benachrichtigungs-Kanaele lesen/setzen (`{email?, ntfy_topic?}`) |
| GET | `/api/users` | andere Konten auf diesem Server (nur Benutzername, fuer "Vorschlagen") |
| POST | `/api/watchlist/{id}/suggest` | `{to_username}` eigenen Eintrag einem anderen Konto vorschlagen |
| GET | `/api/suggestions` | offene, an mich gerichtete Vorschlaege |
| POST | `/api/suggestions/{id}/accept` | Vorschlag annehmen -> landet in eigener Watchlist |
| POST | `/api/suggestions/{id}/dismiss` | Vorschlag ablehnen |
| GET | `/api/watchlist/{id}/trailer` | YouTube-Video-Key des besten gefundenen Trailers (oder `null`) |
| GET | `/api/watchlist/{id}/similar` | TMDb-Empfehlungen zu diesem Titel (gleiches Format wie `/api/search`) |
| GET | `/api/tmdb/{media_type}/{tmdb_id}` | Volle TMDb-Details (Beschreibung, Genres) zu einem beliebigen Titel - fuer die aufklappbare Detail-Ansicht bei "Aehnliche Titel" |
| GET | `/api/watchlist/export?format=json\|csv&scope=mine\|shared` | Watchlist (eigene oder gemeinsame) als Datei herunterladen |
| GET/PUT | `/api/account/public-share` | eigenen oeffentlichen Lese-Link lesen/setzen (`{enabled, regenerate?}`) |
| GET | `/api/public/{token}` | unauthentifiziert: persoenliche Liste des Token-Inhabers, nur lesend (kein Login noetig) |
| GET/POST | `/api/account/2fa`, `/api/account/2fa/setup`, `/api/account/2fa/confirm`, `/api/account/2fa/disable` | 2FA-Status lesen bzw. einrichten (`{secret, otpauth_uri}`), per Code bestaetigen (`{code}`), mit Passwort deaktivieren (`{password}`) |

Interaktive API-Doku (Swagger): `https://watchlist.services.jan-brand.space/docs`

## Automatische Verfuegbarkeitspruefung

Das Backend prueft im Hintergrund automatisch alle `REFRESH_INTERVAL_HOURS`
Stunden (Standard: 24) die DE-Verfuegbarkeit jedes Watchlist-Eintrags neu und
cached das Ergebnis - der manuelle "Neu pruefen"-Button bleibt zusaetzlich
verfuegbar, falls du sofort einen aktuellen Stand sehen willst. Zum
Deaktivieren `REFRESH_INTERVAL_HOURS=0` in der `.env` setzen und
`docker compose up -d` erneut ausfuehren.

## Automatisches verschluesseltes Backup

Optional, standardmaessig deaktiviert. Sichert die SQLite-Datenbank
periodisch an einen externen Ort (z.B. ein Netzwerkordner oder
Cloud-Sync-Verzeichnis, das per Docker-Volume eingehaengt wird), damit ein
Backup auch einen Totalausfall des Servers selbst uebersteht.

### Einrichten

1. In `.env` `BACKUP_DIR=/app/backup` setzen (das ist der Pfad im
   Container, den `docker-compose.yml` bereits auf einen Host-Ordner
   mountet).
2. Optional `BACKUP_HOST_DIR` auf einen Pfad ausserhalb dieses Servers
   setzen (externe Platte, Netzwerkordner, Cloud-Sync) - Standard ist ein
   lokaler `./backup`-Ordner neben `docker-compose.yml`.
3. **Dringend empfohlen**: `BACKUP_ENCRYPTION_KEY` auf eine eigene,
   sichere Passphrase setzen, sobald Backups den Server verlassen koennten.
   Ohne gesetzten Schluessel werden Backups unverschluesselt abgelegt.
4. `BACKUP_INTERVAL_HOURS` (Standard 24) und `BACKUP_KEEP_COUNT`
   (Standard 14, wie viele der juengsten Backups aufbewahrt werden) bei
   Bedarf anpassen.
5. `docker compose up -d` erneut ausfuehren.

Verschluesselung nutzt Node's eingebautes `crypto`-Modul (AES-256-GCM,
authentifiziert) statt einer Drittanbieter-Bibliothek. Das ist funktional
aequivalent zur ChaCha20+HMAC-Implementierung der alten Python-Version, aber
nicht binaerkompatibel - ein mit der alten App erstelltes `.db.enc` laesst
sich damit nicht entschluesseln (und umgekehrt).

### Manuelles Backup / Wiederherstellen

```bash
# Sofort ein Backup erstellen (zusaetzlich zum automatischen Zeitplan)
docker compose exec watchlist node scripts/backup-now.mjs

# Ein verschluesseltes Backup wiederherstellen
docker compose exec watchlist node scripts/decrypt-backup.mjs /app/backup/watchlist-20260101-120000.db.enc /app/backup/restored.db <passphrase>
```

**Wichtig**: die `BACKUP_ENCRYPTION_KEY`-Passphrase gut aufbewahren (z.B.
Passwort-Manager) - ohne sie lassen sich bestehende Backups nicht
entschluesseln, auch nicht von dir selbst. Die zur Verschluesselung
verwendete `salt.bin` liegt im selben Ordner wie die Backups und muss beim
Wiederherstellen ebenfalls vorhanden sein (wird von `decrypt-backup`
automatisch mitgelesen).

## Bekannte Grenzen des Prototyps

- **Sessions liegen im Arbeitsspeicher**: ein Neustart des Backends loggt
  alle Konten aus (Web-UI und Erweiterung) - einfach neu einloggen, es gehen
  keine Watchlist-Daten verloren.
- **Keine Passwort-Reset-Funktion**: nur per CLI (`set-password`) aenderbar,
  es gibt keine "Passwort vergessen"-Mail.
- **Benachrichtigungen sind best-effort**: schlaegt der Versand fehl (z.B.
  SMTP nicht konfiguriert, ntfy.sh nicht erreichbar), wird das nur geloggt -
  der Hintergrund-Refresh bricht dadurch nie ab.
- **TMDb-Daten sind nicht immer 100% exakt** (JustWatch-Datenbasis, kann bei
  neuen Titeln verzoegert oder luecenhaft sein).
- **SQLite** reicht fuer eine private Watchlist locker aus, ist aber nicht
  fuer viele gleichzeitige Nutzer gedacht.
- **Automatisches Backup ist optional und standardmaessig deaktiviert** -
  siehe Abschnitt "Automatisches verschluesseltes Backup" oben zum
  Aktivieren. Ohne das gehen bei einem Totalausfall des Servers
  Watchlist-Daten verloren.
- **2FA-Pending-Logins liegen im Arbeitsspeicher** (wie Sessions): ein
  Neustart des Backends waehrend eines offenen zweiten Login-Schritts macht
  den `pending_token` ungueltig - einfach den Login-Vorgang neu starten.
