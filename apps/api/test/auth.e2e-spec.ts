/**
 * End-to-end: admin login with a session in Redis behind an HttpOnly cookie.
 * Creates its own accounts, so the seeded admin is never touched.
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import { inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { loginFailureKey } from '../src/auth/auth.logic.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { users } from '../src/db/schema.js';
import { REDIS } from '../src/redis/redis.module.js';

const STAMP = Date.now();
const PASSWORD = 'correct horse battery';
const ADMIN = `e2e-admin-${STAMP}@example.com`;
const PASSENGER = `e2e-passenger-${STAMP}@example.com`;
const LOCKED = `e2e-locked-${STAMP}@example.com`;
const RACED = `e2e-raced-${STAMP}@example.com`;

/** The `sid=…` part of a Set-Cookie header, ready to send back as a Cookie header. */
function sessionCookie(res: request.Response): string {
  const header = ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('sid='));
  if (!header) throw new Error('no session cookie in the response');
  return header.split(';')[0];
}

describe('Admin login (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let redis: Redis;
  let baseUrl: string;

  const login = (email: string, password = PASSWORD) =>
    request(baseUrl).post('/api/auth/login').send({ email, password });
  const logout = (cookie: string) =>
    request(baseUrl).post('/api/auth/logout').set('Cookie', cookie).send({}).expect(204);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['health'] });
    await app.listen(0);
    baseUrl = await app.getUrl();
    db = app.get(DRIZZLE);
    redis = app.get(REDIS);

    const passwordHash = await bcrypt.hash(PASSWORD, 4); // low cost: tests only
    await db.insert(users).values([
      { email: ADMIN, passwordHash, role: 'admin' },
      { email: PASSENGER, passwordHash, role: 'passenger' },
      { email: LOCKED, passwordHash, role: 'admin' },
    ]);
  });

  afterAll(async () => {
    if (db) await db.delete(users).where(inArray(users.email, [ADMIN, PASSENGER, LOCKED]));
    if (redis) {
      const failKeys = await redis.keys(`login-fail:e2e-*-${STAMP}@example.com:*`);
      if (failKeys.length) await redis.del(...failKeys);
    }
    await app?.close();
  });

  it('logs in and sets an HttpOnly, SameSite=Strict cookie for /api', async () => {
    const res = await login(ADMIN).expect(204);
    const header = ([] as string[]).concat(res.headers['set-cookie']).join('\n');
    expect(header).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/api');
    await logout(sessionCookie(res));
  });

  it('tells who is logged in, with any capitalisation of the email', async () => {
    const res = await login(ADMIN.toUpperCase()).expect(204);
    const me = await request(baseUrl)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(res))
      .expect(200);
    expect(me.body).toEqual({ email: ADMIN, role: 'admin' });
    await logout(sessionCookie(res));

    const passenger = await login(PASSENGER).expect(204);
    const them = await request(baseUrl)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(passenger))
      .expect(200);
    expect(them.body.role).toBe('passenger');
    await logout(sessionCookie(passenger));
  });

  it.each([undefined, 'sid=not-a-real-session', 'theme=dark'])(
    'answers 401 without a valid session (cookie %j)',
    async (cookie) => {
      const req = request(baseUrl).get('/api/auth/me');
      if (cookie) req.set('Cookie', cookie);
      await req.expect(401);
    },
  );

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await login(ADMIN, 'wrong password').expect(401);
    const unknown = await login(`nobody-${STAMP}@example.com`).expect(401);
    expect(wrong.body.message).toBe('Wrong email or password');
    expect(unknown.body.message).toBe(wrong.body.message);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('refuses a login sent as a form (415) and bad fields (400)', async () => {
    await request(baseUrl)
      .post('/api/auth/login')
      .type('form')
      .send({ email: ADMIN, password: PASSWORD })
      .expect(415);
    await request(baseUrl).post('/api/auth/login').send({ email: ADMIN }).expect(400);
  });

  it('ends the session on logout, so the old cookie stops working', async () => {
    const cookie = sessionCookie(await login(ADMIN).expect(204));
    await request(baseUrl).get('/api/auth/me').set('Cookie', cookie).expect(200);

    const out = await request(baseUrl)
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .send({})
      .expect(204);
    expect(([] as string[]).concat(out.headers['set-cookie']).join('\n')).toMatch(/^sid=;/);

    await request(baseUrl).get('/api/auth/me').set('Cookie', cookie).expect(401);
  });

  it('blocks the account for this address after 5 wrong passwords, even the right one', async () => {
    for (let i = 0; i < 5; i++) await login(LOCKED, `guess ${i}`).expect(401);
    const res = await login(LOCKED).expect(429);
    expect(res.body.message).toMatch(/Try again in 15 minutes/);
    const [failKey] = await redis.keys(loginFailureKey(LOCKED, '*'));
    expect(await redis.ttl(failKey)).toBeGreaterThan(0);

    // Other accounts are not affected
    await logout(sessionCookie(await login(ADMIN).expect(204)));
  });

  it('counts guesses sent all at once: only 5 are checked, the rest get 429', async () => {
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) => login(RACED, `parallel guess ${i}`)),
    );
    const statuses = answers.map((r) => r.status).sort();
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429, 429, 429]);
  });
});
