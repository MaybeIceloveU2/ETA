/**
 * Pure telemetry logic: validation, crowding level, heading. No I/O, so it is unit-tested directly.
 */

/** Message a vehicle device (GPS tracker + passenger counter) sends — UC005. */
export interface TelemetryInput {
  trackerId: string;
  lat: number;
  lon: number;
  speedKmh?: number;
  passengerCount?: number;
  routeId?: string;
  direction?: 0 | 1;
  /** When the device took the reading (ISO 8601). Defaults to the time the server received it. */
  recordedAt?: string;
}

export type CrowdingLevel = 'low' | 'medium' | 'high' | 'unknown';

/** What the passenger app sees for one vehicle — stored in Redis and pushed over WebSocket. */
export interface LiveVehicle {
  vehicleId: string;
  label: string;
  capacity: number;
  lat: number;
  lon: number;
  speedKmh: number | null;
  /** Degrees clockwise from north, or null when the vehicle has not moved yet. */
  heading: number | null;
  passengerCount: number | null;
  /** passengerCount / capacity, 0–1 (can exceed 1 when overcrowded). */
  occupancy: number | null;
  crowding: CrowdingLevel;
  routeId: string | null;
  direction: 0 | 1 | null;
  recordedAt: string;
  receivedAt: string;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const MAX_CLOCK_SKEW_MS = 60_000;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Validates an untrusted request body. Collects every problem instead of stopping at the first. */
export function validateTelemetry(
  body: unknown,
  now = new Date(),
): ValidationResult<TelemetryInput> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, errors: ['body must be a JSON object'] };
  }
  const b = body as Record<string, unknown>;
  const errors: string[] = [];

  if (typeof b.trackerId !== 'string' || b.trackerId.trim() === '' || b.trackerId.length > 64) {
    errors.push('trackerId must be a non-empty string (max 64 chars)');
  }
  if (!isFiniteNumber(b.lat) || Math.abs(b.lat) > 90) errors.push('lat must be between -90 and 90');
  if (!isFiniteNumber(b.lon) || Math.abs(b.lon) > 180) {
    errors.push('lon must be between -180 and 180');
  }
  if (
    b.speedKmh !== undefined &&
    (!isFiniteNumber(b.speedKmh) || b.speedKmh < 0 || b.speedKmh > 200)
  ) {
    errors.push('speedKmh must be between 0 and 200');
  }
  if (
    b.passengerCount !== undefined &&
    (!Number.isInteger(b.passengerCount) ||
      (b.passengerCount as number) < 0 ||
      (b.passengerCount as number) > 1000)
  ) {
    errors.push('passengerCount must be an integer between 0 and 1000');
  }
  if (b.routeId !== undefined && (typeof b.routeId !== 'string' || b.routeId === '')) {
    errors.push('routeId must be a non-empty string');
  }
  if (b.direction !== undefined && b.direction !== 0 && b.direction !== 1) {
    errors.push('direction must be 0 or 1');
  }
  if (b.recordedAt !== undefined) {
    const t = typeof b.recordedAt === 'string' ? Date.parse(b.recordedAt) : NaN;
    if (Number.isNaN(t)) errors.push('recordedAt must be an ISO 8601 timestamp');
    else if (t - now.getTime() > MAX_CLOCK_SKEW_MS) errors.push('recordedAt is in the future');
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      trackerId: (b.trackerId as string).trim(),
      lat: b.lat as number,
      lon: b.lon as number,
      speedKmh: b.speedKmh as number | undefined,
      passengerCount: b.passengerCount as number | undefined,
      routeId: b.routeId as string | undefined,
      direction: b.direction as 0 | 1 | undefined,
      recordedAt: b.recordedAt as string | undefined,
    },
  };
}

/**
 * Crowding thresholds (UC003): below half full there are usually free seats, above ~85 % people
 * are standing close together. Values are a starting point, documented so they can be tuned.
 */
export const CROWDING_THRESHOLDS = { medium: 0.5, high: 0.85 } as const;

export function crowdingLevel(
  passengerCount: number | null | undefined,
  capacity: number,
): CrowdingLevel {
  if (passengerCount == null || capacity <= 0) return 'unknown';
  return levelForRatio(passengerCount / capacity);
}

/** Level for an occupancy ratio, e.g. 0.6 → medium. Shared with crowding history. */
export function levelForRatio(ratio: number): CrowdingLevel {
  if (ratio >= CROWDING_THRESHOLDS.high) return 'high';
  if (ratio >= CROWDING_THRESHOLDS.medium) return 'medium';
  return 'low';
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Initial bearing from a to b, in degrees clockwise from north (0–360). */
export function bearingDeg(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** GPS jitters when a vehicle stands still — only update the heading after a real move. */
const MIN_MOVE_FOR_HEADING_M = 3;

export function nextHeading(
  previous: Pick<LiveVehicle, 'lat' | 'lon' | 'heading'> | null,
  current: { lat: number; lon: number },
): number | null {
  if (!previous) return null;
  if (distanceM(previous, current) < MIN_MOVE_FOR_HEADING_M) return previous.heading;
  return Math.round(bearingDeg(previous, current));
}
