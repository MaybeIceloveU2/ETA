import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';
import { readCookie, SESSION_COOKIE, type SessionUser } from './auth.logic.js';
import { AuthService } from './auth.service.js';

export interface AuthedRequest extends Request {
  user?: SessionUser;
}

/** Lets the request through only with a live session; puts the user on `req.user`. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = await this.auth.sessionFor(readCookie(req.headers.cookie, SESSION_COOKIE));
    if (!user) throw new UnauthorizedException('Log in first');
    req.user = user;
    return true;
  }
}

/** Use after SessionGuard: lets only admins through (NFR2.1). */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<AuthedRequest>().user;
    if (user?.role !== 'admin') throw new ForbiddenException('Admins only');
    return true;
  }
}

/**
 * Changes must be sent as JSON. A form on another site can post urlencoded data with no
 * preflight, but not JSON, so this closes cross-site request forgery together with SameSite.
 */
@Injectable()
export class JsonBodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!context.switchToHttp().getRequest<Request>().is('application/json')) {
      throw new UnsupportedMediaTypeException('Send JSON (Content-Type: application/json)');
    }
    return true;
  }
}
