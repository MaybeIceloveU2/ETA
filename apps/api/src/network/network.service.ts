import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { routeStops, routes, stops, vehicles } from '../db/schema.js';
import {
  hourlyCrowding,
  LOCAL_TIMEZONE,
  MIN_SAMPLES_PER_HOUR,
  type HourCrowding,
  type HourRow,
} from './crowding.logic.js';

/** GeoJSON LineString as returned by PostGIS ST_AsGeoJSON. */
export interface LineStringGeoJson {
  type: 'LineString';
  coordinates: Array<[lon: number, lat: number]>;
}

export interface RouteSummary {
  id: string;
  shortName: string;
  longName: string | null;
  type: 'bus' | 'tram';
  color: string | null;
  startPoint: string | null;
  endPoint: string | null;
  totalDistanceM: number | null;
  geometry: LineStringGeoJson | null;
}

export interface RouteStop {
  sequence: number;
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export interface RouteDetail extends RouteSummary {
  /** Ordered stops per direction: key "0" = outbound, "1" = inbound */
  stops: Record<'0' | '1', RouteStop[]>;
}

export interface CrowdingHistory {
  routeId: string;
  /** null: both directions together */
  direction: 0 | 1 | null;
  days: number;
  timezone: string;
  minSamples: number;
  hours: HourCrowding[];
}

export interface NearbyStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  distanceM: number;
}

const routeColumns = {
  id: routes.id,
  shortName: routes.shortName,
  longName: routes.longName,
  type: routes.type,
  color: routes.color,
  startPoint: routes.startPoint,
  endPoint: routes.endPoint,
  totalDistanceM: routes.totalDistanceM,
  geometry: sql<LineStringGeoJson | null>`ST_AsGeoJSON(${routes.geometry})::json`,
};

/** Read-only queries over the transit network (routes, stops, fleet). */
@Injectable()
export class NetworkService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  listRoutes(): Promise<RouteSummary[]> {
    return this.db
      .select(routeColumns)
      .from(routes)
      .where(eq(routes.isActive, true))
      .orderBy(routes.type, routes.shortName);
  }

  /** Typical occupancy per hour of the day over the last `days`, from gps_logs (UC003). */
  async crowdingHistory(
    routeId: string,
    direction: 0 | 1 | undefined,
    days: number,
  ): Promise<CrowdingHistory> {
    const [route] = await this.db
      .select({ id: routes.id })
      .from(routes)
      .where(eq(routes.id, routeId));
    if (!route) throw new NotFoundException(`Route ${routeId} not found`);

    // shortcut: every reading counts once, so vehicles waiting at a stop weigh a little more;
    // weight by distance or by trip if real data shows that matters
    const { rows } = await this.db.execute<HourRow>(sql`
      SELECT extract(hour FROM g.recorded_at AT TIME ZONE ${LOCAL_TIMEZONE})::int AS hour,
             avg(g.passenger_count::float8 / v.capacity) AS occupancy,
             count(*)::int AS samples
      FROM gps_logs g
      JOIN vehicles v ON v.id = g.vehicle_id
      WHERE g.route_id = ${routeId}
        AND g.passenger_count IS NOT NULL
        AND v.capacity > 0
        AND g.recorded_at >= now() - make_interval(days => ${days}::int)
        AND (${direction ?? null}::smallint IS NULL OR g.direction = ${direction ?? null}::smallint)
      GROUP BY 1
    `);

    return {
      routeId,
      direction: direction ?? null,
      days,
      timezone: LOCAL_TIMEZONE,
      minSamples: MIN_SAMPLES_PER_HOUR,
      hours: hourlyCrowding(rows),
    };
  }

  async getRoute(id: string): Promise<RouteDetail> {
    const [route] = await this.db.select(routeColumns).from(routes).where(eq(routes.id, id));
    if (!route) throw new NotFoundException(`Route ${id} not found`);

    const rows = await this.db
      .select({
        direction: routeStops.direction,
        sequence: routeStops.sequence,
        id: stops.id,
        name: stops.name,
        lat: stops.lat,
        lon: stops.lon,
      })
      .from(routeStops)
      .innerJoin(stops, eq(stops.id, routeStops.stopId))
      .where(eq(routeStops.routeId, id))
      .orderBy(asc(routeStops.direction), asc(routeStops.sequence));

    const byDirection: RouteDetail['stops'] = { '0': [], '1': [] };
    for (const { direction, ...stop } of rows) {
      byDirection[direction === 1 ? '1' : '0'].push(stop);
    }
    return { ...route, stops: byDirection };
  }

  /** Every stop served by at least one active route — used to draw stops on the map. */
  listStops(): Promise<Array<Omit<NearbyStop, 'distanceM'>>> {
    return this.db
      .selectDistinct({ id: stops.id, name: stops.name, lat: stops.lat, lon: stops.lon })
      .from(stops)
      .innerJoin(routeStops, eq(routeStops.stopId, stops.id))
      .orderBy(stops.name);
  }

  /**
   * Closest stops to a point. `<->` is PostGIS's index-assisted KNN operator, so this stays
   * fast with thousands of stops; the exact distance is then measured in metres on the sphere.
   */
  async nearestStops(lat: number, lon: number, limit: number): Promise<NearbyStop[]> {
    const here = sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)`;
    return this.db
      .select({
        id: stops.id,
        name: stops.name,
        lat: stops.lat,
        lon: stops.lon,
        distanceM: sql<number>`round(ST_Distance(${stops.location}::geography, ${here}::geography))::int`,
      })
      .from(stops)
      .orderBy(sql`${stops.location} <-> ${here}`)
      .limit(limit);
  }

  /** Public fleet list — no tracker serials. */
  listVehicles() {
    return this.db
      .select({
        id: vehicles.id,
        label: vehicles.label,
        capacity: vehicles.capacity,
        isActive: vehicles.isActive,
      })
      .from(vehicles)
      .orderBy(vehicles.label);
  }
}
