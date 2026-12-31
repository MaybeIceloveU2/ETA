/**
 * ETA evaluation — how wrong is the API's estimator on simulated vehicles?
 *
 *   npm run eval:eta                      # from repo root
 *   npm run eval:eta -- --seed 2 --hours 6
 *
 * Drives SimVehicle in memory on the bundled sample feed (no database, no API), feeds every
 * simulated report to the real eta.logic.ts, and compares each prediction with the moment the
 * vehicle actually stopped. The estimator imports nothing from the simulator, so the true
 * cruise speed and stop times cannot leak into the prediction.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  computeArrivals,
  type ArrivalStatus,
  type LocatedVehicle,
  type StopVisit,
} from '../../api/src/eta/eta.logic.js';
import { toTransitMode } from '../../api/src/gtfs/gtfs.utils.js';
import { assignVehicles } from './assign.js';
import { distanceM, Polyline, type LatLon } from './geo.js';
import { seededRng, type Rng } from './random.js';
import { SimVehicle, type SimDevice, type SimRoute } from './vehicle.js';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    hours: { type: 'string', default: '4' },
    feed: { type: 'string', default: '../../data/gtfs-sample' },
  },
});
const seed = Number(values.seed);
const durationS = Number(values.hours) * 3600;

const REPORT_EVERY_S = 3;
const GPS_NOISE_M = 8;
/** Vehicles start spread out mid-route; skip the first minutes so every run looks "steady". */
const WARM_UP_S = 10 * 60;
/** Pass criteria (mean absolute error). If they fail, find the cause; do not raise them. */
const LIMITS: Record<Exclude<ArrivalStatus, 'at_stop' | 'leaving'>, number> = {
  approaching: 30,
  after_turnaround: 60,
};
const BUCKETS = [
  { label: '0–2 min', max: 120 },
  { label: '2–5 min', max: 300 },
  { label: '5–10 min', max: 600 },
  { label: '10+ min', max: Infinity },
];
// Same mix as the seed script: 3 trams, 5 buses
const DEVICES: SimDevice[] = [
  ...[201, 202, 203].map((n) => ({ trackerId: `T${n}`, label: `TRAM-${n}`, capacity: 180 })),
  ...[101, 102, 103, 104, 105].map((n) => ({
    trackerId: `B${n}`,
    label: `BUS-${n}`,
    capacity: 80,
  })),
];

// ---------- network from the GTFS sample, built like the importer does without shapes.txt ----------

interface Network {
  routes: SimRoute[];
  lines: Map<string, Polyline>;
  /** stop id → every visit of that stop */
  visits: Map<string, Array<StopVisit & { stopId: string }>>;
}

// shortcut: naive CSV split, fine for the bundled sample (no quoted fields); use csv-parse for real feeds
function readCsv(dir: string, file: string): Array<Record<string, string>> {
  const [header, ...lines] = readFileSync(path.join(dir, file), 'utf8').trim().split(/\r?\n/);
  const keys = header.split(',');
  return lines.map((line) => {
    const cells = line.split(',');
    return Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? '']));
  });
}

function loadNetwork(dir: string): Network {
  const stops = new Map(
    readCsv(dir, 'stops.txt').map((s) => [
      s.stop_id,
      { name: s.stop_name, lat: Number(s.stop_lat), lon: Number(s.stop_lon) },
    ]),
  );
  const tripStops = new Map<string, Array<{ seq: number; stopId: string }>>();
  for (const row of readCsv(dir, 'stop_times.txt')) {
    const list = tripStops.get(row.trip_id) ?? [];
    list.push({ seq: Number(row.stop_sequence), stopId: row.stop_id });
    tripStops.set(row.trip_id, list);
  }
  // One representative trip per route + direction: the one with the most stops
  const pattern = new Map<string, string[]>();
  for (const trip of readCsv(dir, 'trips.txt')) {
    const ids = (tripStops.get(trip.trip_id) ?? []).sort((a, b) => a.seq - b.seq);
    const key = `${trip.route_id}:${Number(trip.direction_id || 0)}`;
    if (ids.length > (pattern.get(key)?.length ?? 0))
      pattern.set(
        key,
        ids.map((s) => s.stopId),
      );
  }

  const network: Network = { routes: [], lines: new Map(), visits: new Map() };
  for (const r of readCsv(dir, 'routes.txt')) {
    const type = toTransitMode(r.route_type);
    if (!type) continue;
    const byDir = [0, 1].map((d) =>
      (pattern.get(`${r.route_id}:${d}`) ?? []).map((id) => stops.get(id)!),
    );
    const outbound = byDir[0].length > 0 ? byDir[0] : byDir[1];
    const route: SimRoute = {
      id: r.route_id,
      type,
      coordinates: outbound.map((s) => [s.lon, s.lat]),
      stops: { '0': byDir[0], '1': byDir[1] },
    };
    const line = new Polyline(route.coordinates);
    network.routes.push(route);
    network.lines.set(route.id, line);

    for (const direction of [0, 1] as const) {
      const ids = pattern.get(`${r.route_id}:${direction}`) ?? [];
      ids.forEach((stopId, i) => {
        const along = line.project(stops.get(stopId)!);
        const visit = {
          stopId,
          routeId: route.id,
          routeType: type,
          direction,
          alongM: direction === 0 ? along : line.length - along,
          totalM: line.length,
          isTerminus: i === ids.length - 1,
          destination: stops.get(ids.at(-1)!)!.name,
        } satisfies StopVisit & { stopId: string };
        network.visits.set(stopId, [...(network.visits.get(stopId) ?? []), visit]);
      });
    }
  }
  return network;
}

// ---------- simulation ----------

function gaussian(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

/** What a real GPS would report: the true position plus noise. */
function withNoise(p: LatLon, rng: Rng): LatLon {
  const north = gaussian(rng) * GPS_NOISE_M;
  const east = gaussian(rng) * GPS_NOISE_M;
  return {
    lat: p.lat + north / 111_320,
    lon: p.lon + east / (111_320 * Math.cos((p.lat * Math.PI) / 180)),
  };
}

interface Prediction {
  atS: number;
  etaS: number;
  status: 'approaching' | 'after_turnaround';
}
interface Sample extends Prediction {
  actualS: number;
}

function run(network: Network): Sample[] {
  const rng = seededRng(seed);
  const noise = seededRng(seed + 1_000);
  const vehicles = assignVehicles(DEVICES, network.routes).map(
    (a) => new SimVehicle(a.device, a.route, rng, undefined, a),
  );
  const t0 = Date.parse('2026-12-31T12:00:00Z');
  const pending = new Map<string, Prediction[]>(); // vehicle|stop|direction → open predictions
  const samples: Sample[] = [];

  /** The vehicle served a stop: resolve every prediction made for it. */
  const served = (v: SimVehicle, direction: 0 | 1, alongM: number, atS: number) => {
    for (const [stopId, visits] of network.visits) {
      const hit = visits.find(
        (s) =>
          s.routeId === v.route.id && s.direction === direction && Math.abs(s.alongM - alongM) < 10,
      );
      if (!hit) continue;
      const key = `${v.device.label}|${stopId}|${direction}`;
      for (const p of pending.get(key) ?? []) samples.push({ ...p, actualS: atS - p.atS });
      pending.delete(key);
    }
  };

  for (let t = 0; t < durationS; t++) {
    for (const v of vehicles) {
      const wasDwelling = v.isDwelling;
      const direction = v.direction;
      v.step(1, 0.5);
      if (!wasDwelling && v.isDwelling) served(v, v.direction, v.traveledM, t + 1);
      // Leaving the terminus is when the new direction's first stop is served
      if (v.direction !== direction) served(v, v.direction, 0, t + 1);
    }
    if (t % REPORT_EVERY_S !== 0 || t < WARM_UP_S) continue;

    const now = new Date(t0 + t * 1000);
    const located: LocatedVehicle[] = vehicles.map((v) => {
      const report = v.telemetry(now);
      const gps = withNoise(report, noise);
      const line = network.lines.get(v.route.id)!;
      const along = line.project(gps);
      return {
        vehicleId: v.device.label,
        label: v.device.label,
        routeId: report.routeId,
        direction: report.direction,
        speedKmh: report.speedKmh,
        crowding: 'unknown',
        recordedAt: report.recordedAt,
        alongM: report.direction === 0 ? along : line.length - along,
        offRouteM: distanceM(gps, line.pointAt(along)),
      };
    });
    for (const [stopId, visits] of network.visits) {
      for (const a of computeArrivals(visits, located, { now, limit: 100 })) {
        if (a.status === 'at_stop' || a.status === 'leaving') continue;
        const key = `${a.vehicleId}|${stopId}|${a.direction}`;
        pending.set(key, [
          ...(pending.get(key) ?? []),
          { atS: t, etaS: a.etaSeconds, status: a.status },
        ]);
      }
    }
  }
  return samples;
}

// ---------- report ----------

function stats(samples: Sample[]) {
  const errors = samples.map((s) => s.etaS - s.actualS);
  const abs = errors.map(Math.abs).sort((a, b) => a - b);
  const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
  return {
    n: samples.length,
    meanS: mean(abs),
    p90S: abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.9))],
    biasS: mean(errors),
  };
}

const format = (label: string, s: ReturnType<typeof stats>) =>
  s.n === 0
    ? `  ${label.padEnd(10)} ${'—'.padStart(7)}`
    : `  ${label.padEnd(10)} ${String(s.n).padStart(7)} ${s.meanS.toFixed(0).padStart(7)} s` +
      ` ${s.p90S.toFixed(0).padStart(7)} s ${(s.biasS >= 0 ? '+' : '') + s.biasS.toFixed(0).padStart(6)} s`;

const feedDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', values.feed!);
const samples = run(loadNetwork(feedDir));
console.log(
  `ETA evaluation · seed ${seed} · ${values.hours} h · ${DEVICES.length} vehicles · ` +
    `report every ${REPORT_EVERY_S} s · ${GPS_NOISE_M} m GPS noise`,
);
console.log('Error = predicted − actual time to arrival. Bias > 0: vehicle came earlier.\n');

let failed = false;
for (const status of ['approaching', 'after_turnaround'] as const) {
  const mine = samples.filter((s) => s.status === status);
  console.log(
    `${status}\n  ${'actual'.padEnd(10)} ${'n'.padStart(7)} ${'mean'.padStart(9)} ${'p90'.padStart(9)} ${'bias'.padStart(9)}`,
  );
  let lower = 0;
  for (const b of BUCKETS) {
    console.log(
      format(b.label, stats(mine.filter((s) => s.actualS >= lower && s.actualS < b.max))),
    );
    lower = b.max;
  }
  const all = stats(mine);
  console.log(format('all', all));
  const pass = all.n > 0 && all.meanS <= LIMITS[status];
  console.log(
    `  ${pass ? 'PASS' : 'FAIL'}: mean ${all.meanS.toFixed(0)} s, limit ${LIMITS[status]} s\n`,
  );
  failed ||= !pass;
}
process.exit(failed ? 1 : 0);
