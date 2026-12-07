import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

// Periodische, optional verschluesselte Backups der SQLite-Datenbank nach
// BACKUP_DIR (typischerweise eine andere Platte, ein Netzlaufwerk oder ein
// Cloud-Sync-Ordner, der in den Container gemountet wird - so uebersteht ein
// Backup selbst den Verlust des Containers oder sogar des Hosts).
//
// Nutzt better-sqlite3's eigene .backup()-API statt die Datei direkt zu
// kopieren, damit ein waehrend des laufenden Betriebs gezogenes Backup ein
// konsistenter Schnappschuss bleibt statt eine halb geschriebene Datei zu
// riskieren.
//
// Verschluesselung ist optional, aber dringend empfohlen, da ein Backup die
// Zugriffskontrollen des Servers verlaesst, sobald es z.B. auf einen
// USB-Stick oder in einen Cloud-Sync-Ordner kopiert wird. Node's eingebautes
// crypto-Modul (AES-256-GCM) statt der Python-Version's eigener
// ChaCha20+HMAC-Implementierung - funktional aequivalent (authentifizierte
// Verschluesselung, kein Zusatz-Package), aber nicht binaerkompatibel: ein
// mit der alten Python-App erstelltes .db.enc laesst sich damit nicht
// entschluesseln (und umgekehrt). Der Schluessel wird ueber PBKDF2-HMAC-SHA256
// aus BACKUP_ENCRYPTION_KEY abgeleitet; das Salt wird einmalig erzeugt und
// neben den Backups abgelegt - es ist nicht geheim (nur die Passphrase ist
// es), muss aber beim Entschluesseln verfuegbar sein.
@Injectable()
export class BackupService implements OnModuleInit {
  private readonly logger = new Logger(BackupService.name);

  private backupDir = (process.env.BACKUP_DIR ?? '').trim();
  private encryptionKey = (process.env.BACKUP_ENCRYPTION_KEY ?? '').trim();
  private keepCount = Number(process.env.BACKUP_KEEP_COUNT ?? '14');

  private static readonly SALT_FILE = 'salt.bin';
  private static readonly PBKDF2_ITERATIONS = 200_000;

  constructor(private scheduler: SchedulerRegistry) {}

  onModuleInit(): void {
    const hours = Number(process.env.BACKUP_INTERVAL_HOURS ?? '24');
    if (!this.backupDir || !(hours > 0)) {
      this.logger.log('Automatisches Backup deaktiviert (BACKUP_DIR nicht gesetzt oder BACKUP_INTERVAL_HOURS=0).');
      return;
    }

    const initial = setTimeout(() => {
      void this.createBackup();
      const interval = setInterval(() => void this.createBackup(), hours * 3600_000);
      this.scheduler.addInterval('watchlist-backup', interval);
    }, 60_000);
    this.scheduler.addTimeout('watchlist-backup-initial', initial);
    this.logger.log(
      `Automatisches Backup aktiv (alle ${hours}h nach ${this.backupDir}, verschluesselt: ${Boolean(this.encryptionKey)}).`,
    );
  }

  private async getOrCreateSalt(): Promise<Buffer> {
    const saltPath = path.join(this.backupDir, BackupService.SALT_FILE);
    try {
      return await fs.readFile(saltPath);
    } catch {
      const salt = randomBytes(16);
      await fs.writeFile(saltPath, salt);
      return salt;
    }
  }

  private deriveKey(passphrase: string, salt: Buffer): Buffer {
    return pbkdf2Sync(passphrase, salt, BackupService.PBKDF2_ITERATIONS, 32, 'sha256');
  }

  // Format: 16 Byte IV | 16 Byte GCM-Auth-Tag | Ciphertext.
  private encrypt(key: Buffer, data: Buffer): Buffer {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  private decrypt(key: Buffer, data: Buffer): Buffer {
    const iv = data.subarray(0, 16);
    const authTag = data.subarray(16, 32);
    const ciphertext = data.subarray(32);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  private async snapshotSqlite(destPath: string): Promise<void> {
    const src = new Database(process.env.DATABASE_PATH ?? './data/watchlist.sqlite', { readonly: true });
    try {
      await src.backup(destPath);
    } finally {
      src.close();
    }
  }

  async createBackup(): Promise<string | null> {
    if (!this.backupDir) return null;

    await fs.mkdir(this.backupDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
    const tmpSnapshot = path.join(this.backupDir, `.tmp-snapshot-${timestamp}.db`);

    let outPath: string;
    try {
      await this.snapshotSqlite(tmpSnapshot);
      const snapshot = await fs.readFile(tmpSnapshot);
      let data: Uint8Array = snapshot;

      if (this.encryptionKey) {
        const salt = await this.getOrCreateSalt();
        const key = this.deriveKey(this.encryptionKey, salt);
        data = this.encrypt(key, snapshot);
        outPath = path.join(this.backupDir, `watchlist-${timestamp}.db.enc`);
      } else {
        this.logger.warn(
          'BACKUP_ENCRYPTION_KEY ist nicht gesetzt - Backup wird unverschluesselt abgelegt. Fuer Backups ' +
            'ausserhalb des Servers wird eine Verschluesselung dringend empfohlen.',
        );
        outPath = path.join(this.backupDir, `watchlist-${timestamp}.db`);
      }

      await fs.writeFile(outPath, data);
    } finally {
      await fs.rm(tmpSnapshot, { force: true });
    }

    await this.pruneOldBackups();
    this.logger.log(`Backup geschrieben: ${outPath}`);
    return outPath;
  }

  private async pruneOldBackups(): Promise<void> {
    if (!this.backupDir || this.keepCount <= 0) return;
    const entries = await fs.readdir(this.backupDir);
    const files = entries.filter((f) => f.startsWith('watchlist-') && (f.endsWith('.db') || f.endsWith('.db.enc')));
    const withStats = await Promise.all(
      files.map(async (f) => ({ name: f, mtime: (await fs.stat(path.join(this.backupDir, f))).mtimeMs })),
    );
    withStats.sort((a, b) => b.mtime - a.mtime);
    for (const { name } of withStats.slice(this.keepCount)) {
      await fs.rm(path.join(this.backupDir, name), { force: true });
    }
  }

  // Eigenstaendiger Entschluesseln-Helfer, fuer eine spaetere CLI o.ae. Liest
  // salt.bin aus demselben Ordner wie die Eingabedatei (dort hat createBackup()
  // es abgelegt), leitet den Schluessel aus der gegebenen Passphrase neu ab,
  // und schreibt die unverschluesselte .db nach outputPath.
  async decryptBackupFile(inputPath: string, outputPath: string, passphrase: string): Promise<void> {
    const dir = path.dirname(path.resolve(inputPath));
    const saltPath = path.join(dir, BackupService.SALT_FILE);
    const salt = await fs.readFile(saltPath).catch(() => {
      throw new Error(`Keine ${BackupService.SALT_FILE} in ${dir} gefunden - sie muss im selben Ordner wie die Backup-Datei liegen.`);
    });
    const key = this.deriveKey(passphrase, salt);
    const encrypted = await fs.readFile(inputPath);
    const decrypted = this.decrypt(key, encrypted);
    await fs.writeFile(outputPath, decrypted);
  }
}
