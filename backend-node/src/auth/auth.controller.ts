import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'node:crypto';
import { AuthService, SESSION_COOKIE_NAME } from './auth.service.js';
import { AuthGuard, type RequestWithUser } from './auth.guard.js';
import { User } from '../entities/user.entity.js';
import { KNOWN_PROVIDERS_DE } from '../watchlist/known-providers.js';

const COOKIE_SECURE = (process.env.AUTH_COOKIE_SECURE ?? 'true').toLowerCase() !== 'false';
const SESSION_TTL_SECONDS = 30 * 24 * 3600;

@Controller('api')
export class AuthController {
  constructor(
    private auth: AuthService,
    @InjectRepository(User) private users: Repository<User>,
  ) {}

  private issueSession(res: Response, user: User) {
    return this.auth.createSession(user.id).then((token) => {
      res.cookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        secure: COOKIE_SECURE,
        sameSite: 'lax',
        maxAge: SESSION_TTL_SECONDS * 1000,
        path: '/',
      });
      // The token is also returned in the body for the Firefox extension,
      // which stores it and sends it back as "Authorization: Bearer <token>".
      // The web UI ignores this field and relies on the cookie instead.
      return { ok: true, token, username: user.username };
    });
  }

  @Post('login')
  async login(@Body() body: { username: string; password: string }, @Res({ passthrough: true }) res: Response) {
    const user = await this.users.findOne({ where: { username: body.username } });
    if (!user || !(await this.auth.verifyPassword(body.password, user))) {
      throw new UnauthorizedException('Benutzername oder Passwort falsch.');
    }

    if (user.totpEnabled) {
      const pendingToken = this.auth.createPending2fa(user.id);
      return { ok: true, requires_totp: true, pending_token: pendingToken };
    }

    return this.issueSession(res, user);
  }

  @Post('login/totp')
  async loginTotp(
    @Body() body: { pending_token: string; code: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const userId = this.auth.peekPending2fa(body.pending_token);
    if (userId === null) {
      throw new UnauthorizedException('Anmeldevorgang abgelaufen. Bitte erneut einloggen.');
    }

    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || !user.totpEnabled || !user.totpSecret) {
      this.auth.consumePending2fa(body.pending_token);
      throw new UnauthorizedException('Ungueltiger Anmeldevorgang. Bitte erneut einloggen.');
    }

    if (!this.auth.verifyTotp(user.totpSecret, body.code)) {
      if (!this.auth.registerFailed2faAttempt(body.pending_token)) {
        throw new UnauthorizedException('Zu viele Fehlversuche. Bitte erneut einloggen.');
      }
      throw new UnauthorizedException('Code falsch oder abgelaufen.');
    }

    this.auth.consumePending2fa(body.pending_token);
    return this.issueSession(res, user);
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const authHeader = req.header('authorization') || '';
    let token: string | null = null;
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice('Bearer '.length).trim();
    }
    if (!token) {
      token = (req as unknown as { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE_NAME] ?? null;
    }
    await this.auth.destroySession(token);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me(@Req() req: RequestWithUser) {
    return { username: req.user.username };
  }

  // ---------- Account settings: two-factor login (TOTP) ----------

  @UseGuards(AuthGuard)
  @Get('account/2fa')
  get2faStatus(@Req() req: RequestWithUser) {
    return { enabled: req.user.totpEnabled };
  }

  @UseGuards(AuthGuard)
  @Post('account/2fa/setup')
  async setup2fa(@Req() req: RequestWithUser) {
    const secret = this.auth.generateTotpSecret();
    req.user.totpSecret = secret;
    req.user.totpEnabled = false;
    await this.users.save(req.user);
    return { secret, otpauth_uri: this.auth.totpUri(secret, req.user.username) };
  }

  @UseGuards(AuthGuard)
  @Post('account/2fa/confirm')
  async confirm2fa(@Req() req: RequestWithUser, @Body() body: { code: string }) {
    if (!req.user.totpSecret) {
      throw new BadRequestException('Kein 2FA-Setup begonnen. Bitte zuerst 2FA-Einrichtung starten.');
    }
    if (!this.auth.verifyTotp(req.user.totpSecret, body.code)) {
      throw new BadRequestException('Code falsch. Bitte erneut versuchen.');
    }
    req.user.totpEnabled = true;
    await this.users.save(req.user);
    return { ok: true, enabled: true };
  }

  @UseGuards(AuthGuard)
  @Post('account/2fa/disable')
  async disable2fa(@Req() req: RequestWithUser, @Body() body: { password: string }) {
    if (!(await this.auth.verifyPassword(body.password, req.user))) {
      throw new UnauthorizedException('Passwort falsch.');
    }
    req.user.totpEnabled = false;
    req.user.totpSecret = null;
    await this.users.save(req.user);
    return { ok: true, enabled: false };
  }

  // ---------- Account settings: subscribed streaming services ----------

  @UseGuards(AuthGuard)
  @Get('account/providers')
  getSubscribedProviders(@Req() req: RequestWithUser) {
    const subscribed = req.user.subscribedProvidersJson ? JSON.parse(req.user.subscribedProvidersJson) : [];
    return { subscribed };
  }

  @UseGuards(AuthGuard)
  @Put('account/providers')
  async setSubscribedProviders(@Req() req: RequestWithUser, @Body() body: { subscribed: string[] }) {
    req.user.subscribedProvidersJson = JSON.stringify([...new Set(body.subscribed)].sort());
    await this.users.save(req.user);
    return { ok: true };
  }

  // ---------- Account settings: notifications ----------

  @UseGuards(AuthGuard)
  @Get('account/notifications')
  getNotificationSettings(@Req() req: RequestWithUser) {
    return { email: req.user.notifyEmail, ntfy_topic: req.user.notifyNtfyTopic };
  }

  @UseGuards(AuthGuard)
  @Put('account/notifications')
  async setNotificationSettings(@Req() req: RequestWithUser, @Body() body: { email?: string; ntfy_topic?: string }) {
    req.user.notifyEmail = (body.email ?? '').trim() || null;
    req.user.notifyNtfyTopic = (body.ntfy_topic ?? '').trim() || null;
    await this.users.save(req.user);
    return { ok: true };
  }

  // ---------- Bekannte Streaming-Anbieter (statische Liste) ----------

  @Get('providers/known')
  listKnownProviders() {
    return KNOWN_PROVIDERS_DE;
  }

  // ---------- Oeffentlicher Share-Link ----------

  @UseGuards(AuthGuard)
  @Get('account/public-share')
  getPublicShare(@Req() req: RequestWithUser) {
    return { enabled: !!req.user.publicShareToken, token: req.user.publicShareToken };
  }

  @UseGuards(AuthGuard)
  @Put('account/public-share')
  async setPublicShare(@Req() req: RequestWithUser, @Body() body: { enabled: boolean; regenerate?: boolean }) {
    if (body.enabled) {
      if (!req.user.publicShareToken || body.regenerate) {
        let candidate: string;
        // Kollisionen sind praktisch ausgeschlossen (32 zufaellige Bytes),
        // die Schleife ist nur eine Absicherung.
        do {
          candidate = crypto.randomBytes(24).toString('base64url');
        } while (await this.users.findOne({ where: { publicShareToken: candidate } }));
        req.user.publicShareToken = candidate;
      }
    } else {
      req.user.publicShareToken = null;
    }
    await this.users.save(req.user);
    return { enabled: !!req.user.publicShareToken, token: req.user.publicShareToken };
  }
}
