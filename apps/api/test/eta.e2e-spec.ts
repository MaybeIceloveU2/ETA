/**
 * End-to-end: arrivals at a stop, from a real reading through Redis and PostGIS.
 * Needs the sample GTFS feed imported (`npm run gtfs:import`).
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { gpsLogs, vehicles } from '../src/db/schema.js';
import type { Arrival } from '../src/eta/eta.logic.js';
import { REDIS } from '../src/redis/redis.module.js';

const DEVICE_KEY = 'e2e-device-key';
const TRACKER = `E2E-ETA-${Date.now()}`;
// Sample feed, tram 96 outbound: Alter Markt is 578 m along the line, Nauener Tor 1536 m
const ALTER_MARKT = { lat: 52.3956, lon: 13.0611 };
const NAUENER_TOR = 'S04';
const EXPECTED_ETA_S = Math.round((1536 - 578) / (25 / 3.6)); // 138 s at 25 km/h

describe('Arrivals at a stop (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let baseUrl: string;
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
  });

  afterAll(async () => {
    if (db && vehicleId) {
      await app.get<Redis>(REDIS).hdel('live:vehicles', vehicleId);
      await db.delete(gpsLogs).where(eq(gpsLogs.vehicleId, vehicleId));
      await db.delete(vehicles).where(eq(vehicles.id, vehicleId));
    }
    await app?.close();
  });

  it('predicts the arrival of a vehicle approaching the stop, within 2 s (NFR1.2)', async () => {
    await request(baseUrl)
      .post('/api/telemetry')
      .set('x-device-key', DEVICE_KEY)
      .send({
        trackerId: TRACKER,
        ...ALTER_MARKT,
        speedKmh: 30,
        routeId: 'sample-96',
        direction: 0,
      })
      .expect(202);

    const startedAt = Date.now();
    const res = await request(baseUrl)
      .get(`/api/stops/${NAUENER_TOR}/arrivals?limit=20`)
      .expect(200);
    const elapsedMs = Date.now() - startedAt;
    console.log(`arrivals response time: ${elapsedMs} ms`);
    expect(elapsedMs).toBeLessThan(2_000);

    expect(res.body.stop).toEqual({ id: NAUENER_TOR, name: 'Nauener Tor' });
    const mine = res.body.arrivals.filter((a: Arrival) => a.label === TRACKER);
    const approaching = mine.find((a: Arrival) => a.status === 'approaching');
    expect(approaching).toMatchObject({
      routeId: 'sample-96',
      direction: 0,
      destination: 'Campus Jungfernsee',
    });
    expect(Math.abs(approaching.etaSeconds - EXPECTED_ETA_S)).toBeLessThanOrEqual(5);
  });

  it('returns 404 for an unknown stop', async () => {
    await request(baseUrl).get('/api/stops/NO-SUCH-STOP/arrivals').expect(404);
  });

  it.each(['0', '21', '2.5', 'abc'])('returns 400 for limit=%s', async (limit) => {
    await request(baseUrl).get(`/api/stops/${NAUENER_TOR}/arrivals?limit=${limit}`).expect(400);
  });
});
