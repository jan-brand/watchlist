#!/usr/bin/env node
// Entschluesselt eine mit BACKUP_ENCRYPTION_KEY verschluesselte Backup-Datei
// (Aequivalent zu "python -m app.manage decrypt-backup").
//
// Aufruf: node scripts/decrypt-backup.mjs <input.db.enc> <output.db> <passphrase>
// Erwartet eine "salt.bin" im selben Ordner wie die Eingabedatei (dort hat
// backup-now.mjs/die automatische Sicherung sie abgelegt).
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const [, , inputPath, outputPath, passphrase] = process.argv;

if (!inputPath || !outputPath || !passphrase) {
  console.error('Verwendung: node scripts/decrypt-backup.mjs <input.db.enc> <output.db> <passphrase>');
  process.exit(1);
}

const dir = path.dirname(path.resolve(inputPath));
const saltPath = path.join(dir, 'salt.bin');
let salt;
try {
  salt = await fs.readFile(saltPath);
} catch {
  console.error(`Keine salt.bin in ${dir} gefunden - sie muss im selben Ordner wie die Backup-Datei liegen.`);
  process.exit(1);
}

const key = pbkdf2Sync(passphrase, salt, 200_000, 32, 'sha256');
const encrypted = await fs.readFile(inputPath);
const iv = encrypted.subarray(0, 16);
const authTag = encrypted.subarray(16, 32);
const ciphertext = encrypted.subarray(32);

try {
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  await fs.writeFile(outputPath, decrypted);
  console.log(`Entschluesselt nach: ${outputPath}`);
} catch (e) {
  console.error(`Entschluesseln fehlgeschlagen - falsche Passphrase oder beschaedigte Datei: ${e.message}`);
  process.exit(1);
}
