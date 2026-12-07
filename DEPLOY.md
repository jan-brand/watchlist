# Deployment: watchlist.services.jan-brand.space (Ubuntu-Server)

Komplette, kopierbare Befehlskette fuer deinen Ubuntu-Server. Dieser Server
hat bereits einen laufenden **Apache** auf Port 80/443 fuer andere Seiten/
Domains - der Watchlist-Container selbst bindet deshalb nur auf
`127.0.0.1:8000`, und Apache bekommt einen zusaetzlichen vHost, der als
Reverse-Proxy auf den Container zeigt (plus Zertifikat per `certbot --apache`).
Es laeuft also kein zweiter Webserver/Reverse-Proxy (kein Caddy) parallel zu
Apache um Port 80/443.

Fuehre alles als dein normaler sudo-faehiger Nutzer aus.

## 0) Voraussetzung: DNS

Lege **vor** dem Zertifikats-Schritt einen DNS-A-Record an:

```
watchlist.services.jan-brand.space  ->  <oeffentliche IPv4 deines Servers>
```

Hat der Server auch eine IPv6-Adresse, zusaetzlich einen AAAA-Record anlegen.
Pruefen, ob die DNS-Aenderung schon angekommen ist:

```bash
dig +short watchlist.services.jan-brand.space
```

## 1) Docker + Docker Compose installieren (falls noch nicht vorhanden)

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker   # aktiviert die neue Gruppenmitgliedschaft fuer diese Shell
docker --version
docker compose version
```

## 2) Firewall

Falls noch nicht geschehen (auf diesem Server lief ufw vermutlich schon fuer
die bestehenden Apache-Seiten):

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
```

## 3) Repo klonen

```bash
git clone https://github.com/jan-brand/watchlist.git
cd watchlist
```

## 4) Konfiguration

```bash
cp .env.example .env
nano .env
```

In der `.env` ausfuellen:

- `TMDB_API_KEY` - kostenloser Key von https://www.themoviedb.org/settings/api
  (Account anlegen -> Einstellungen -> API -> "API Key (v3 auth)")
- `AUTH_COOKIE_SECURE` auf `true` lassen (so bleibt es, weil hier hinter
  Apache/HTTPS deployt wird)
- `TMDB_REGION` kann auf `DE` stehen bleiben
- `REFRESH_INTERVAL_HOURS` kann auf `24` stehen bleiben
- `NTFY_SERVER`, `SMTP_*` sind optional und nur noetig, wenn Konten
  Push-/E-Mail-Benachrichtigungen bei neuer Streaming-Verfuegbarkeit nutzen
  sollen (jedes Konto schaltet das selbst in der Web-UI unter
  "Einstellungen" an/aus) - leer lassen ist voellig in Ordnung, dann bleibt
  die Funktion fuer alle Konten einfach ungenutzt.
- `BACKUP_*` sind optional und standardmaessig deaktiviert (leeres
  `BACKUP_DIR`). Zum Aktivieren siehe README.md, Abschnitt "Automatisches
  verschluesseltes Backup" - kurz: `BACKUP_DIR=/app/backup` setzen, eine
  eigene `BACKUP_ENCRYPTION_KEY`-Passphrase vergeben und gut aufbewahren,
  optional `BACKUP_HOST_DIR` auf einen externen Pfad zeigen lassen.

Benutzerkonten (Benutzername/Passwort) gehoeren **nicht** in die `.env` -
die legst du in Schritt 6 per CLI an.

## 5) Backend-Container starten

```bash
docker compose up -d --build
docker compose logs -f watchlist
```

Der Container bindet nur auf `127.0.0.1:8000` - das ist bewusst so, damit er
nicht mit dem bestehenden Apache auf Port 80/443 kollidiert und nicht direkt
aus dem Internet erreichbar ist.

Testen (noch ohne Domain/HTTPS, nur lokal auf dem Server):

```bash
curl -s http://127.0.0.1:8000/api/health
```

Erwartete Ausgabe: `{"status":"ok"}`

## 6) Konten und Daten

> **Stand Node/React-Rewrite:** Der Backend-Container ist jetzt NestJS
> (`Dockerfile`/`docker-compose.yml` im Repo-Root), nicht mehr das
> Python-Backend unter `backend/`. Die restlichen Abschnitte dieser Datei
> (Apache-vHost, Troubleshooting) sind noch auf den alten Python-Container
> zugeschnitten und werden noch ueberarbeitet - die Grundidee (Apache
> reverse-proxied auf `127.0.0.1:8000`) bleibt aber identisch.

### Bestehende Daten aus dem alten Python-Backend uebernehmen

Beide Container nutzen dasselbe Docker-Volume (`watchlist_data` ->
`/app/data`), die alte `watchlist.db` bleibt darin also einfach liegen,
auch nachdem der neue Container darauf zugreift. Einmalig nach dem ersten
`docker compose up -d --build` mit dem neuen Image:

```bash
docker compose exec watchlist node scripts/migrate-from-python.mjs
```

Das uebertraegt alle Konten (inkl. Passwort - der alte Hash funktioniert
beim Login sofort weiter und wird im Hintergrund automatisch auf das neue
Format umgestellt) und die komplette Watchlist. Noch nicht mit-migriert:
Vorschlaege zwischen Konten (Feature existiert im neuen Backend noch
nicht) - das Skript meldet das am Ende, falls vorhanden.

### Neues Konto anlegen (ohne Python-Backend)

```bash
docker compose exec watchlist node scripts/create-user.mjs <name> <passwort>
```

## 7) Apache-vHost + Zertifikat einrichten

```bash
# Benoetigte Apache-Module aktivieren
sudo a2enmod proxy proxy_http headers

# vHost-Config aus dem Repo uebernehmen
sudo cp deploy/apache-watchlist.conf /etc/apache2/sites-available/watchlist.conf
sudo a2ensite watchlist

# Config pruefen und Apache neu laden
sudo apache2ctl configtest
sudo systemctl reload apache2

# Zertifikat holen (certbot sollte auf diesem Server schon installiert sein,
# da andere Domains bereits ueber Apache HTTPS laufen; falls nicht:
# sudo apt-get install -y certbot python3-certbot-apache)
sudo certbot --apache -d watchlist.services.jan-brand.space
```

certbot traegt das Zertifikat automatisch in die vHost-Config ein und
richtet die automatische Erneuerung ein (Timer/Cronjob existiert bei dir
vermutlich schon aus den bestehenden Domains - `sudo certbot renew --dry-run`
zum Testen).

## 8) Pruefen

```bash
curl -s https://watchlist.services.jan-brand.space/api/health
```

Erwartete Ausgabe: `{"status":"ok"}`

Im Browser: https://watchlist.services.jan-brand.space/ oeffnen, mit dem in
Schritt 6 angelegten Konto einloggen, dann suchen & hinzufuegen testen.

## 9) Firefox-Erweiterung konfigurieren

Erweiterung laden/installieren wie in der [README](./README.md#schritt-3-firefox-erweiterung-installieren)
beschrieben, dann:

1. In den Erweiterungs-Einstellungen **Backend-URL** eintragen:
   `https://watchlist.services.jan-brand.space`, speichern
2. Erweiterungs-Icon klicken -> im Popup mit Benutzername/Passwort einloggen

## Updates einspielen

```bash
cd watchlist
git pull
docker compose up -d --build
```

Die Apache-vHost-Config muss dabei nicht erneut angefasst werden, nur wenn
sich am Backend-Port etwas aendert.

## Troubleshooting

- **Login schlaegt mit "Benutzername oder Passwort falsch" fehl, obwohl
  alles stimmt**: meistens wurde Schritt 6 (Konto anlegen) noch nicht
  ausgefuehrt. Pruefen mit
  `docker compose exec watchlist python -m app.manage list-users`.
- **Alle Konten ploetzlich ausgeloggt**: Sessions sind in der Datenbank
  gespeichert und ueberleben einen Neustart/Update (`docker compose up -d
  --build`). Passiert es trotzdem, wurde entweder die 30-Tage-Session
  faellig oder die Datenbankdatei (`./data`-Volume) ist weg/neu - pruefen,
  ob das Volume noch existiert (`docker volume ls`).
- **`address already in use` beim Container-Start**: ein anderer Prozess
  belegt schon den Port. Pruefen mit `sudo ss -tlnp | grep <port>`. Der
  Watchlist-Container selbst braucht nur `127.0.0.1:8000` frei - falls das
  schon belegt ist, in `docker-compose.yml` einen anderen lokalen Port waehlen
  (z.B. `127.0.0.1:8010:8000`) und in Schritt 6 die `ProxyPass`-Ziele in
  `/etc/apache2/sites-available/watchlist.conf` entsprechend anpassen.
- **certbot bekommt kein Zertifikat**: meistens DNS noch nicht propagiert
  (`dig +short watchlist.services.jan-brand.space` muss die Server-IP
  zeigen), oder Port 80 ist von aussen nicht erreichbar (Cloud-Firewall des
  Hosters zusaetzlich zu `ufw` pruefen).
- **502 Bad Gateway von Apache**: der Container laeuft nicht oder antwortet
  nicht auf Port 8000 - pruefen mit `docker compose ps` und
  `curl -s http://127.0.0.1:8000/api/health`.
- **Apache-Fehler nach `a2ensite`**: `sudo apache2ctl configtest` zeigt die
  genaue Fehlermeldung; haeufigste Ursache ist ein vergessenes
  `a2enmod proxy proxy_http`.
- **Logs**:
  ```bash
  docker compose logs -f watchlist          # Backend
  sudo tail -f /var/log/apache2/watchlist-error.log   # Apache-vHost
  ```
- **Alles neu aufsetzen** (loescht KEINE Watchlist-Daten, die liegen im
  benannten Docker-Volume):
  ```bash
  docker compose down
  docker compose up -d --build
  ```
