# Deployment: watchlist.services.jan-brand.space (Ubuntu-Server)

Komplette, kopierbare Befehlskette fuer einen frischen Ubuntu-Server (22.04/24.04).
Fuehre alles als dein normaler sudo-faehiger Nutzer aus, nicht als root.

## 0) Voraussetzung: DNS

Lege **vor** dem ersten Start einen DNS-A-Record an:

```
watchlist.services.jan-brand.space  ->  <oeffentliche IPv4 deines Servers>
```

Hat der Server auch eine IPv6-Adresse, zusaetzlich einen AAAA-Record anlegen.
Pruefen, ob die DNS-Aenderung schon angekommen ist:

```bash
dig +short watchlist.services.jan-brand.space
```

Caddy (Schritt 5) kann das Let's-Encrypt-Zertifikat erst holen, wenn das hier
die richtige IP zurueckgibt.

## 1) Docker + Docker Compose installieren

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker   # aktiviert die neue Gruppenmitgliedschaft fuer diese Shell
docker --version
docker compose version
```

## 2) Firewall einrichten

```bash
sudo apt-get update && sudo apt-get install -y ufw
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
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
- `API_KEY` - langer Zufallswert, generieren mit:
  ```bash
  openssl rand -hex 24
  ```
  (Ausgabe in die `.env` bei `API_KEY=` einfuegen)
- `TMDB_REGION` kann auf `DE` stehen bleiben
- `REFRESH_INTERVAL_HOURS` kann auf `24` stehen bleiben

Die Domain selbst steht schon fest im mitgelieferten `Caddyfile`
(`watchlist.services.jan-brand.space`) - da musst du nichts aendern, ausser
du willst eine andere Domain nutzen.

## 5) Starten

```bash
docker compose up -d --build
docker compose logs -f
```

Beim ersten Start braucht Caddy ein paar Sekunden, um das Zertifikat zu
holen - das siehst du in den Logs (`caddy` Container). Mit `Strg+C` die
Log-Ansicht verlassen (die Container laufen trotzdem weiter im Hintergrund).

## 6) Pruefen

```bash
curl -s https://watchlist.services.jan-brand.space/api/health
```

Erwartete Ausgabe: `{"status":"ok"}`

Im Browser: https://watchlist.services.jan-brand.space/ oeffnen, oben den
`X-API-Key` (den Wert aus deiner `.env`) eingeben, dann suchen & hinzufuegen
testen.

## 7) Firefox-Erweiterung konfigurieren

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

## Troubleshooting

- **Caddy bekommt kein Zertifikat** (Logs zeigen `certificate obtain` Fehler):
  meistens DNS noch nicht propagiert, oder Port 80/443 wird von einer Firewall
  vor dem Server blockiert (z.B. Cloud-Firewall deines Hosters zusaetzlich zu
  `ufw` pruefen). `dig +short watchlist.services.jan-brand.space` muss die
  Server-IP zeigen, bevor Caddy startet.
- **`docker compose` nicht gefunden**: Shell neu starten bzw. `newgrp docker`
  erneut ausfuehren, oder neu einloggen, damit die Docker-Gruppenmitgliedschaft
  greift.
- **Logs einzelner Dienste ansehen**:
  ```bash
  docker compose logs -f watchlist   # Backend
  docker compose logs -f caddy       # Reverse-Proxy / TLS
  ```
- **Alles neu aufsetzen** (loescht KEINE Watchlist-Daten, die liegen im
  benannten Docker-Volume):
  ```bash
  docker compose down
  docker compose up -d --build
  ```
