#!/usr/bin/env node
// Listet alle Konten auf (Aequivalent zu "python -m app.manage list-users").
// Aufruf: node scripts/list-users.mjs
import Database from 'better-sqlite3';
import path from 'node:path';
import process from 'node:process';

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite');
const db = new Database(dbPath, { readonly: true });

const users = db.prepare('SELECT id, username, createdAt FROM user ORDER BY id').all();
if (users.length === 0) {
  console.log('Keine Benutzer vorhanden.');
} else {
  const countStmt = db.prepare('SELECT COUNT(*) AS n FROM watchlist_item WHERE userId = ?');
  for (const u of users) {
    const itemCount = countStmt.get(u.id).n;
    const since = (u.createdAt ?? '').slice(0, 10);
    console.log(`- ${u.username} (seit ${since}, ${itemCount} Watchlist-Eintraege)`);
  }
}
db.close();
