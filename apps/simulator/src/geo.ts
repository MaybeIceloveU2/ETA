export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle (haversine) distance in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/**
 * A route line that can answer "where am I after driving d metres?" and
 * "how far along the line is this stop?". Coordinates come from GeoJSON, so they are [lon, lat].
 */
export class Polyline {
  readonly points: LatLon[];
  /** cumulative[i] = metres from the first point to points[i] */
  private readonly cumulative: number[];

  constructor(coordinates: Array<[number, number]>) {
    if (coordinates.length < 2) throw new Error('A polyline needs at least two points');
    this.points = coordinates.map(([lon, lat]) => ({ lat, lon }));
    this.cumulative = [0];
    for (let i = 1; i < this.points.length; i++) {
      this.cumulative.push(this.cumulative[i - 1] + distanceM(this.points[i - 1], this.points[i]));
    }
  }

  get length(): number {
    return this.cumulative[this.cumulative.length - 1];
  }

  /** Position after `distance` metres from the start (clamped to the line). */
  pointAt(distance: number): LatLon {
    const d = Math.min(Math.max(distance, 0), this.length);
    // binary search for the segment that contains d
    let lo = 0;
    let hi = this.cumulative.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cumulative[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segment = this.cumulative[hi] - this.cumulative[lo];
    const t = segment === 0 ? 0 : (d - this.cumulative[lo]) / segment;
    const a = this.points[lo];
    const b = this.points[hi];
    return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  }

  /**
   * Distance along the line of the point on it closest to `p`. Uses a flat-earth approximation
   * per segment, which is accurate to centimetres over the few hundred metres between stops.
   */
  project(p: LatLon): number {
    const kx = Math.cos(toRad(p.lat)); // longitude degrees shrink towards the poles
    let best = { gap: Infinity, along: 0 };
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i];
      const dx = (b.lon - a.lon) * kx;
      const dy = b.lat - a.lat;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 === 0
          ? 0
          : Math.min(1, Math.max(0, ((p.lon - a.lon) * kx * dx + (p.lat - a.lat) * dy) / len2));
      const onLine = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
      const gap = distanceM(p, onLine);
      if (gap < best.gap) {
        best = {
          gap,
          along: this.cumulative[i - 1] + t * (this.cumulative[i] - this.cumulative[i - 1]),
        };
      }
    }
    return best.along;
  }
}
