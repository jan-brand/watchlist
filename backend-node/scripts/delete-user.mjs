#!/usr/bin/env node
// Loescht ein Konto samt seiner Watchlist-Eintraege (Aequivalent zu
// "python -m app.manage delete-user"). Fragt vorher interaktiv nach,
// deshalb kein Einsatz in nicht-interaktiven Skripten.
// Aufruf: node scripts/delete-user.mjs <benutzername>
import Database from 'better-sqlite3';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const [, , username] = process.argv;
if (!username) {
  console.error('Verwendung: node scripts/delete-user.mjs <benutzername>');
  process.exit(1);
}

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite');
const db = new Database(dbPath);

const user = db.prepare('SELECT id FROM user WHERE username = ?').get(username);
if (!user) {
  console.error(`Fehler: Benutzer '${username}' nicht gefunden.`);
  process.exit(1);
}

const itemCount = db.prepare('SELECT COUNT(*) AS n FROM watchlist_item WHERE userId = ?').get(user.id).n;

const rl = readline.createInterface({ input: stdin, output: stdout });
const answer = await rl.question(
  `Konto '${username}' und dessen ${itemCount} Watchlist-Eintraege WIRKLICH loeschen? (ja/nein): `,
);
rl.close();

if (answer.trim().toLowerCase() !== 'ja') {
  console.log('Abgebrochen.');
  process.exit(0);
}

const deleteAll = db.transaction(() => {
  db.prepare('DELETE FROM watchlist_item WHERE userId = ?').run(user.id);
  db.prepare('DELETE FROM user WHERE id = ?').run(user.id);
});
deleteAll();

console.log(`Benutzer '${username}' und ${itemCount} Watchlist-Eintraege geloescht.`);
db.close();
