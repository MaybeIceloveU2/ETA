import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { stops } from '../db/schema.js';
import { LiveStore } from '../telemetry/live-store.js';
import type { LiveVehicle } from '../telemetry/telemetry.logic.js';
import {
  alongInDirection,
  computeArrivals,
  type Arrival,
  type LocatedVehicle,
  type StopVisit,
} from './eta.logic.js';

/** Stop positions change only on a GTFS import, so they are cached in memory. */
const VISITS_TTL_MS = 60_000;

/**
 * UTM zone 33N, in metres. ST_LineLocatePoint on raw lon/lat measures in degrees, and a degree
 * of longitude at 52° N is only ~0.61 of a degree of latitude: stops land up to 210 m off.
 */
const METRIC_SRID = 25833;

export interface ArrivalsResponse {
  stop: { id: string; name: string };
  generatedAt: string;
  arrivals: Arrival[];
}

interface VisitRow extends Record<string, unknown> {
  route_id: string;
  route_type: 'bus' | 'tram';
  direction: number;
  sequence: number;
  stop_id: string;
  stop_name: string;
  total_distance_m: number;
  along_m: number;
}

interface LocationRow extends Record<string, unknown> {
  vehicle_id: string;
  fraction: number;
  off_route_m: number;
  total_distance_m: number;
}

@Injectable()
export class EtaService {
  private visitsByStop = new Map<string, StopVisit[]>();
  private loadedAt = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly store: LiveStore,
  ) {}

  /** UC002: the next vehicles at a stop, with minutes and crowding. */
  async arrivals(stopId: string, limit: number, now = new Date()): Promise<ArrivalsResponse> {
    const [stop] = await this.db
      .select({ id: stops.id, name: stops.name })
      .from(stops)
      .where(eq(stops.id, stopId));
    if (!stop) throw new NotFoundException(`Stop ${stopId} not found`);

    const visits = (await this.stopVisits()).get(stopId) ?? [];
    const routeIds = new Set(visits.map((v) => v.routeId));
    const live = (await this.store.all(now.getTime())).filter(
      (v) => v.routeId !== null && routeIds.has(v.routeId),
    );
    const located = await this.locate(live);
    return {
      stop,
      generatedAt: now.toISOString(),
      arrivals: computeArrivals(visits, located, { now, limit }),
    };
  }

  /** Every stop visit of every active route, keyed by stop id. */
  private async stopVisits(): Promise<Map<string, StopVisit[]>> {
    if (Date.now() - this.loadedAt < VISITS_TTL_MS) return this.visitsByStop;

    const { rows } = await this.db.execute<VisitRow>(sql`
      SELECT rs.route_id, r.type AS route_type, rs.direction, rs.sequence, rs.stop_id,
             s.name AS stop_name, r.total_distance_m,
             (CASE rs.direction WHEN 0 THEN f ELSE 1 - f END) * r.total_distance_m AS along_m
      FROM route_stops rs
      JOIN routes r ON r.id = rs.route_id AND r.is_active AND r.geometry IS NOT NULL
      JOIN stops s ON s.id = rs.stop_id
      CROSS JOIN LATERAL (
        SELECT ST_LineLocatePoint(ST_Transform(r.geometry, ${METRIC_SRID}::int),
                                  ST_Transform(s.location, ${METRIC_SRID}::int)) AS f
      ) x`);

    // The last stop of each route + direction is its terminus and its destination
    const last = new Map<string, VisitRow>();
    for (const row of rows) {
      const key = `${row.route_id}:${row.direction}`;
      if (!last.has(key) || row.sequence > last.get(key)!.sequence) last.set(key, row);
    }

    const byStop = new Map<string, StopVisit[]>();
    for (const row of rows) {
      const terminus = last.get(`${row.route_id}:${row.direction}`)!;
      const visit: StopVisit = {
        routeId: row.route_id,
        routeType: row.route_type,
        direction: row.direction === 1 ? 1 : 0,
        alongM: row.along_m,
        totalM: row.total_distance_m,
        isTerminus: row.sequence === terminus.sequence,
        destination: terminus.stop_name,
      };
      byStop.set(row.stop_id, [...(byStop.get(row.stop_id) ?? []), visit]);
    }
    this.visitsByStop = byStop;
    this.loadedAt = Date.now();
    return byStop;
  }

  /** Matches every vehicle onto its route line in one query. */
  private async locate(vehicles: LiveVehicle[]): Promise<LocatedVehicle[]> {
    if (vehicles.length === 0) return [];
    const { rows } = await this.db.execute<LocationRow>(sql`
      SELECT v.id AS vehicle_id, r.total_distance_m,
             ST_LineLocatePoint(t.line, t.pt) AS fraction,
             ST_Distance(t.line, t.pt) AS off_route_m
      FROM unnest(${sql.param(vehicles.map((v) => v.vehicleId))}::text[],
                  ${sql.param(vehicles.map((v) => v.routeId))}::text[],
                  ${sql.param(vehicles.map((v) => v.lat))}::float8[],
                  ${sql.param(vehicles.map((v) => v.lon))}::float8[]) AS v(id, route_id, lat, lon)
      JOIN routes r ON r.id = v.route_id AND r.geometry IS NOT NULL
      CROSS JOIN LATERAL (
        SELECT ST_Transform(r.geometry, ${METRIC_SRID}::int) AS line,
               ST_Transform(ST_SetSRID(ST_MakePoint(v.lon, v.lat), 4326), ${METRIC_SRID}::int) AS pt
      ) t`);

    const byId = new Map(rows.map((row) => [row.vehicle_id, row]));
    return vehicles.map((v) => {
      const row = byId.get(v.vehicleId);
      return {
        ...v,
        alongM:
          row && v.direction !== null
            ? alongInDirection(row.fraction, row.total_distance_m, v.direction)
            : null,
        offRouteM: row?.off_route_m ?? null,
      };
    });
  }
}
