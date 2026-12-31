/**
 * End-to-end: fleet and route management by an admin (FR6, FR7, NFR2.1).
 * Creates its own accounts, vehicles (labels start with E2E-ADM-) and route, and removes them after.
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import { eq, inArray, like } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE, type Database } from '../src/db/database.module.js';
import { gpsLogs, routes, users, vehicles } from '../src/db/schema.js';
import { REDIS } from '../src/redis/redis.module.js';

const DEVICE_KEY = 'e2e-device-key';
const STAMP = Date.now();
const PASSWORD = 'correct horse battery';
const ADMIN = `e2e-fleet-admin-${STAMP}@example.com`;
const PASSENGER = `e2e-fleet-passenger-${STAMP}@example.com`;
const PREFIX = `E2E-ADM-${STAMP.toString(36).slice(-6)}`; // short: plates allow 20 characters
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const ROUTE_ID = `${PREFIX}-ROUTE`;

const newVehicle = (n: number) => ({
  label: `${PREFIX}-${n}`,
  plateNumber: `${PREFIX}-P${n}`,
  capacity: 80,
  trackerId: `${PREFIX}-T${n}`,
});

describe('Admin fleet management (e2e)', () => {
  let app: INestApplication;
  let db: Database;
  let baseUrl: string;
  let admin: string; // Cookie header
  let passenger: string;

  const loginCookie = async (email: string) => {
    const res = await request(baseUrl)
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(204);
    const cookie = ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('sid='));
    if (!cookie) throw new Error('no session cookie');
    return cookie.split(';')[0];
  };
  const api = () => request(baseUrl);
  const report = (trackerId: string) =>
    api()
      .post('/api/telemetry')
      .set('x-device-key', DEVICE_KEY)
      .send({ trackerId, lat: 52.39, lon: 13.06 });

  beforeAll(async () => {
    process.env.DEVICE_API_KEY = DEVICE_KEY;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['health'] });
    await app.listen(0);
    baseUrl = await app.getUrl();
    db = app.get(DRIZZLE);

    const passwordHash = await bcrypt.hash(PASSWORD, 4); // low cost: tests only
    await db.insert(users).values([
      { email: ADMIN, passwordHash, role: 'admin' },
      { email: PASSENGER, passwordHash, role: 'passenger' },
    ]);
    await db.insert(routes).values({ id: ROUTE_ID, shortName: 'E2E', type: 'bus' });
    admin = await loginCookie(ADMIN);
    passenger = await loginCookie(PASSENGER);
  });

  afterAll(async () => {
    if (db) {
      const ours = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(like(vehicles.label, `${PREFIX}-%`));
      const ids = ours.map((v) => v.id);
      if (ids.length) {
        await app.get<Redis>(REDIS).hdel('live:vehicles', ...ids);
        await db.delete(gpsLogs).where(inArray(gpsLogs.vehicleId, ids));
        await db.delete(vehicles).where(inArray(vehicles.id, ids));
      }
      await db.delete(routes).where(eq(routes.id, ROUTE_ID));
      await db.delete(users).where(inArray(users.email, [ADMIN, PASSENGER]));
    }
    await app?.close();
  });

  const ROUTES: [string, string, object?][] = [
    ['get', '/api/admin/vehicles'],
    ['post', '/api/admin/vehicles', newVehicle(0)],
    ['patch', `/api/admin/vehicles/${UNKNOWN_ID}`, { capacity: 50 }],
    ['delete', `/api/admin/vehicles/${UNKNOWN_ID}`],
    ['get', '/api/admin/routes'],
    ['patch', `/api/admin/routes/${ROUTE_ID}`, { isActive: false }],
  ];

  it.each(ROUTES)(
    '%s %s: 401 without a session, 403 for a passenger',
    async (method, path, body) => {
      const call = (cookie?: string) => {
        const req = (api() as unknown as Record<string, (p: string) => request.Test>)[method](path);
        if (cookie) req.set('Cookie', cookie);
        return body ? req.send(body) : req;
      };
      await call().expect(401);
      await call(passenger).expect(403);
    },
  );

  it('adds a vehicle and lists the whole fleet with plate and tracker', async () => {
    const created = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send({ ...newVehicle(1), label: `  ${PREFIX}-1  ` })
      .expect(201);
    expect(created.body).toMatchObject({ ...newVehicle(1), isActive: true, currentLoad: 0 });

    const list = await api().get('/api/admin/vehicles').set('Cookie', admin).expect(200);
    const mine = list.body.find((v: { id: string }) => v.id === created.body.id);
    expect(mine).toMatchObject({ plateNumber: `${PREFIX}-P1`, trackerId: `${PREFIX}-T1` });
  });

  it('refuses duplicates with 409 naming the field', async () => {
    const dupLabel = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send({ ...newVehicle(2), label: `${PREFIX}-1` })
      .expect(409);
    expect(dupLabel.body.message).toBe('Another vehicle already has this label');

    const dupTracker = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send({ ...newVehicle(2), trackerId: `${PREFIX}-T1` })
      .expect(409);
    expect(dupTracker.body.message).toBe('Another vehicle already has this trackerId');
  });

  it('refuses bad fields (400), a form (415) and a bad id (400), and answers 404', async () => {
    const bad = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send({ ...newVehicle(3), capacity: 0 })
      .expect(400);
    expect(bad.body.message).toEqual(['capacity must be a whole number from 1 to 400']);

    await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .type('form')
      .send(newVehicle(3))
      .expect(415);
    await api()
      .patch('/api/admin/vehicles/not-a-uuid')
      .set('Cookie', admin)
      .send({ capacity: 50 })
      .expect(400);
    await api()
      .patch(`/api/admin/vehicles/${UNKNOWN_ID}`)
      .set('Cookie', admin)
      .send({ capacity: 50 })
      .expect(404);
  });

  it('deactivating stops the tracker at once, and reactivating lets it report again', async () => {
    const { body: bus } = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send(newVehicle(4))
      .expect(201);
    await report(bus.trackerId).expect(202); // now cached by telemetry

    await api()
      .patch(`/api/admin/vehicles/${bus.id}`)
      .set('Cookie', admin)
      .send({ isActive: false })
      .expect(200);
    await report(bus.trackerId).expect(403); // without the cache reset this would pass for 30 s

    const changed = await api()
      .patch(`/api/admin/vehicles/${bus.id}`)
      .set('Cookie', admin)
      .send({ isActive: true, capacity: 120 })
      .expect(200);
    expect(changed.body).toMatchObject({ isActive: true, capacity: 120 });
    await report(bus.trackerId).expect(202);

    // It has history now, so it can only be deactivated, not deleted
    const refused = await api()
      .delete(`/api/admin/vehicles/${bus.id}`)
      .set('Cookie', admin)
      .expect(409);
    expect(refused.body.message).toMatch(/Deactivate it instead/);
  });

  it('deletes a vehicle that never reported', async () => {
    const { body: spare } = await api()
      .post('/api/admin/vehicles')
      .set('Cookie', admin)
      .send(newVehicle(5))
      .expect(201);
    await api().delete(`/api/admin/vehicles/${spare.id}`).set('Cookie', admin).expect(204);
    await api().delete(`/api/admin/vehicles/${spare.id}`).set('Cookie', admin).expect(404);
    await report(spare.trackerId).expect(404); // the tracker is unknown again
  });

  it('renames and recolours a route, and passengers see it', async () => {
    const changed = await api()
      .patch(`/api/admin/routes/${ROUTE_ID}`)
      .set('Cookie', admin)
      .send({ shortName: ' E2E-X ', longName: 'Test line', color: '#1a2b3c' })
      .expect(200);
    expect(changed.body).toMatchObject({
      id: ROUTE_ID,
      shortName: 'E2E-X',
      longName: 'Test line',
      color: '#1a2b3c',
      type: 'bus',
      isActive: true,
    });

    const publicList = await api().get('/api/routes').expect(200);
    expect(publicList.body.find((r: { id: string }) => r.id === ROUTE_ID)).toMatchObject({
      shortName: 'E2E-X',
      color: '#1a2b3c',
    });
  });

  it('switching a route off hides it from passengers, not from the admin list', async () => {
    const inPublicList = async () =>
      (await api().get('/api/routes').expect(200)).body.some(
        (r: { id: string }) => r.id === ROUTE_ID,
      );

    await api()
      .patch(`/api/admin/routes/${ROUTE_ID}`)
      .set('Cookie', admin)
      .send({ isActive: false })
      .expect(200);
    expect(await inPublicList()).toBe(false);
    const adminList = await api().get('/api/admin/routes').set('Cookie', admin).expect(200);
    expect(adminList.body.find((r: { id: string }) => r.id === ROUTE_ID)).toMatchObject({
      isActive: false,
    });

    await api()
      .patch(`/api/admin/routes/${ROUTE_ID}`)
      .set('Cookie', admin)
      .send({ isActive: true })
      .expect(200);
    expect(await inPublicList()).toBe(true);
  });

  it('refuses a bad colour or a feed field (400) and answers 404 for an unknown route', async () => {
    const bad = await api()
      .patch(`/api/admin/routes/${ROUTE_ID}`)
      .set('Cookie', admin)
      .send({ color: 'red', type: 'tram' })
      .expect(400);
    expect(bad.body.message).toEqual(['type is not a route field', 'color must look like #1a2b3c']);
    await api()
      .patch('/api/admin/routes/no-such-route')
      .set('Cookie', admin)
      .send({ isActive: false })
      .expect(404);
  });
});
