/**
 * Imports routes and stops from a GTFS feed into the database.
 *
 * Usage (from repo root):
 *   npm run gtfs:import                                  # bundled sample in data/gtfs-sample
 *   npm run gtfs:import -- --dir ../../data/gtfs         # full VBB feed you downloaded
 *   npm run gtfs:import -- --dir <path> --bbox 52.33,12.95,52.46,13.17
 *
 * Big feeds (VBB's stop_times.txt is hundreds of MB) are streamed, never loaded whole:
 *   1. stops.txt      → remember every stop, flag the ones inside the bounding box
 *   2. routes.txt     → keep bus/tram routes only
 *   3. trips.txt      → map trip → route/direction/shape
 *   4. stop_times.txt → pass 1: count stops per trip; pick one representative trip per route+direction
 *                       pass 2: collect the ordered stop list of the picked trips only
 *   5. shapes.txt     → (optional) exact route geometry; otherwise we connect the stops
 */
import 'dotenv/config';
import { existsSync, createReadStream } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { routeStops, routes, stops } from '../src/db/schema.js';
import {
  isInside,
  parseBoundingBox,
  pickRepresentativeTrips,
  POTSDAM_BBOX,
  toCssColor,
  toLineStringWkt,
  toTransitMode,
  type TransitMode,
  type TripStats,
} from '../src/gtfs/gtfs.utils.js';

type Row = Record<string, string>;

const { values: args } = parseArgs({
  options: {
    dir: { type: 'string', default: '../../data/gtfs-sample' },
    bbox: { type: 'string' },
  },
});

const feedDir = path.resolve(args.dir!);
const bbox = args.bbox ? parseBoundingBox(args.bbox) : POTSDAM_BBOX;

async function* readCsv(file: string): AsyncGenerator<Row> {
  const fullPath = path.join(feedDir, file);
  const parser = createReadStream(fullPath).pipe(
    parse({ columns: true, bom: true, skip_empty_lines: true, trim: true, relax_quotes: true }),
  );
  for await (const row of parser) yield row as Row;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function log(message: string) {
  console.log(`[gtfs] ${message}`);
}

async function main() {
  for (const required of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!existsSync(path.join(feedDir, required))) {
      throw new Error(`${required} not found in ${feedDir}`);
    }
  }
  log(`feed: ${feedDir}`);
  log(`area: ${JSON.stringify(bbox)}`);

  // 1. stops
  const allStops = new Map<string, { name: string; lat: number; lon: number; inArea: boolean }>();
  for await (const row of readCsv('stops.txt')) {
    // location_type: empty/0 = boarding point; 1 = station (parent) — skip parents, entrances etc.
    if (row.location_type && row.location_type !== '0') continue;
    const lat = Number(row.stop_lat);
    const lon = Number(row.stop_lon);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    allStops.set(row.stop_id, { name: row.stop_name, lat, lon, inArea: isInside(lat, lon, bbox) });
  }
  log(`stops: ${allStops.size} read`);

  // 2. routes
  const candidateRoutes = new Map<
    string,
    { shortName: string; longName: string | null; type: TransitMode; color: string | null }
  >();
  for await (const row of readCsv('routes.txt')) {
    const type = toTransitMode(row.route_type);
    if (!type) continue;
    candidateRoutes.set(row.route_id, {
      shortName: row.route_short_name || row.route_long_name || row.route_id,
      longName: row.route_long_name || null,
      type,
      color: toCssColor(row.route_color),
    });
  }
  log(`routes: ${candidateRoutes.size} bus/tram routes in feed`);

  // 3. trips
  const tripInfo = new Map<string, { routeId: string; direction: number; shapeId?: string }>();
  for await (const row of readCsv('trips.txt')) {
    if (!candidateRoutes.has(row.route_id)) continue;
    tripInfo.set(row.trip_id, {
      routeId: row.route_id,
      direction: Number(row.direction_id || 0),
      shapeId: row.shape_id || undefined,
    });
  }
  log(`trips: ${tripInfo.size} bus/tram trips`);

  // 4a. stop_times pass 1 — stats per trip
  const stats = new Map<string, TripStats>();
  for await (const row of readCsv('stop_times.txt')) {
    const trip = tripInfo.get(row.trip_id);
    if (!trip) continue;
    let s = stats.get(row.trip_id);
    if (!s) {
      s = { routeId: trip.routeId, direction: trip.direction, stopCount: 0, stopsInArea: 0 };
      stats.set(row.trip_id, s);
    }
    s.stopCount++;
    if (allStops.get(row.stop_id)?.inArea) s.stopsInArea++;
  }
  const picked = pickRepresentativeTrips(stats);
  const pickedTripIds = new Set(picked.values());
  log(`patterns: ${picked.size} route directions inside the area`);
  if (picked.size === 0) {
    log('nothing to import — check the --bbox value');
    return;
  }

  // 4b. stop_times pass 2 — ordered stops of picked trips
  const tripStops = new Map<string, Array<{ seq: number; stopId: string }>>();
  for await (const row of readCsv('stop_times.txt')) {
    if (!pickedTripIds.has(row.trip_id)) continue;
    const list = tripStops.get(row.trip_id) ?? [];
    list.push({ seq: Number(row.stop_sequence), stopId: row.stop_id });
    tripStops.set(row.trip_id, list);
  }
  for (const list of tripStops.values()) list.sort((a, b) => a.seq - b.seq);

  // 5. shapes (optional)
  const neededShapes = new Set(
    [...pickedTripIds].map((id) => tripInfo.get(id)?.shapeId).filter(Boolean) as string[],
  );
  const shapes = new Map<string, Array<{ seq: number; lat: number; lon: number }>>();
  if (neededShapes.size > 0 && existsSync(path.join(feedDir, 'shapes.txt'))) {
    for await (const row of readCsv('shapes.txt')) {
      if (!neededShapes.has(row.shape_id)) continue;
      const list = shapes.get(row.shape_id) ?? [];
      list.push({
        seq: Number(row.shape_pt_sequence),
        lat: Number(row.shape_pt_lat),
        lon: Number(row.shape_pt_lon),
      });
      shapes.set(row.shape_id, list);
    }
    for (const list of shapes.values()) list.sort((a, b) => a.seq - b.seq);
  }

  // Assemble rows
  const stopRows = new Map<string, typeof stops.$inferInsert>();
  const routeStopRows: Array<typeof routeStops.$inferInsert> = [];
  const routeRows: Array<typeof routes.$inferInsert & { wkt: string | null }> = [];

  const routeIds = new Set([...picked.keys()].map((key) => key.split(':')[0]));
  for (const routeId of routeIds) {
    const route = candidateRoutes.get(routeId)!;
    const outboundTrip = picked.get(`${routeId}:0`) ?? picked.get(`${routeId}:1`)!;

    for (const direction of [0, 1]) {
      const tripId = picked.get(`${routeId}:${direction}`);
      if (!tripId) continue;
      tripStops.get(tripId)?.forEach((entry, index) => {
        const stop = allStops.get(entry.stopId);
        if (!stop) return;
        stopRows.set(entry.stopId, {
          id: entry.stopId,
          name: stop.name,
          lat: stop.lat,
          lon: stop.lon,
        });
        routeStopRows.push({ routeId, direction, sequence: index + 1, stopId: entry.stopId });
      });
    }

    const outboundStops = (tripStops.get(outboundTrip) ?? [])
      .map((entry) => allStops.get(entry.stopId))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const shapeId = tripInfo.get(outboundTrip)?.shapeId;
    const geometryPoints = (shapeId && shapes.get(shapeId)) || outboundStops;

    routeRows.push({
      id: routeId,
      shortName: route.shortName,
      longName: route.longName,
      type: route.type,
      color: route.color,
      startPoint: outboundStops[0]?.name ?? null,
      endPoint: outboundStops.at(-1)?.name ?? null,
      wkt: toLineStringWkt(geometryPoints),
    });
  }

  // Write everything in one transaction, so a failed import never leaves half the data behind
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  try {
    await db.transaction(async (tx) => {
      for (const batch of chunk([...stopRows.values()], 1000)) {
        await tx
          .insert(stops)
          .values(batch)
          .onConflictDoUpdate({
            target: stops.id,
            set: { name: sql`excluded.name`, lat: sql`excluded.lat`, lon: sql`excluded.lon` },
          });
      }

      for (const { wkt, ...route } of routeRows) {
        const geometry = wkt ? sql`ST_GeomFromText(${wkt}, 4326)` : null;
        await tx
          .insert(routes)
          .values({ ...route, geometry: geometry as unknown as string })
          .onConflictDoUpdate({
            target: routes.id,
            set: {
              shortName: route.shortName,
              longName: route.longName,
              type: route.type,
              color: route.color,
              startPoint: route.startPoint,
              endPoint: route.endPoint,
              geometry: geometry as unknown as string,
            },
          });
        await tx.delete(routeStops).where(sql`${routeStops.routeId} = ${route.id}`);
      }

      for (const batch of chunk(routeStopRows, 1000)) {
        await tx.insert(routeStops).values(batch);
      }

      // Length in metres, measured on the earth's surface (geography), not in degrees
      await tx.execute(
        sql`UPDATE routes SET total_distance_m = ST_Length(geometry::geography) WHERE geometry IS NOT NULL`,
      );
    });
  } finally {
    await pool.end();
  }

  log(
    `done: ${routeRows.length} routes, ${stopRows.size} stops, ${routeStopRows.length} route-stop links`,
  );
}

main().catch((error) => {
  console.error('[gtfs] import failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
