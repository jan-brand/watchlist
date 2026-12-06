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
- `API_KEY` - langer Zufallswert fuer die Firefox-Erweiterung/API, generieren mit:
  ```bash
  openssl rand -hex 24
  ```
  (Ausgabe in die `.env` bei `API_KEY=` einfuegen)
- `AUTH_USERNAME` / `AUTH_PASSWORD` - Login fuer die Web-UI (frei waehlbar,
  sicheres Passwort verwenden - die Seite ist oeffentlich erreichbar)
- `AUTH_COOKIE_SECURE` auf `true` lassen (so bleibt es, weil hier hinter
  Apache/HTTPS deployt wird)
- `TMDB_REGION` kann auf `DE` stehen bleiben
- `REFRESH_INTERVAL_HOURS` kann auf `24` stehen bleiben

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

## 6) Apache-vHost + Zertifikat einrichten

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

## 7) Pruefen

```bash
curl -s https://watchlist.services.jan-brand.space/api/health
```

Erwartete Ausgabe: `{"status":"ok"}`

Im Browser: https://watchlist.services.jan-brand.space/ oeffnen, mit
`AUTH_USERNAME`/`AUTH_PASSWORD` aus deiner `.env` einloggen, dann suchen &
hinzufuegen testen.

## 8) Firefox-Erweiterung konfigurieren

Erweiterung laden/installieren wie in der [README](./README.md#schritt-3-firefox-erweiterung-installieren)
beschrieben, dann in den Erweiterungs-Einstellungen:

- **Backend-URL**: `https://watchlist.services.jan-brand.space`
- **API-Key**: der gleiche Wert wie `API_KEY` in deiner `.env`

## Updates einspielen

```bash
cd watchlist
git pull
docker compose up -d --build
```

Die Apache-vHost-Config muss dabei nicht erneut angefasst werden, nur wenn
sich am Backend-Port etwas aendert.

## Troubleshooting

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
