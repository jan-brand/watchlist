#!/usr/bin/env node
// Setzt das Passwort eines bestehenden Kontos zurueck (Aequivalent zu
// "python -m app.manage set-password").
// Aufruf: node scripts/set-password.mjs <benutzername> <neues-passwort>
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import process from 'node:process';

const [, , username, password] = process.argv;

if (!username || !password) {
  console.error('Verwendung: node scripts/set-password.mjs <benutzername> <neues-passwort>');
  process.exit(1);
}

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite');
const db = new Database(dbPath);

const user = db.prepare('SELECT id FROM user WHERE username = ?').get(username);
if (!user) {
  console.error(`Benutzer "${username}" existiert nicht.`);
  process.exit(1);
}

const passwordHash = bcrypt.hashSync(password, 12);
db.prepare('UPDATE user SET passwordHash = ? WHERE id = ?').run(passwordHash, user.id);

// Alle bestehenden Sessions dieses Kontos beenden, damit ein altes,
// evtl. kompromittiertes Login-Token nicht weiter gueltig bleibt.
const sessionsTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='auth_session'").get();
if (sessionsTable) {
  const { changes } = db.prepare('DELETE FROM auth_session WHERE userId = ?').run(user.id);
  console.log(`${changes} bestehende Sitzung(en) von "${username}" wurden beendet.`);
}

console.log(`Passwort von "${username}" wurde zurueckgesetzt.`);
db.close();
