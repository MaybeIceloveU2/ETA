/**
 * End-to-end: anonymous passenger feedback (FR1). Uses the sample route `sample-96` and the first
 * stop in the database; removes its own feedback rows and rate-limit counters after.
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, like } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { feedback, stops } from '../src/db/schema.js';
import { FEEDBACK_PER_HOUR, feedbackHourKey } from '../src/feedback/feedback.logic.js';
import { REDIS } from '../src/redis/redis.module.js';

const MARK = `E2E-FB-${Date.now()}`;
const ROUTE_ID = 'sample-96';
// Supertest connects over loopback; Node reports it as IPv4 or IPv6 depending on the system
const LOOPBACK_KEYS = [
  'feedback-addr:127.0.0.1',
  'feedback-addr:0:0:0:0::/64',
  'feedback-addr:0:0:0::/48',
];
// Documentation addresses (RFC 5737), sent in X-Forwarded-For as if Caddy had added them
const PROXIED = ['203.0.113.7', '203.0.113.8'];
const PROXIED_KEYS = PROXIED.map((ip) => `feedback-addr:${ip}`);

describe('Passenger feedback (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let redis: Redis;
  let baseUrl: string;
  let stopId: string;

  const send = (body: object) => request(baseUrl).post('/api/feedback').send(body);
  const comment = (text: string) => `${MARK} ${text}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
    db = app.get(DRIZZLE);
    redis = app.get(REDIS);
    const [stop] = await db.select({ id: stops.id }).from(stops).limit(1);
    stopId = stop.id;
  });

  beforeEach(async () => {
    // each test starts with a fresh per-address allowance
    await redis.del(...LOOPBACK_KEYS, ...PROXIED_KEYS);
  });

  afterAll(async () => {
    if (db) await db.delete(feedback).where(like(feedback.comment, `${MARK}%`));
    if (redis) await redis.del(...LOOPBACK_KEYS, ...PROXIED_KEYS);
    await app?.close();
  });

  it('stores anonymous feedback with a line and stop, trimmed, status open', async () => {
    const res = await send({
      category: 'service',
      comment: `  ${comment('96 was ten minutes late')}  `,
      routeId: ROUTE_ID,
      stopId,
    }).expect(201);
    expect(Object.keys(res.body)).toEqual(['id']);

    const [row] = await db.select().from(feedback).where(eq(feedback.id, res.body.id));
    expect(row).toMatchObject({
      category: 'service',
      comment: comment('96 was ten minutes late'),
      routeId: ROUTE_ID,
      stopId,
      status: 'open',
      userId: null,
    });
  });

  it('stores feedback without a line or stop', async () => {
    const res = await send({ category: 'bug', comment: comment('map stays grey') }).expect(201);
    const [row] = await db.select().from(feedback).where(eq(feedback.id, res.body.id));
    expect(row).toMatchObject({ routeId: null, stopId: null });
  });

  it.each([
    [{ comment: 'no category' }, 'category is required'],
    [
      { category: 'rant', comment: 'x late' },
      'category must be one of bug, suggestion, service, other',
    ],
    [{ category: 'bug', comment: 'ok' }, 'comment must be text of 3-1000 characters'],
    [{ category: 'bug', comment: 'late', status: 'resolved' }, 'status is not a feedback field'],
    [{ category: 'bug', comment: 'late', routeId: 'no-such-line' }, 'routeId is not a known line'],
    [{ category: 'bug', comment: 'late', stopId: 'no-such-stop' }, 'stopId is not a known stop'],
  ])('refuses %j with 400', async (body, message) => {
    const res = await send(body).expect(400);
    expect(res.body.message).toEqual([message]);
  });

  it('refuses a form post (415), so another site cannot submit for a visitor', async () => {
    await request(baseUrl)
      .post('/api/feedback')
      .type('form')
      .send({ category: 'bug', comment: comment('form') })
      .expect(415);
  });

  it('refuses a cross-site JSON post: the preflight gets no CORS approval', async () => {
    const preflight = await request(baseUrl)
      .options('/api/feedback')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not count a refused message against the hourly total', async () => {
    const hourKey = feedbackHourKey(Date.now());
    const before = Number((await redis.get(hourKey)) ?? 0);
    await send({ category: 'bug', comment: comment('bad line'), routeId: 'no-such-line' }).expect(
      400,
    );
    expect(Number((await redis.get(hourKey)) ?? 0)).toBe(before);
  });

  it('allows 5 messages per address in 10 minutes, then 429', async () => {
    for (let i = 0; i < 5; i++) {
      await send({ category: 'other', comment: comment(`burst ${i}`) }).expect(201);
    }
    const res = await send({ category: 'other', comment: comment('burst 5') }).expect(429);
    expect(res.body.message).toMatch(/Try again in 10 minutes/);
  });

  it('ignores X-Forwarded-For without TRUST_PROXY, so a faked address gets no new allowance', async () => {
    for (let i = 0; i < 5; i++) {
      await send({ category: 'other', comment: comment(`faked ${i}`) })
        .set('X-Forwarded-For', `198.51.100.${i}`)
        .expect(201);
    }
    await send({ category: 'other', comment: comment('faked 5') })
      .set('X-Forwarded-For', '198.51.100.99')
      .expect(429);
  });

  describe('behind one proxy (TRUST_PROXY=1)', () => {
    let proxied: INestApplication;
    let proxiedUrl: string;
    const from = (ip: string, text: string) =>
      request(proxiedUrl)
        .post('/api/feedback')
        .set('X-Forwarded-For', ip)
        .send({ category: 'other', comment: comment(text) });

    beforeAll(async () => {
      process.env.TRUST_PROXY = '1';
      try {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        proxied = moduleRef.createNestApplication();
        setupApp(proxied);
      } finally {
        delete process.env.TRUST_PROXY;
      }
      await proxied.listen(0);
      proxiedUrl = await proxied.getUrl();
    });

    afterAll(async () => {
      await proxied?.close();
    });

    it('gives each visitor address its own limit', async () => {
      const [first, second] = PROXIED;
      for (let i = 0; i < 5; i++) await from(first, `first ${i}`).expect(201);
      await from(first, 'first 5').expect(429);
      await from(second, 'second 0').expect(201);
      expect(await redis.get(PROXIED_KEYS[0])).toBe('6'); // counted under the forwarded address
    });
  });

  it('stops everyone once the hourly total is reached', async () => {
    const hourKey = feedbackHourKey(Date.now());
    const before = await redis.get(hourKey);
    await redis.set(hourKey, String(FEEDBACK_PER_HOUR), 'EX', 3600);
    try {
      const res = await send({ category: 'other', comment: comment('over the cap') }).expect(429);
      expect(res.body.message).toMatch(/a lot of feedback right now/);
    } finally {
      if (before === null) await redis.del(hourKey);
      else await redis.set(hourKey, before, 'EX', 3600);
    }
  });
});
