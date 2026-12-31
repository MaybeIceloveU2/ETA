/**
 * End-to-end: crowding history of a line, from rows in gps_logs through the SQL averaging.
 * Uses its own route and vehicle, so simulator data in the same database does not interfere.
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { gpsLogs, routes, vehicles } from '../src/db/schema.js';
import type { HourCrowding } from '../src/network/crowding.logic.js';

const STAMP = Date.now();
const ROUTE = `E2E-CROWD-${STAMP}`;
const TRACKER = `E2E-CROWD-${STAMP}`;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const berlinHour = (d: Date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Europe/Berlin',
    }).format(d),
  );

// Ten past the hour, so 40 readings a second apart stay inside one hour
const base = new Date(Date.now() - 2 * DAY_MS);
base.setUTCMinutes(10, 0, 0);
const sparse = new Date(base.getTime() - 5 * HOUR_MS);
const old = new Date(base.getTime() - 40 * DAY_MS - 3 * HOUR_MS);

describe('Crowding history of a line (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let baseUrl: string;
  let vehicleId: string;

  const get = async (query: string): Promise<HourCrowding[]> =>
    (await request(baseUrl).get(`/api/routes/${ROUTE}/crowding${query}`).expect(200)).body.hours;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['health'] });
    await app.listen(0);
    baseUrl = await app.getUrl();

    db = app.get(DRIZZLE);
    await db.insert(routes).values({ id: ROUTE, shortName: 'E2E', type: 'bus' });
    const [vehicle] = await db
      .insert(vehicles)
      .values({ label: TRACKER, plateNumber: TRACKER, capacity: 100, trackerId: TRACKER })
      .returning({ id: vehicles.id });
    vehicleId = vehicle.id;

    const rows = (at: Date, count: number, direction: number, passengerCount: number) =>
      Array.from({ length: count }, (_, i) => ({
        vehicleId,
        routeId: ROUTE,
        direction,
        recordedAt: new Date(at.getTime() + i * 1000),
        lat: 52.4,
        lon: 13.06,
        passengerCount,
      }));
    await db
      .insert(gpsLogs)
      .values([
        ...rows(base, 40, 0, 60),
        ...rows(base, 40, 1, 20),
        ...rows(sparse, 10, 0, 90),
        ...rows(old, 40, 0, 100),
      ]);
  });

  afterAll(async () => {
    if (db && vehicleId) {
      await db.delete(gpsLogs).where(eq(gpsLogs.vehicleId, vehicleId));
      await db.delete(vehicles).where(eq(vehicles.id, vehicleId));
    }
    if (db) await db.delete(routes).where(eq(routes.id, ROUTE));
    await app?.close();
  });

  it('averages occupancy per local hour for one direction', async () => {
    const hours = await get('?direction=0');
    expect(hours).toHaveLength(24);
    expect(hours[berlinHour(base)]).toEqual({
      hour: berlinHour(base),
      occupancy: 0.6,
      level: 'medium',
      samples: 40,
    });
  });

  it('combines both directions when none is given', async () => {
    const hour = (await get(''))[berlinHour(base)];
    expect(hour).toMatchObject({ occupancy: 0.4, level: 'low', samples: 80 });
  });

  it('leaves an hour with too few readings empty, but counts them', async () => {
    const hour = (await get('?direction=0'))[berlinHour(sparse)];
    expect(hour).toMatchObject({ occupancy: null, level: 'unknown', samples: 10 });
  });

  it('only looks back the given number of days', async () => {
    expect((await get('?direction=0'))[berlinHour(old)].samples).toBe(0);
    expect((await get('?direction=0&days=90'))[berlinHour(old)]).toMatchObject({
      occupancy: 1,
      level: 'high',
      samples: 40,
    });
  });

  it('returns 404 for an unknown route', async () => {
    await request(baseUrl).get('/api/routes/NO-SUCH-ROUTE/crowding').expect(404);
  });

  it.each(['direction=2', 'direction=x', 'days=0', 'days=91', 'days=1.5', 'days=abc'])(
    'returns 400 for %s',
    async (query) => {
      await request(baseUrl).get(`/api/routes/${ROUTE}/crowding?${query}`).expect(400);
    },
  );
});
