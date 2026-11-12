/**
 * Smooth vehicle movement. Updates arrive every few seconds; drawing a vehicle only at those
 * moments makes it jump. Instead each vehicle glides from where it was drawn to the new position
 * over roughly the time between two updates.
 */

export interface Point {
  lat: number;
  lon: number;
}

export interface Track {
  from: Point;
  to: Point;
  startedAt: number;
  durationMs: number;
}

const MIN_DURATION_MS = 300;
const MAX_DURATION_MS = 6_000;
/** Moves longer than this are teleports (e.g. turning at the terminus): don't animate them. */
const MAX_GLIDE_DEGREES = 0.01; // ≈ 1 km

export function positionAt(track: Track, now: number): Point {
  const t =
    track.durationMs <= 0
      ? 1
      : Math.min(1, Math.max(0, (now - track.startedAt) / track.durationMs));
  return {
    lat: track.from.lat + (track.to.lat - track.from.lat) * t,
    lon: track.from.lon + (track.to.lon - track.from.lon) * t,
  };
}

export function isSettled(track: Track, now: number): boolean {
  return now >= track.startedAt + track.durationMs;
}

/** Starts a new glide from wherever the vehicle is drawn right now. */
export function retarget(
  previous: Track | undefined,
  to: Point,
  now: number,
  gapMs: number,
): Track {
  if (!previous) return { from: to, to, startedAt: now, durationMs: 0 };
  const from = positionAt(previous, now);
  const jump = Math.abs(from.lat - to.lat) + Math.abs(from.lon - to.lon);
  const durationMs =
    jump > MAX_GLIDE_DEGREES ? 0 : Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, gapMs));
  return { from, to, startedAt: now, durationMs };
}
