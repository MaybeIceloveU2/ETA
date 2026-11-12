import { Polyline, type LatLon } from './geo.js';
import { exchangePassengers } from './passengers.js';
import { between, type Rng } from './random.js';

export interface SimRoute {
  id: string;
  type: 'bus' | 'tram';
  /** Outbound geometry as GeoJSON coordinates ([lon, lat]) */
  coordinates: Array<[number, number]>;
  /** Ordered stops per direction ("0" outbound, "1" inbound) */
  stops: Record<'0' | '1', LatLon[]>;
}

export interface SimDevice {
  trackerId: string;
  label: string;
  capacity: number;
}

export interface Telemetry {
  trackerId: string;
  lat: number;
  lon: number;
  speedKmh: number;
  passengerCount: number;
  routeId: string;
  direction: 0 | 1;
  recordedAt: string;
}

/** Typical urban speeds (km/h): cruising between stops, not average including stops. */
const CRUISE_KMH = { bus: 32, tram: 38 } as const;
const ACCEL_MS2 = 1.0;
const BRAKE_MS2 = 1.2;
const DWELL_S: [number, number] = [12, 30];
const TERMINUS_DWELL_S: [number, number] = [45, 90];

type Phase = { kind: 'driving' } | { kind: 'dwelling'; remainingS: number };

/**
 * One simulated vehicle shuttling back and forth on a route:
 * accelerate → cruise → brake → stop → passengers change → repeat, then turn at the terminus.
 */
export class SimVehicle {
  readonly line: Polyline;
  /** Stop positions in metres along the *outbound* line, per direction in travel order */
  private readonly stopsAlong: Record<0 | 1, number[]>;

  direction: 0 | 1;
  /** Metres travelled in the current direction (0 = first stop of this direction) */
  traveledM: number;
  speedMs = 0;
  passengers = 0;
  nextStopIndex = 1;
  private phase: Phase;
  private readonly cruiseMs: number;

  constructor(
    readonly device: SimDevice,
    readonly route: SimRoute,
    private readonly rng: Rng,
    /** Some vehicles are simply busier than others (school run, event, ...) */
    private readonly popularity = between(rng, 0.6, 1.5),
    start: { direction?: 0 | 1; fraction?: number } = {},
  ) {
    this.line = new Polyline(route.coordinates);
    const outbound = route.stops['0'].map((s) => this.line.project(s));
    const inboundStops =
      route.stops['1'].length > 0 ? route.stops['1'] : [...route.stops['0']].reverse();
    // Inbound runs the line backwards, so measure inbound stops from the far end
    const inbound = inboundStops.map((s) => this.line.length - this.line.project(s));
    this.stopsAlong = {
      0: ensureEnds(outbound, this.line.length),
      1: ensureEnds(inbound, this.line.length),
    };

    this.cruiseMs = (CRUISE_KMH[route.type] * between(rng, 0.85, 1.1)) / 3.6;
    this.direction = start.direction ?? 0;
    this.traveledM = (start.fraction ?? 0) * this.line.length;
    this.nextStopIndex = this.stops.findIndex((d) => d > this.traveledM + 1);
    if (this.nextStopIndex < 0) this.nextStopIndex = this.stops.length - 1;
    // Start near the typical mid-route load, so crowding colours vary from the first minute
    this.passengers = Math.min(
      device.capacity,
      Math.round(device.capacity * between(rng, 0.1, 0.6) * popularity),
    );
    this.phase = { kind: 'driving' };
  }

  private get stops(): number[] {
    return this.stopsAlong[this.direction];
  }

  get isDwelling(): boolean {
    return this.phase.kind === 'dwelling';
  }

  get position(): LatLon {
    const alongOutbound = this.direction === 0 ? this.traveledM : this.line.length - this.traveledM;
    return this.line.pointAt(alongOutbound);
  }

  /** Advance the simulation by `dtS` seconds. `demand` is the network-wide 0–1 busyness. */
  step(dtS: number, demand: number): void {
    let remaining = dtS;
    // Sub-steps of at most 1 s keep braking accurate even with a high --speed multiplier
    while (remaining > 1e-9) {
      const dt = Math.min(1, remaining);
      remaining -= dt;
      this.subStep(dt, demand);
    }
  }

  private subStep(dt: number, demand: number) {
    if (this.phase.kind === 'dwelling') {
      this.phase.remainingS -= dt;
      if (this.phase.remainingS <= 0) this.depart();
      return;
    }

    const target = this.stops[this.nextStopIndex];
    const gap = target - this.traveledM;
    const brakingDistance = (this.speedMs * this.speedMs) / (2 * BRAKE_MS2);

    if (gap <= brakingDistance + 0.5) this.speedMs = Math.max(1.5, this.speedMs - BRAKE_MS2 * dt);
    else this.speedMs = Math.min(this.cruiseMs, this.speedMs + ACCEL_MS2 * dt);

    const move = this.speedMs * dt;
    if (move >= gap) {
      this.traveledM = target;
      this.arrive(demand);
    } else {
      this.traveledM += move;
    }
  }

  private arrive(demand: number) {
    this.speedMs = 0;
    const isTerminus = this.nextStopIndex >= this.stops.length - 1;
    this.passengers = exchangePassengers(
      {
        load: this.passengers,
        capacity: this.device.capacity,
        demand: Math.min(1, demand * this.popularity),
        isTerminus,
        isOrigin: this.nextStopIndex === 0,
      },
      this.rng,
    );
    const [min, max] = isTerminus ? TERMINUS_DWELL_S : DWELL_S;
    this.phase = { kind: 'dwelling', remainingS: between(this.rng, min, max) };
  }

  private depart() {
    this.phase = { kind: 'driving' };
    if (this.nextStopIndex >= this.stops.length - 1) {
      // Turn around at the terminus; boarding at the new origin happens before leaving
      this.direction = this.direction === 0 ? 1 : 0;
      this.traveledM = 0;
      this.nextStopIndex = 1;
      this.passengers = exchangePassengers(
        {
          load: 0,
          capacity: this.device.capacity,
          demand: 0.6 * this.popularity,
          isTerminus: false,
          isOrigin: true,
        },
        this.rng,
      );
    } else {
      this.nextStopIndex++;
    }
  }

  telemetry(now = new Date()): Telemetry {
    const { lat, lon } = this.position;
    return {
      trackerId: this.device.trackerId,
      lat: round(lat, 6),
      lon: round(lon, 6),
      speedKmh: round(this.speedMs * 3.6, 1),
      passengerCount: this.passengers,
      routeId: this.route.id,
      direction: this.direction,
      recordedAt: now.toISOString(),
    };
  }
}

/** Makes sure the first stop is at 0 and the last at the end of the line, sorted. */
function ensureEnds(along: number[], length: number): number[] {
  const sorted = [...along].sort((a, b) => a - b);
  if (sorted.length === 0 || sorted[0] > 1) sorted.unshift(0);
  else sorted[0] = 0;
  if (sorted[sorted.length - 1] < length - 1) sorted.push(length);
  else sorted[sorted.length - 1] = length;
  return sorted;
}

function round(value: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
