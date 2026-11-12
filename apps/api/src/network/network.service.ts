import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { routeStops, routes, stops, vehicles } from '../db/schema.js';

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
