import { randomBytes } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { users } from '../db/schema.js';
import { REDIS } from '../redis/redis.module.js';
import {
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_S,
  addressBucket,
  loginFailureKey,
  SESSION_TTL_S,
  sessionKey,
  type LoginInput,
  type SessionUser,
} from './auth.logic.js';

/** Same cost as the seed script, so a dummy check takes as long as a real one. */
const BCRYPT_COST = 12;

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Checks the password and opens a session. Returns the token for the cookie. */
  async login({ email, password }: LoginInput, ip: string): Promise<string> {
    // Count the attempt before checking the password, in one atomic step. Reading the count first
    // would let many requests sent at once all pass before any of them is counted.
    const failKey = loginFailureKey(email, addressBucket(ip));
    const counted = await this.redis
      .multi()
      .incr(failKey)
      .expire(failKey, LOGIN_WINDOW_S, 'NX')
      .exec();
    const [countError, attempts] = counted?.[0] ?? [
      new Error('login limiter: no reply from Redis'),
    ];
    if (countError) throw countError; // never let the limiter fail open
    if (Number(attempts) > LOGIN_MAX_FAILURES) {
      throw new HttpException(
        'Too many failed logins. Try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const [user] = await this.db
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
        role: users.role,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    // An unknown email is checked against a dummy hash, so the answer takes as long as for a
    // real account and does not tell an attacker which emails exist
    const matches = await bcrypt.compare(password, user?.passwordHash ?? (await this.dummy()));
    if (!user || !matches) {
      throw new UnauthorizedException('Wrong email or password');
    }

    await this.redis.del(failKey);
    const token = randomBytes(32).toString('base64url');
    const session: SessionUser = { userId: user.id, email: user.email, role: user.role };
    await this.redis.set(sessionKey(token), JSON.stringify(session), 'EX', SESSION_TTL_S);
    return token;
  }

  /** Ends the session on the server, so the old cookie stops working at once. */
  async logout(token: string): Promise<void> {
    await this.redis.del(sessionKey(token));
  }

  async sessionFor(token: string | undefined): Promise<SessionUser | null> {
    if (!token) return null;
    const raw = await this.redis.get(sessionKey(token));
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= bcrypt.hash(randomBytes(16).toString('hex'), BCRYPT_COST);
    return this.dummyHash;
  }
}
