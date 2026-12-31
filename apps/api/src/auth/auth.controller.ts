import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { JsonBodyGuard, SessionGuard, type AuthedRequest } from './auth.guards.js';
import { readCookie, SESSION_COOKIE, SESSION_TTL_S, validateLogin } from './auth.logic.js';
import { AuthService } from './auth.service.js';

@Controller('auth')
export class AuthController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    // HttpOnly: page scripts cannot read it. SameSite=Strict: other sites cannot send it.
    this.cookie = {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.get<string>('NODE_ENV') === 'production',
      path: '/api',
    };
  }

  /** POST /api/auth/login { email, password } — 204 and a session cookie */
  @Post('login')
  @HttpCode(204)
  @UseGuards(JsonBodyGuard)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = validateLogin(body);
    if (!input.ok) throw new BadRequestException(input.errors);
    const token = await this.auth.login(input.value, req.ip ?? 'unknown');
    res.cookie(SESSION_COOKIE, token, { ...this.cookie, maxAge: SESSION_TTL_S * 1000 });
  }

  /** POST /api/auth/logout — ends the session; 204 even when there was none */
  @Post('logout')
  @HttpCode(204)
  @UseGuards(JsonBodyGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    try {
      if (token) await this.auth.logout(token);
    } finally {
      // Clear the cookie even when Redis fails; the error still answers 500, so the page says so
      res.clearCookie(SESSION_COOKIE, this.cookie);
    }
  }

  /** GET /api/auth/me — who is logged in */
  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() req: AuthedRequest) {
    const { email, role } = req.user!;
    return { email, role };
  }
}
