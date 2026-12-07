import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'node:crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { User } from '../entities/user.entity.js';
import { AuthSession } from '../entities/auth-session.entity.js';

export const SESSION_COOKIE_NAME = 'watchlist_session';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days

const PENDING_2FA_TTL_MS = 5 * 60 * 1000;
const MAX_2FA_ATTEMPTS = 5;

interface Pending2fa {
  userId: number;
  expiry: number;
  attempts: number;
}

@Injectable()
export class AuthService {
  // Two-factor login's short-lived exchange token -> pending state.
  // Deliberately in-memory (not DB-backed like real sessions): its 5-minute
  // lifetime makes "lost on restart" a non-issue.
  private pending2fa = new Map<string, Pending2fa>();

  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(AuthSession) private sessions: Repository<AuthSession>,
  ) {}

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

  // Erkennt das Format "<salt-hex>$<derived-hex>" der alten Python-App
  // (PBKDF2-HMAC-SHA256, siehe backend/app/auth.py), im Unterschied zu
  // einem bcrypt-Hash (startet mit "$2a$"/"$2b$" und hat beim Splitten an
  // "$" mehr als zwei Teile, der erste davon leer).
  private isLegacyPbkdf2Hash(hash: string): boolean {
    const parts = hash.split('$');
    return parts.length === 2 && /^[0-9a-f]+$/i.test(parts[0]) && /^[0-9a-f]+$/i.test(parts[1]);
  }

  private verifyLegacyPbkdf2(password: string, hash: string): boolean {
    const [saltHex, derivedHex] = hash.split('$');
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(derivedHex, 'hex');
    const derived = crypto.pbkdf2Sync(password, salt, 200_000, expected.length, 'sha256');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  // Nimmt den ganzen User (nicht nur den Hash), damit ein noch aus der
  // Python-Migration stammender PBKDF2-Hash bei richtigem Passwort
  // transparent auf bcrypt umgestellt werden kann - bestehende Passwoerter
  // funktionieren so sofort weiter, ohne Reset.
  async verifyPassword(password: string, user: User): Promise<boolean> {
    if (this.isLegacyPbkdf2Hash(user.passwordHash)) {
      const ok = this.verifyLegacyPbkdf2(password, user.passwordHash);
      if (ok) {
        user.passwordHash = await this.hashPassword(password);
        await this.users.save(user);
      }
      return ok;
    }
    return bcrypt.compare(password, user.passwordHash);
  }

  private async pruneExpired(): Promise<void> {
    await this.sessions.delete({ expiry: LessThan(new Date()) });
  }

  async createSession(userId: number): Promise<string> {
    const token = crypto.randomBytes(32).toString('base64url');
    await this.pruneExpired();
    await this.sessions.save(
      this.sessions.create({ token, userId, expiry: new Date(Date.now() + SESSION_TTL_MS) }),
    );
    return token;
  }

  async destroySession(token: string | null | undefined): Promise<void> {
    if (!token) return;
    await this.sessions.delete({ token });
  }

  async resolveUser(token: string | null | undefined): Promise<User | null> {
    if (!token) return null;
    const row = await this.sessions.findOne({ where: { token } });
    if (!row) return null;
    if (row.expiry.getTime() < Date.now()) {
      await this.sessions.delete({ token });
      return null;
    }
    return this.users.findOne({ where: { id: row.userId } });
  }

  // ---------- Pending two-factor login exchange ----------

  createPending2fa(userId: number): string {
    const token = crypto.randomBytes(32).toString('base64url');
    this.pending2fa.set(token, { userId, expiry: Date.now() + PENDING_2FA_TTL_MS, attempts: 0 });
    return token;
  }

  peekPending2fa(token: string): number | null {
    const entry = this.pending2fa.get(token);
    if (!entry) return null;
    if (entry.expiry < Date.now()) {
      this.pending2fa.delete(token);
      return null;
    }
    return entry.userId;
  }

  registerFailed2faAttempt(token: string): boolean {
    const entry = this.pending2fa.get(token);
    if (!entry) return false;
    entry.attempts += 1;
    if (entry.attempts >= MAX_2FA_ATTEMPTS) {
      this.pending2fa.delete(token);
      return false;
    }
    return true;
  }

  consumePending2fa(token: string): void {
    this.pending2fa.delete(token);
  }

  // ---------- TOTP ----------

  generateTotpSecret(): string {
    return generateSecret();
  }

  // Accepts a code from the current 30s step or +/- 1 step either side, to
  // tolerate minor clock drift between the server and the phone (~90s
  // total window) - same tolerance as the previous Python implementation.
  verifyTotp(secret: string, code: string): boolean {
    const token = (code ?? '').trim();
    if (!/^\d{6}$/.test(token)) return false;
    try {
      return verifySync({ secret, token, epochTolerance: [30, 30] }).valid;
    } catch {
      return false;
    }
  }

  totpUri(secret: string, username: string): string {
    return generateURI({ issuer: 'Marquee Watchlist', label: username, secret });
  }
}
