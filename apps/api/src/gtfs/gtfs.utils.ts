/**
 * Pure helpers for the GTFS importer (no I/O, so they are easy to unit-test).
 * GTFS reference: https://gtfs.org/schedule/reference/
 */

export type TransitMode = 'bus' | 'tram';

export interface BoundingBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

/** Rough bounding box around Potsdam city. */
export const POTSDAM_BBOX: BoundingBox = {
  minLat: 52.33,
  minLon: 12.95,
  maxLat: 52.46,
  maxLon: 13.17,
};

/**
 * Maps a GTFS route_type to the modes this system supports.
 * Handles both basic types (0 = tram, 3 = bus) and the extended
 * types used by VBB (700–799 = bus services, 900–999 = tram services).
 */
export function toTransitMode(routeType: string | number): TransitMode | null {
  const type = Number(routeType);
  if (type === 0 || (type >= 900 && type <= 999)) return 'tram';
  if (type === 3 || (type >= 700 && type <= 799)) return 'bus';
  return null;
}

export function isInside(lat: number, lon: number, box: BoundingBox): boolean {
  return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}

/** Parses "minLat,minLon,maxLat,maxLon". */
export function parseBoundingBox(value: string): BoundingBox {
  const parts = value.split(',').map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) {
    throw new Error(`Invalid bbox "${value}". Expected minLat,minLon,maxLat,maxLon`);
  }
  const [minLat, minLon, maxLat, maxLon] = parts;
  if (minLat >= maxLat || minLon >= maxLon) {
    throw new Error(`Invalid bbox "${value}": min values must be smaller than max values`);
  }
  return { minLat, minLon, maxLat, maxLon };
}

/** Builds a WKT LineString (PostGIS uses lon/lat order). Needs at least two points. */
export function toLineStringWkt(points: Array<{ lat: number; lon: number }>): string | null {
  if (points.length < 2) return null;
  return `LINESTRING(${points.map((p) => `${p.lon} ${p.lat}`).join(', ')})`;
}

/** Normalises a GTFS hex colour ("FF0000") to CSS ("#ff0000"). */
export function toCssColor(gtfsColor: string | undefined): string | null {
  if (!gtfsColor || !/^[0-9a-fA-F]{6}$/.test(gtfsColor)) return null;
  return `#${gtfsColor.toLowerCase()}`;
}

export interface TripStats {
  routeId: string;
  direction: number;
  stopCount: number;
  stopsInArea: number;
}

/**
 * Picks one representative trip per (route, direction): the one that visits the most stops,
 * considering only trips where at least `minShareInArea` of their stops lie in the area.
 * Returns a map of `${routeId}:${direction}` → tripId.
 */
export function pickRepresentativeTrips(
  trips: Map<string, TripStats>,
  minShareInArea = 0.5,
): Map<string, string> {
  const best = new Map<string, { tripId: string; stopCount: number }>();

  for (const [tripId, stats] of trips) {
    if (stats.stopCount < 2) continue;
    if (stats.stopsInArea / stats.stopCount < minShareInArea) continue;

    const key = `${stats.routeId}:${stats.direction}`;
    const current = best.get(key);
    if (!current || stats.stopCount > current.stopCount) {
      best.set(key, { tripId, stopCount: stats.stopCount });
    }
  }

  return new Map([...best].map(([key, value]) => [key, value.tripId]));
}
