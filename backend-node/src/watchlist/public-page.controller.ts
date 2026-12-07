import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';

// Eigene, schlichte serverseitig ausgelieferte Seite fuer den oeffentlichen
// Share-Link (kein Login, kein Teil des React-SPA) - analog zu
// backend/app/static/public.html in der alten App. Sie ruft clientseitig
// per fetch() die JSON-Daten von GET /api/public/:token ab.
@Controller('public')
export class PublicPageController {
  @Get(':token')
  page(@Res() res: Response) {
    res.type('html').send(PUBLIC_PAGE_HTML);
  }
}

const PUBLIC_PAGE_HTML = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Geteilte Watchlist</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Source Serif 4', Georgia, serif; background: #F4F2ED; color: #1A1812; }
  .wrap { max-width: 1100px; margin: 0 auto; padding: 32px; }
  h1 { font-size: 28px; margin: 0 0 24px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 18px; }
  .card { border: 1px solid #1A1812; border-radius: 4px; background: #FFFEFC; overflow: hidden; }
  .poster { width: 100%; aspect-ratio: 2/3; object-fit: cover; display: block; background: #E0DCD1; }
  .body { padding: 12px 14px; }
  .title { font-weight: 700; font-size: 16px; }
  .meta { font-family: 'IBM Plex Mono', monospace; font-size: 11px; color: #6B6758; margin-top: 4px; }
  .error, .empty { font-family: 'IBM Plex Mono', monospace; }
</style>
</head>
<body>
<div class="wrap">
  <h1 id="heading">Geteilte Watchlist</h1>
  <div id="content">Laedt...</div>
</div>
<script>
  const token = window.location.pathname.split('/').pop();
  fetch('/api/public/' + token)
    .then(async (r) => {
      if (!r.ok) throw new Error((await r.json()).message || 'Nicht gefunden.');
      return r.json();
    })
    .then((data) => {
      document.getElementById('heading').textContent = 'Watchlist von ' + data.username;
      const content = document.getElementById('content');
      if (data.items.length === 0) {
        content.innerHTML = '<p class="empty">Noch nichts auf dieser Liste.</p>';
        return;
      }
      content.innerHTML = '<div class="grid">' + data.items.map((item) => \`
        <div class="card">
          \${item.poster_url ? '<img class="poster" src="' + item.poster_url + '" alt="" />' : ''}
          <div class="body">
            <div class="title">\${item.title}\${item.year ? ' (' + item.year + ')' : ''}</div>
            <div class="meta">\${item.media_type === 'movie' ? 'Film' : 'Serie'} · \${item.status}</div>
          </div>
        </div>
      \`).join('') + '</div>';
    })
    .catch((e) => {
      document.getElementById('content').innerHTML = '<p class="error">' + e.message + '</p>';
    });
</script>
</body>
</html>`;
