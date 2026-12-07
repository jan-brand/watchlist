import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, SESSION_COOKIE_NAME } from './auth.service.js';
import { User } from '../entities/user.entity.js';

export interface RequestWithUser extends Request {
  user: User;
}

function extractToken(req: Request): string | null {
  const authHeader = req.header('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  const cookies = (req as unknown as { cookies?: Record<string, string> }).cookies;
  return cookies?.[SESSION_COOKIE_NAME] ?? null;
}

// Resolves the logged-in account from either an Authorization: Bearer
// token (Firefox extension) or the session cookie (web UI), in that order,
// and attaches it to the request as `req.user`.
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = extractToken(req);
    const user = await this.auth.resolveUser(token);
    if (!user) {
      throw new UnauthorizedException('Nicht angemeldet. Bitte einloggen.');
    }
    (req as RequestWithUser).user = user;
    return true;
  }
}
