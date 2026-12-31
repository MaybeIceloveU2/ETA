/**
 * Pure ETA logic (UC002): which vehicles will reach a stop, and when. No I/O, so it is
 * unit-tested directly. Distances are metres along the route *in the direction of travel*.
 */
import type { CrowdingLevel, LiveVehicle } from '../telemetry/telemetry.logic.js';

export interface EtaConfig {
  /** Average speed including stops, not cruising speed. Calibrated 23–26 km/h on the simulator. */
  readonly commercialKmh: Readonly<Record<'bus' | 'tram', number>>;
  /** Wait at the terminus before turning round */
  readonly layoverS: number;
  readonly atStopRadiusM: number;
  readonly atStopMaxKmh: number;
  readonly maxOffRouteM: number;
  readonly maxAgeS: number;
  readonly maxEtaS: number;
}

export const ETA_CONFIG: EtaConfig = {
  commercialKmh: { bus: 25, tram: 25 },
  layoverS: 68,
  atStopRadiusM: 30,
  atStopMaxKmh: 3,
  maxOffRouteM: 150,
  maxAgeS: 60,
  maxEtaS: 45 * 60,
};

/** One time a route passes the requested stop, in one direction. */
export interface StopVisit {
  routeId: string;
  routeType: 'bus' | 'tram';
  direction: 0 | 1;
  /** Metres from the first stop of this direction to this stop */
  alongM: number;
  /** Length of the route line */
  totalM: number;
  /** Last stop of this direction: passengers cannot board, so it is never a departure */
  isTerminus: boolean;
  /** Last stop name of this direction */
  destination: string;
}

/** A live vehicle matched onto its route line. */
export type LocatedVehicle = Pick<
  LiveVehicle,
  'vehicleId' | 'label' | 'routeId' | 'direction' | 'speedKmh' | 'crowding' | 'recordedAt'
> & {
  /** Metres from the first stop of its current direction; null when it could not be located */
  alongM: number | null;
  /** Distance from the route line in metres */
  offRouteM: number | null;
};

export type ArrivalStatus = 'at_stop' | 'leaving' | 'approaching' | 'after_turnaround';

export interface Arrival {
  vehicleId: string;
  label: string;
  routeId: string;
  /** Direction when the vehicle serves this stop (opposite of its current one after turnaround) */
  direction: 0 | 1;
  destination: string;
  etaSeconds: number;
  status: ArrivalStatus;
  crowding: CrowdingLevel;
}

/**
 * A route has one geometry, the outbound one. Inbound runs it backwards, so its distance
 * travelled is measured from the far end.
 */
export function alongInDirection(fraction: number, totalM: number, direction: 0 | 1): number {
  return (direction === 0 ? fraction : 1 - fraction) * totalM;
}

/** Next vehicles at a stop, soonest first. `visits` are every visit of that one stop. */
export function computeArrivals(
  visits: StopVisit[],
  vehicles: LocatedVehicle[],
  { now = new Date(), limit = 5 }: { now?: Date; limit?: number } = {},
  config: EtaConfig = ETA_CONFIG,
): Arrival[] {
  // Departures only, in travel order, so the first match is the next visit (rule 8)
  const byRouteDirection = new Map<string, StopVisit[]>();
  for (const visit of [...visits].sort((a, b) => a.alongM - b.alongM)) {
    if (visit.isTerminus) continue;
    const key = `${visit.routeId}:${visit.direction}`;
    byRouteDirection.set(key, [...(byRouteDirection.get(key) ?? []), visit]);
  }

  const arrivals: Arrival[] = [];
  for (const v of vehicles) {
    const ageS = Math.max(0, (now.getTime() - Date.parse(v.recordedAt)) / 1000);
    if (
      v.routeId === null ||
      v.direction === null ||
      v.alongM === null ||
      v.offRouteM === null ||
      !(ageS <= config.maxAgeS) || // also skips an unparseable recordedAt (NaN)
      v.offRouteM > config.maxOffRouteM
    ) {
      continue;
    }
    const x = v.alongM;
    const stopped = v.speedKmh !== null && v.speedKmh < config.atStopMaxKmh;
    const base = { vehicleId: v.vehicleId, label: v.label, routeId: v.routeId };

    // Same direction. The stop area is atStopRadiusM either side of the stop: in it, a vehicle
    // is at the stop when stopped or still before the stop, and leaving once moving past it.
    // Beyond the area after the stop it is no longer listed.
    for (const visit of byRouteDirection.get(`${v.routeId}:${v.direction}`) ?? []) {
      const ahead = visit.alongM - x;
      if (ahead < -config.atStopRadiusM) continue; // passed
      if (ahead <= config.atStopRadiusM) {
        // GPS noise can put a vehicle that just left a few metres before the stop; it then
        // shows "At stop" for one reading rather than a false "Now" for the next round trip
        arrivals.push({
          ...base,
          ...served(visit),
          etaSeconds: 0,
          status: stopped || ahead >= 0 ? 'at_stop' : 'leaving',
          crowding: v.crowding,
        });
        break;
      }
      const speedMs = config.commercialKmh[visit.routeType] / 3.6;
      arrivals.push({
        ...base,
        ...served(visit),
        etaSeconds: Math.max(0, ahead / speedMs - ageS),
        status: 'approaching',
        crowding: v.crowding,
      });
      break;
    }

    // Opposite direction: drive to the terminus, wait, then come back to the stop
    const opposite = v.direction === 0 ? 1 : 0;
    const visit = byRouteDirection.get(`${v.routeId}:${opposite}`)?.[0];
    if (visit) {
      const speedMs = config.commercialKmh[visit.routeType] / 3.6;
      const toTerminusM = Math.max(0, visit.totalM - x);
      const atTerminus = toTerminusM <= config.atStopRadiusM && stopped;
      const eta = atTerminus
        ? config.layoverS / 2 + visit.alongM / speedMs
        : toTerminusM / speedMs + config.layoverS + visit.alongM / speedMs;
      arrivals.push({
        ...base,
        ...served(visit),
        etaSeconds: Math.max(0, eta - ageS),
        status: 'after_turnaround',
        crowding: 'unknown', // everyone leaves at the terminus
      });
    }
  }

  return arrivals
    .map((a) => ({ ...a, etaSeconds: Math.round(a.etaSeconds) }))
    .filter((a) => a.etaSeconds <= config.maxEtaS)
    .sort((a, b) => a.etaSeconds - b.etaSeconds)
    .slice(0, limit);
}

function served(visit: StopVisit) {
  return { direction: visit.direction, destination: visit.destination };
}
