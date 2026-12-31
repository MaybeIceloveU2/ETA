/**
 * End-to-end: real PostgreSQL/PostGIS + Redis, real HTTP and WebSocket.
 * Run with `npm run test:e2e -w apps/api` (needs `npm run db:up` and migrations applied).
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { Redis } from 'ioredis';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { gpsLogs, vehicles } from '../src/db/schema.js';
import { REDIS } from '../src/redis/redis.module.js';
import { LIVE_NAMESPACE, LiveEvents } from '../src/telemetry/live.gateway.js';
import type { LiveVehicle } from '../src/telemetry/telemetry.logic.js';

const DEVICE_KEY = 'e2e-device-key';
const TRACKER = `E2E-${Date.now()}`;

describe('Telemetry → live map (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let baseUrl: string;
  let socket: Socket;
  let vehicleId: string;

  beforeAll(async () => {
    process.env.DEVICE_API_KEY = DEVICE_KEY;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['health'] });
    await app.listen(0);
    baseUrl = await app.getUrl();

    db = app.get(DRIZZLE);
    const [vehicle] = await db
      .insert(vehicles)
      .values({ label: TRACKER, plateNumber: TRACKER, capacity: 100, trackerId: TRACKER })
      .returning({ id: vehicles.id });
    vehicleId = vehicle.id;

    socket = io(`${baseUrl}${LIVE_NAMESPACE}`, { transports: ['websocket'] });
    await new Promise<void>((resolve) => socket.once(LiveEvents.snapshot, () => resolve()));
  });

  afterAll(async () => {
    socket?.disconnect();
    if (db && vehicleId) {
      await app.get<Redis>(REDIS).hdel('live:vehicles', vehicleId);
      await db.delete(gpsLogs).where(eq(gpsLogs.vehicleId, vehicleId));
      await db.delete(vehicles).where(eq(vehicles.id, vehicleId));
    }
    await app?.close();
  });

  const send = (body: object, key = DEVICE_KEY) =>
    request(baseUrl).post('/api/telemetry').set('x-device-key', key).send(body);

  /** Resolves with the next update for our test vehicle. */
  const nextUpdate = () =>
    new Promise<LiveVehicle>((resolve) => {
      const handler = (v: LiveVehicle) => {
        if (v.vehicleId !== vehicleId) return;
        socket.off(LiveEvents.update, handler);
        resolve(v);
      };
      socket.on(LiveEvents.update, handler);
    });

  it('rejects requests without a valid device key', async () => {
    await send({ trackerId: TRACKER, lat: 52.39, lon: 13.06 }, 'wrong').expect(401);
  });

  it('rejects invalid and unknown readings', async () => {
    const invalid = await send({ trackerId: TRACKER, lat: 999 }).expect(400);
    expect(invalid.body.message).toEqual(expect.arrayContaining([expect.stringContaining('lat')]));
    await send({ trackerId: 'NOT-REGISTERED', lat: 52.39, lon: 13.06 }).expect(404);
    await send({ trackerId: TRACKER, lat: 52.39, lon: 13.06, routeId: 'no-such-route' }).expect(
      400,
    );
  });

  it('stores, caches and pushes a reading to clients within 5 seconds (NFR1.1)', async () => {
    const pushed = nextUpdate();
    const sentAt = Date.now();
    await send({
      trackerId: TRACKER,
      lat: 52.3917,
      lon: 13.0667,
      speedKmh: 25,
      passengerCount: 60,
      routeId: 'sample-96',
      direction: 0,
    })
      .expect(202)
      .expect({ accepted: true, live: true });

    const update = await pushed;
    const latencyMs = Date.now() - sentAt;
    console.log(`telemetry → WebSocket latency: ${latencyMs} ms`);
    expect(latencyMs).toBeLessThan(5_000);
    expect(update).toMatchObject({ label: TRACKER, passengerCount: 60, crowding: 'medium' });

    const live = await request(baseUrl).get('/api/vehicles/live').expect(200);
    expect(live.body.map((v: LiveVehicle) => v.vehicleId)).toContain(vehicleId);

    const history = await db
      .select({ routeId: gpsLogs.routeId, direction: gpsLogs.direction })
      .from(gpsLogs)
      .where(eq(gpsLogs.vehicleId, vehicleId));
    expect(history).toEqual([{ routeId: 'sample-96', direction: 0 }]);
  });

  it('computes heading from consecutive positions', async () => {
    const pushed = nextUpdate();
    // ~560 m north-west, towards Alter Markt
    await send({ trackerId: TRACKER, lat: 52.3956, lon: 13.0611 }).expect(202);
    const update = await pushed;
    expect(update.heading).toBeGreaterThan(300);
    expect(update.passengerCount).toBe(60); // carried over when the device omits it
  });

  it('keeps late, out-of-order readings in history but not on the live map', async () => {
    const old = new Date(Date.now() - 60_000).toISOString();
    await send({ trackerId: TRACKER, lat: 52.0, lon: 13.0, recordedAt: old })
      .expect(202)
      .expect({ accepted: true, live: false });

    const live = await request(baseUrl).get('/api/vehicles/live').expect(200);
    const me = live.body.find((v: LiveVehicle) => v.vehicleId === vehicleId);
    expect(me.lat).toBeCloseTo(52.3956);
  });
});
