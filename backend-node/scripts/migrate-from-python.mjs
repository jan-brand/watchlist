#!/usr/bin/env node
// Migriert Konten + Watchlist-Eintraege aus der alten Python/SQLModel-DB
// (backend/data/watchlist.db) in die neue TypeORM/better-sqlite3-DB
// (backend-node/data/watchlist.sqlite).
//
// Passwort-Hashes werden 1:1 uebernommen (PBKDF2-Format der alten App);
// auth.service.ts erkennt dieses Format beim Login automatisch und stellt
// es beim naechsten erfolgreichen Login transparent auf bcrypt um - alte
// Passwoerter funktionieren also sofort weiter, kein Reset noetig.
//
// Aufruf:
//   node scripts/migrate-from-python.mjs [altes-watchlist.db] [neues-watchlist.sqlite]
// Ohne Argumente wird angenommen, dass beide Dateien im selben, gemeinsam
// gemounteten Docker-Volume liegen (so wie es docker-compose.yml einrichtet):
//   altes DB:  /app/data/watchlist.db      (altes Volume, Dateiname der alten App)
//   neues DB:  /app/data/watchlist.sqlite  (DATABASE_PATH der neuen App)
import Database from 'better-sqlite3';
import path from 'node:path';
import process from 'node:process';

const [, , oldArg, newArg] = process.argv;
const oldPath = oldArg ?? path.join(process.cwd(), 'data', 'watchlist.db');
const newPath = newArg ?? (process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite'));

console.log(`Alte DB:  ${oldPath}`);
console.log(`Neue DB:  ${newPath}`);

let oldDb;
try {
  oldDb = new Database(oldPath, { readonly: true, fileMustExist: true });
} catch (err) {
  console.error(`Konnte die alte Datenbank nicht oeffnen (${oldPath}): ${err.message}`);
  console.error('Liegt sie an einem anderen Pfad? Dann als erstes Argument angeben.');
  process.exit(1);
}

const newDb = new Database(newPath);

function findTable(db, candidates) {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  const names = rows.map((r) => r.name.toLowerCase());
  for (const candidate of candidates) {
    if (names.includes(candidate.toLowerCase())) {
      return rows.find((r) => r.name.toLowerCase() === candidate.toLowerCase()).name;
    }
  }
  return null;
}

function columnsOf(db, table) {
  return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name));
}

// ---------- User ----------

const oldUserTable = findTable(oldDb, ['user']);
if (!oldUserTable) {
  console.error('Keine "user"-Tabelle in der alten DB gefunden - Abbruch.');
  process.exit(1);
}
const oldUserCols = columnsOf(oldDb, oldUserTable);
const oldUsers = oldDb.prepare(`SELECT * FROM "${oldUserTable}"`).all();

const insertUser = newDb.prepare(`
  INSERT INTO "user"
    (id, username, passwordHash, createdAt, subscribedProvidersJson, notifyEmail, notifyNtfyTopic, publicShareToken, totpSecret, totpEnabled)
  VALUES (@id, @username, @passwordHash, @createdAt, @subscribedProvidersJson, @notifyEmail, @notifyNtfyTopic, @publicShareToken, @totpSecret, @totpEnabled)
  ON CONFLICT(id) DO NOTHING
`);

let migratedUsers = 0;
const skippedUsernames = [];
for (const row of oldUsers) {
  const existing = newDb.prepare('SELECT id FROM "user" WHERE id = ? OR username = ?').get(row.id, row.username);
  if (existing) {
    skippedUsernames.push(row.username);
    continue;
  }
  insertUser.run({
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    createdAt: row.created_at ?? new Date().toISOString(),
    subscribedProvidersJson: oldUserCols.has('subscribed_providers_json') ? row.subscribed_providers_json : null,
    notifyEmail: oldUserCols.has('notify_email') ? row.notify_email : null,
    notifyNtfyTopic: oldUserCols.has('notify_ntfy_topic') ? row.notify_ntfy_topic : null,
    publicShareToken: oldUserCols.has('public_share_token') ? row.public_share_token : null,
    totpSecret: oldUserCols.has('totp_secret') ? row.totp_secret : null,
    totpEnabled: oldUserCols.has('totp_enabled') ? (row.totp_enabled ? 1 : 0) : 0,
  });
  migratedUsers += 1;
}
console.log(`Konten migriert: ${migratedUsers}${skippedUsernames.length ? ` (uebersprungen, da schon vorhanden: ${skippedUsernames.join(', ')})` : ''}`);

// ---------- WatchlistItem ----------

const oldItemTable = findTable(oldDb, ['watchlistitem', 'watchlist_item']);
if (!oldItemTable) {
  console.error('Keine Watchlist-Tabelle in der alten DB gefunden - Konten wurden migriert, Eintraege nicht.');
  process.exit(1);
}
const oldItemCols = columnsOf(oldDb, oldItemTable);
const oldItems = oldDb.prepare(`SELECT * FROM "${oldItemTable}"`).all();

const insertItem = newDb.prepare(`
  INSERT INTO "watchlist_item"
    (id, userId, tmdbId, mediaType, title, originalTitle, year, overview, posterUrl,
     providersJson, providersCheckedAt, status, rating, notes, genresJson, releaseDate,
     releaseNotified, runtimeMinutes, watchedSeason, watchedEpisode, isShared, addedAt)
  VALUES (@id, @userId, @tmdbId, @mediaType, @title, @originalTitle, @year, @overview, @posterUrl,
          @providersJson, @providersCheckedAt, @status, @rating, @notes, @genresJson, @releaseDate,
          @releaseNotified, @runtimeMinutes, @watchedSeason, @watchedEpisode, @isShared, @addedAt)
  ON CONFLICT(id) DO NOTHING
`);

let migratedItems = 0;
let skippedItems = 0;
for (const row of oldItems) {
  const existing = newDb.prepare('SELECT id FROM "watchlist_item" WHERE id = ?').get(row.id);
  if (existing) {
    skippedItems += 1;
    continue;
  }
  insertItem.run({
    id: row.id,
    userId: row.user_id ?? null,
    tmdbId: row.tmdb_id,
    mediaType: row.media_type,
    title: row.title,
    originalTitle: row.original_title ?? null,
    year: row.year ?? null,
    overview: row.overview ?? null,
    posterUrl: row.poster_url ?? null,
    providersJson: row.providers_json ?? null,
    providersCheckedAt: row.providers_checked_at ?? null,
    status: row.status ?? 'geplant',
    rating: row.rating ?? null,
    notes: row.notes ?? null,
    genresJson: row.genres_json ?? null,
    releaseDate: row.release_date ?? null,
    releaseNotified: row.release_notified ? 1 : 0,
    runtimeMinutes: row.runtime_minutes ?? null,
    watchedSeason: row.watched_season ?? null,
    watchedEpisode: row.watched_episode ?? null,
    isShared: row.is_shared ? 1 : 0,
    addedAt: row.added_at ?? new Date().toISOString(),
  });
  migratedItems += 1;
}
console.log(`Watchlist-Eintraege migriert: ${migratedItems}${skippedItems ? ` (${skippedItems} schon vorhanden, uebersprungen)` : ''}`);

const oldSuggestionTable = findTable(oldDb, ['suggestion']);
if (oldSuggestionTable) {
  const oldSuggestions = oldDb.prepare(`SELECT * FROM "${oldSuggestionTable}"`).all();
  const insertSuggestion = newDb.prepare(`
    INSERT INTO "suggestion"
      (id, tmdbId, mediaType, title, year, posterUrl, fromUserId, toUserId, status, createdAt)
    VALUES (@id, @tmdbId, @mediaType, @title, @year, @posterUrl, @fromUserId, @toUserId, @status, @createdAt)
    ON CONFLICT(id) DO NOTHING
  `);
  let migratedSuggestions = 0;
  let skippedSuggestions = 0;
  for (const row of oldSuggestions) {
    const existing = newDb.prepare('SELECT id FROM "suggestion" WHERE id = ?').get(row.id);
    if (existing) {
      skippedSuggestions += 1;
      continue;
    }
    insertSuggestion.run({
      id: row.id,
      tmdbId: row.tmdb_id,
      mediaType: row.media_type,
      title: row.title,
      year: row.year ?? null,
      posterUrl: row.poster_url ?? null,
      fromUserId: row.from_user_id,
      toUserId: row.to_user_id,
      status: row.status ?? 'pending',
      createdAt: row.created_at ?? new Date().toISOString(),
    });
    migratedSuggestions += 1;
  }
  console.log(`Vorschlaege migriert: ${migratedSuggestions}${skippedSuggestions ? ` (${skippedSuggestions} schon vorhanden, uebersprungen)` : ''}`);
}

console.log('Fertig. Bitte pruefen, ob Login und Watchlist jetzt wie erwartet aussehen.');

oldDb.close();
newDb.close();
