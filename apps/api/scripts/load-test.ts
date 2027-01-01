/**
 * Load test for NFR1.1: does the live map still get each reading within 5 s of the server
 * receiving it when many vehicles report and many passengers watch?
 *
 * Usage (API built and running on this machine: npm run build && npm start -w apps/api):
 *   npm run load:test -- --vehicles 200 --viewers 500 --interval 3 --duration 120
 *
 * It adds test vehicles LOAD-0001… to the database, sends their readings, and counts how late
 * they reach the pretend viewers. Afterwards it deletes the test vehicles, their gps_logs rows and
 * their live positions, also on Ctrl-C. Exit code 0 pass, 1 fail, 2 invalid, 3 error.
 * Design and pass rule: docs/week7-plan.md.
 */
import 'dotenv/config';
import http from 'node:http';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { eq, inArray, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import { gpsLogs, routes, vehicles } from '../src/db/schema.js';
import { POTSDAM_BBOX } from '../src/gtfs/gtfs.utils.js';
import {
  LOAD_LABEL_PREFIX,
  addCounts,
  isLocalUrl,
  loadVehicle,
  newDelayCounts,
  recordDelay,
  startOffsets,
  summarize,
  verdict,
  type DelaySummary,
} from './load-test.logic.js';
import type { FromViewer, ToViewer, ViewerSetup } from './load-test.viewer.js';

/** Same header and hash as src/telemetry (device-key.guard.ts, live-store.ts) */
const DEVICE_KEY_HEADER = 'x-device-key';
const LIVE_HASH = 'live:vehicles';

const RAMP_MS = 5_000;
const DRAIN_MS = 5_000;
const POST_TIMEOUT_MS = 10_000;
const DEVICES_WAIT_MS = 15_000;
/** Every 5th reading changes the passenger count, so the UPDATE vehicles path runs too */
const COUNT_CHANGE_EVERY = 5;

const { values } = parseArgs({
  options: {
    vehicles: { type: 'string', default: '200' },
    viewers: { type: 'string', default: '500' },
    interval: { type: 'string', default: '3' },
    duration: { type: 'string', default: '120' },
    warmup: { type: 'string', default: '15' },
    workers: { type: 'string', default: '4' },
  },
});

function whole(name: keyof typeof values, min: number): number {
  const n = Number(values[name]);
  if (!Number.isInteger(n) || n < min) fail(`--${name} must be a whole number of at least ${min}`);
  return n;
}

function fail(message: string): never {
  console.error(`load test: ${message}`);
  process.exit(3);
}

const opts = {
  vehicles: whole('vehicles', 1),
  viewers: whole('viewers', 1),
  intervalMs: whole('interval', 1) * 1000,
  durationMs: whole('duration', 1) * 1000,
  warmupMs: whole('warmup', 0) * 1000,
  workers: whole('workers', 1),
};
opts.workers = Math.min(opts.workers, opts.viewers);

const apiUrl = process.env.API_URL ?? 'http://localhost:3000';
const databaseUrl = process.env.DATABASE_URL ?? fail('DATABASE_URL is not set (apps/api/.env)');
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const deviceKey = process.env.DEVICE_API_KEY ?? fail('DEVICE_API_KEY is not set (apps/api/.env)');

for (const [name, url] of [
  ['API_URL', apiUrl],
  ['DATABASE_URL', databaseUrl],
  ['REDIS_URL', redisUrl],
] as const) {
  // It writes and deletes rows, so a wrong .env must never point it at a real server
  if (!isLocalUrl(url)) fail(`${name} is not on this machine; the load test only runs locally`);
}

const pool = new pg.Pool({ connectionString: databaseUrl });
const db = drizzle(pool);
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
const abort = new AbortController();
let crashed = false;
// `on`, not `once`: tsx passes Ctrl-C on, so it arrives twice, and a second default SIGINT would
// kill the script before cleanup has removed the test vehicles
// Any unexpected throw must still end in cleanup, or the test vehicles stay in the database
process.on('uncaughtException', (err) => {
  console.error(`load test crashed: ${err.message}`);
  crashed = true;
  abort.abort();
});
process.on('SIGINT', () => {
  if (abort.signal.aborted) return;
  console.log('\nStopping and cleaning up…');
  abort.abort();
});

interface TestVehicle {
  id: string;
  trackerId: string;
  capacity: number;
  routeId: string | null;
  lat: number;
  lon: number;
  sent: number;
}

const pending = new Set<Promise<void>>();
const postDelays = newDelayCounts();
let posts = 0;
let failedPosts = 0;
let liveReadings = 0;
let windowStart = Infinity;
let windowEnd = Infinity;

/** Removes test vehicles of this or an earlier, crashed run. */
async function cleanup(): Promise<number> {
  const rows = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(like(vehicles.label, `${LOAD_LABEL_PREFIX}%`));
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.id);
  // History first: the foreign key refuses to delete a vehicle that still has gps_logs (ADR-012)
  await db.delete(gpsLogs).where(inArray(gpsLogs.vehicleId, ids));
  await redis.hdel(LIVE_HASH, ...ids);
  await db.delete(vehicles).where(inArray(vehicles.id, ids));
  return ids.length;
}

async function addVehicles(): Promise<TestVehicle[]> {
  const routeRows = await db
    .select({ id: routes.id })
    .from(routes)
    .where(eq(routes.isActive, true))
    .limit(50);
  const rows = await db
    .insert(vehicles)
    .values(Array.from({ length: opts.vehicles }, (_, i) => loadVehicle(i)))
    .returning({ id: vehicles.id, trackerId: vehicles.trackerId, capacity: vehicles.capacity });
  const box = POTSDAM_BBOX;
  return rows.map((r, i) => ({
    ...r,
    routeId: routeRows.length ? routeRows[i % routeRows.length].id : null,
    lat: box.minLat + Math.random() * (box.maxLat - box.minLat),
    lon: box.minLon + Math.random() * (box.maxLon - box.minLon),
    sent: 0,
  }));
}

/** The API caches its fleet; listing devices forces a reload, at most every 2 s. */
async function waitUntilApiKnows(trackers: string[]) {
  const deadline = Date.now() + DEVICES_WAIT_MS;
  for (;;) {
    let res: Response;
    try {
      res = await fetch(`${apiUrl}/api/telemetry/devices`, {
        headers: { [DEVICE_KEY_HEADER]: deviceKey },
        signal: abort.signal,
      });
    } catch (err) {
      if (abort.signal.aborted) throw err;
      throw new Error(
        `API not reachable at ${apiUrl}. Start it: npm run build && npm start -w apps/api`,
        { cause: err },
      );
    }
    if (!res.ok) throw new Error(`GET /api/telemetry/devices answered ${res.status}`);
    const known = new Set(((await res.json()) as { trackerId: string }[]).map((d) => d.trackerId));
    if (trackers.every((t) => known.has(t))) return;
    if (Date.now() > deadline) throw new Error('the API did not pick up the test vehicles');
    await sleep(500, undefined, { signal: abort.signal });
  }
}

function clamp(v: number, min: number, max: number) {
  return Math.min(Math.max(v, min), max);
}

// node:http, not fetch: under load the server closes idle keep-alive connections, and Node 24's
// fetch (undici) then threw an uncaught `setTypeOfService EINVAL` on macOS instead of failing the
// request. Here such a reset is an 'error' event and counts as a failed POST.
const agent = new http.Agent({ keepAlive: true });

function postReading(body: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL('/api/telemetry', apiUrl),
      {
        method: 'POST',
        agent,
        timeout: POST_TIMEOUT_MS,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          [DEVICE_KEY_HEADER]: deviceKey,
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

async function send(v: TestVehicle) {
  const sentAt = Date.now();
  const counted = sentAt >= windowStart && sentAt < windowEnd;
  v.lat = clamp(v.lat + (Math.random() - 0.5) * 0.001, POTSDAM_BBOX.minLat, POTSDAM_BBOX.maxLat);
  v.lon = clamp(v.lon + (Math.random() - 0.5) * 0.001, POTSDAM_BBOX.minLon, POTSDAM_BBOX.maxLon);
  const body = {
    trackerId: v.trackerId,
    lat: v.lat,
    lon: v.lon,
    speedKmh: Math.round(10 + Math.random() * 40),
    ...(v.sent % COUNT_CHANGE_EVERY === 0 && {
      passengerCount: Math.floor(Math.random() * (v.capacity + 1)),
    }),
    ...(v.routeId && { routeId: v.routeId, direction: v.sent % 2 }),
    // The send time doubles as the reading time, so viewers can measure send → screen
    recordedAt: new Date(sentAt).toISOString(),
  };
  v.sent++;
  let ok = false;
  let live = false;
  try {
    const res = await postReading(JSON.stringify(body));
    ok = res.status === 202;
    if (ok) live = (JSON.parse(res.text) as { live: boolean }).live;
  } catch {
    // timeout or refused connection: counted as a failed POST below
  }
  if (!counted) return;
  posts++;
  recordDelay(postDelays, Date.now() - sentAt);
  if (!ok) failedPosts++;
  else if (live) liveReadings++;
}

/** One vehicle: sends on its own fixed schedule, like a tracker, even if a POST is slow. */
async function drive(v: TestVehicle, offsetMs: number) {
  await sleep(offsetMs, undefined, { signal: abort.signal });
  let next = Date.now();
  while (Date.now() < windowEnd) {
    const p = send(v);
    pending.add(p);
    void p.finally(() => pending.delete(p));
    next += opts.intervalMs;
    await sleep(Math.max(0, next - Date.now()), undefined, { signal: abort.signal });
  }
}

function startViewers(vehicleIds: string[]) {
  const workers: Worker[] = [];
  const ready: Promise<{ connected: number; connectErrors: number }>[] = [];
  const results: Promise<Extract<FromViewer, { type: 'result' }>>[] = [];
  for (let w = 0; w < opts.workers; w++) {
    const viewers =
      Math.floor(opts.viewers / opts.workers) + (w < opts.viewers % opts.workers ? 1 : 0);
    const setup: ViewerSetup = { apiUrl, viewers, rampMs: RAMP_MS, vehicleIds };
    const worker = new Worker(new URL('./load-test.viewer.ts', import.meta.url), {
      workerData: setup,
    });
    workers.push(worker);
    ready.push(
      new Promise((resolve, reject) => {
        worker.once('error', reject);
        worker.on('message', (m: FromViewer) => {
          if (m.type === 'ready') resolve(m);
        });
      }),
    );
    results.push(
      new Promise((resolve, reject) => {
        worker.once('error', reject);
        worker.on('message', (m: FromViewer) => {
          if (m.type === 'result') resolve(m);
        });
      }),
    );
  }
  const tell = (msg: ToViewer) => workers.forEach((w) => w.postMessage(msg));
  return { workers, ready: Promise.all(ready), results: () => Promise.all(results), tell };
}

function ms(s: DelaySummary) {
  const f = (v: number | null) => (v === null ? '–' : `${v} ms`);
  return `p50 ${f(s.p50)} · p95 ${f(s.p95)} · p99 ${f(s.p99)} · max ${f(s.max)}`;
}

function n(v: number) {
  return Math.round(v).toLocaleString('en-GB');
}

async function main() {
  const lag = monitorEventLoopDelay({ resolution: 10 });
  let viewers: ReturnType<typeof startViewers> | undefined;
  try {
    const leftovers = await cleanup();
    if (leftovers) console.log(`Removed ${leftovers} test vehicles left from an earlier run`);

    const fleet = await addVehicles();
    await waitUntilApiKnows(fleet.map((v) => v.trackerId));
    console.log(
      `${opts.vehicles} test vehicles added. Connecting ${opts.viewers} viewers in ${opts.workers} workers…`,
    );

    viewers = startViewers(fleet.map((v) => v.id));
    const ready = await viewers.ready;
    const connected = ready.reduce((sum, r) => sum + r.connected, 0);
    const connectErrors = ready.reduce((sum, r) => sum + r.connectErrors, 0);
    if (connected === 0) throw new Error('no viewer could connect to /live');

    const sendStart = Date.now();
    windowStart = sendStart + opts.warmupMs;
    windowEnd = windowStart + opts.durationMs;
    viewers.tell({ type: 'window', start: windowStart, end: windowEnd });
    lag.enable();
    console.log(
      `Sending: ${opts.warmupMs / 1000} s warm-up, then ${opts.durationMs / 1000} s measured…`,
    );

    const offsets = startOffsets(fleet.length, opts.intervalMs);
    await Promise.all(fleet.map((v, i) => drive(v, offsets[i])));
    await Promise.allSettled([...pending]);
    await sleep(DRAIN_MS, undefined, { signal: abort.signal }); // late messages still count
    lag.disable();

    viewers.tell({ type: 'stop' });
    const results = await viewers.results();
    const serverDelays = newDelayCounts();
    const sendDelays = newDelayCounts();
    let received = 0;
    let dropped = 0;
    let lagP99Ms = lag.percentile(99) / 1e6;
    for (const r of results) {
      addCounts(serverDelays, r.serverDelays);
      addCounts(sendDelays, r.sendDelays);
      received += r.received;
      dropped += r.dropped;
      lagP99Ms = Math.max(lagP99Ms, r.lagP99Ms);
    }

    const seconds = opts.durationMs / 1000;
    const expected = liveReadings * connected;
    const server = summarize(serverDelays);
    const result = verdict({
      p95Ms: server.p95,
      posts,
      failedPosts,
      expectedMessages: expected,
      receivedMessages: received,
      generatorLagP99Ms: lagP99Ms,
    });

    console.log(`
Load:      ${opts.vehicles} vehicles every ${opts.intervalMs / 1000} s, ${opts.viewers} viewers, ${seconds} s measured
Readings:  ${n(posts)} sent (${(posts / seconds).toFixed(1)}/s), ${n(failedPosts)} failed, POST ${ms(summarize(postDelays))}
Messages:  ${n(expected)} expected, ${n(received)} received (${n(received / seconds)}/s), ${n(Math.max(0, expected - received))} missing
Viewers:   ${n(connected)} connected, ${n(connectErrors)} could not connect, ${n(dropped)} dropped
Server received → viewer got it (NFR1.1): ${ms(server)}
Vehicle sent → viewer got it:             ${ms(summarize(sendDelays))}
Load generator event-loop p99: ${lagP99Ms.toFixed(1)} ms
Result:    ${result.verdict.toUpperCase()}: ${result.reason}`);
    process.exitCode = { pass: 0, fail: 1, invalid: 2 }[result.verdict];
  } catch (err) {
    if (!abort.signal.aborted) console.error(`load test: ${(err as Error).message}`);
    process.exitCode = abort.signal.aborted && !crashed ? 130 : 3;
  } finally {
    await Promise.allSettled([...pending]);
    await Promise.all(viewers?.workers.map((w) => w.terminate()) ?? []);
    const removed = await cleanup();
    console.log(`Cleaned up ${removed} test vehicles, their GPS rows and live positions.`);
    agent.destroy();
    await pool.end();
    redis.disconnect();
  }
}

void main();
