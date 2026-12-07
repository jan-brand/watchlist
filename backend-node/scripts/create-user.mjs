#!/usr/bin/env node
// Legt ein neues Konto an (Aequivalent zu "python -m app.manage create-user").
// Aufruf: node scripts/create-user.mjs <benutzername> <passwort>
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import process from 'node:process';

const [, , username, password] = process.argv;

if (!username || !password) {
  console.error('Verwendung: node scripts/create-user.mjs <benutzername> <passwort>');
  process.exit(1);
}

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite');
const db = new Database(dbPath);

const existing = db.prepare('SELECT id FROM user WHERE username = ?').get(username);
if (existing) {
  console.error(`Benutzer "${username}" existiert bereits.`);
  process.exit(1);
}

const passwordHash = bcrypt.hashSync(password, 12);
db.prepare(
  'INSERT INTO user (username, passwordHash, createdAt, totpEnabled) VALUES (?, ?, datetime(\'now\'), 0)',
).run(username, passwordHash);

console.log(`Benutzer "${username}" wurde angelegt.`);
db.close();
