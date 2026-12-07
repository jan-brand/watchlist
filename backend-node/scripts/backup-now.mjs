#!/usr/bin/env node
// Erstellt sofort ein Backup (Aequivalent zu
// "python -m app.manage backup-now"). Nuetzlich vor einem Update/Restart,
// oder um die Backup-Konfiguration (BACKUP_DIR/BACKUP_ENCRYPTION_KEY) zu
// testen, ohne auf das naechste automatische Intervall zu warten.
//
// Aufruf: node scripts/backup-now.mjs
// Erwartet dieselben BACKUP_*-Umgebungsvariablen wie der Server selbst
// (siehe .env/.env.example) - beim Aufruf per "docker compose exec" sind
// die automatisch gesetzt.
import Database from 'better-sqlite3';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const BACKUP_DIR = (process.env.BACKUP_DIR ?? '').trim();
const BACKUP_ENCRYPTION_KEY = (process.env.BACKUP_ENCRYPTION_KEY ?? '').trim();
const DATABASE_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'watchlist.sqlite');
const PBKDF2_ITERATIONS = 200_000;
const SALT_FILE = 'salt.bin';

if (!BACKUP_DIR) {
  console.error('BACKUP_DIR ist nicht gesetzt - Backups sind deaktiviert. Siehe .env.example.');
  process.exit(1);
}

async function getOrCreateSalt(dir) {
  const saltPath = path.join(dir, SALT_FILE);
  try {
    return await fs.readFile(saltPath);
  } catch {
    const salt = randomBytes(16);
    await fs.writeFile(saltPath, salt);
    return salt;
  }
}

function deriveKey(passphrase, salt) {
  return pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, 32, 'sha256');
}

function encrypt(key, data) {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

await fs.mkdir(BACKUP_DIR, { recursive: true });
const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const tmpSnapshot = path.join(BACKUP_DIR, `.tmp-snapshot-${timestamp}.db`);

const src = new Database(DATABASE_PATH, { readonly: true });
try {
  await src.backup(tmpSnapshot);
} finally {
  src.close();
}

let data = await fs.readFile(tmpSnapshot);
let outPath;
if (BACKUP_ENCRYPTION_KEY) {
  const salt = await getOrCreateSalt(BACKUP_DIR);
  const key = deriveKey(BACKUP_ENCRYPTION_KEY, salt);
  data = encrypt(key, data);
  outPath = path.join(BACKUP_DIR, `watchlist-${timestamp}.db.enc`);
} else {
  console.warn('BACKUP_ENCRYPTION_KEY ist nicht gesetzt - Backup wird unverschluesselt abgelegt.');
  outPath = path.join(BACKUP_DIR, `watchlist-${timestamp}.db`);
}
await fs.writeFile(outPath, data);
await fs.rm(tmpSnapshot, { force: true });

console.log(`Backup geschrieben: ${outPath}`);
