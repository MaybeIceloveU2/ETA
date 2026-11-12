/**
 * Vehicle simulator — stands in for the GPS trackers and passenger counters from the SRS.
 *
 *   npm run sim                         # from repo root, needs the API running
 *   npm run sim -- --speed 5 --hour 8   # 5× faster, morning rush hour
 *
 * Options (or env vars): --api (API_URL), --key (DEVICE_API_KEY), --interval seconds between
 * reports (3), --speed time multiplier (1), --hour fixed hour of day for demand, --seed number.
 */
import { config as loadEnv } from 'dotenv';
import { parseArgs } from 'node:util';
import { ApiError, TransitApi } from './api.js';
import { assignVehicles } from './assign.js';
import { demandFactor } from './passengers.js';
import { seededRng } from './random.js';
import { SimVehicle } from './vehicle.js';

loadEnv({ path: ['.env', '../api/.env', '../../.env'], quiet: true });

const { values } = parseArgs({
  options: {
    api: { type: 'string', default: process.env.API_URL ?? 'http://localhost:3000' },
    key: { type: 'string', default: process.env.DEVICE_API_KEY },
    interval: { type: 'string', default: process.env.SIM_INTERVAL ?? '3' },
    speed: { type: 'string', default: process.env.SIM_SPEED ?? '1' },
    hour: { type: 'string', default: process.env.SIM_HOUR },
    seed: { type: 'string', default: process.env.SIM_SEED ?? String(Date.now() % 1e9) },
  },
});

const intervalS = Number(values.interval);
const speed = Number(values.speed);
const fixedHour = values.hour === undefined ? undefined : Number(values.hour);
const seed = Number(values.seed);

function fail(message: string): never {
  console.error(`[sim] ${message}`);
  process.exit(1);
}

if (!values.key) fail('DEVICE_API_KEY is not set (see .env.example)');
if (!(intervalS >= 1 && intervalS <= 60)) fail('--interval must be between 1 and 60 seconds');
if (!(speed > 0 && speed <= 50)) fail('--speed must be between 0 and 50');
if (fixedHour !== undefined && !(fixedHour >= 0 && fixedHour < 24)) fail('--hour must be 0–23');

/** Local hour in Potsdam, so the rush hour matches the city, not the server's time zone. */
function berlinHour(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get('hour') + get('minute') / 60;
}

async function main() {
  const api = new TransitApi(values.api!, values.key!);
  console.log(`[sim] waiting for API at ${values.api} …`);
  await api.waitUntilReady();

  const [devices, routes] = await Promise.all([api.devices(), api.routes()]);
  if (routes.length === 0) fail('no routes with geometry found — run `npm run gtfs:import` first');
  if (devices.length === 0) fail('no active vehicles found — run `npm run db:seed` first');

  const rng = seededRng(seed);
  const vehicles = assignVehicles(devices, routes).map(
    (a) =>
      new SimVehicle(a.device, a.route, rng, undefined, {
        direction: a.direction,
        fraction: a.fraction,
      }),
  );
  const routeName = new Map(routes.map((r) => [r.id, `${r.type} ${r.shortName}`]));
  for (const v of vehicles) {
    console.log(
      `[sim] ${v.device.label.padEnd(9)} → ${routeName.get(v.route.id)} (dir ${v.direction})`,
    );
  }
  console.log(
    `[sim] ${vehicles.length} vehicles · report every ${intervalS}s · ${speed}× speed · seed ${seed}`,
  );

  let lastTick = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    const dtS = ((now - lastTick) / 1000) * speed;
    lastTick = now;
    const demand = demandFactor(fixedHour ?? berlinHour(new Date(now)));
    for (const v of vehicles) v.step(dtS, demand);
  }, 250);

  let sent = 0;
  let failed = 0;
  const report = setInterval(async () => {
    const now = new Date();
    const results = await Promise.allSettled(vehicles.map((v) => api.send(v.telemetry(now))));
    for (const r of results) {
      if (r.status === 'fulfilled') sent++;
      else {
        failed++;
        const reason = r.reason instanceof ApiError ? r.reason.message : String(r.reason);
        console.warn(`[sim] send failed: ${reason}`);
      }
    }
  }, intervalS * 1000);

  const status = setInterval(() => {
    const onBoard = vehicles.reduce((sum, v) => sum + v.passengers, 0);
    console.log(`[sim] sent ${sent} · failed ${failed} · ${onBoard} passengers on board`);
  }, 30_000);

  const stop = () => {
    clearInterval(tick);
    clearInterval(report);
    clearInterval(status);
    console.log(`\n[sim] stopped after ${sent} readings`);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
