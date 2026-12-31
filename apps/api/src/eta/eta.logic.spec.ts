import {
  alongInDirection,
  computeArrivals,
  ETA_CONFIG,
  type LocatedVehicle,
  type StopVisit,
} from './eta.logic.js';

const now = new Date('2026-12-31T15:00:00Z');
const secondsAgo = (s: number) => new Date(now.getTime() - s * 1000).toISOString();

// Tram 96, outbound stop positions: Hauptbahnhof 0, Alter Markt 578, Nauener Tor 1536,
// Campus Jungfernsee 4279 (terminus). Inbound positions are measured from the far end.
const TOTAL = 4279;
const visit = (direction: 0 | 1, alongM: number, isTerminus = false): StopVisit => ({
  routeId: 'sample-96',
  routeType: 'tram',
  direction,
  alongM,
  totalM: TOTAL,
  isTerminus,
  destination: direction === 0 ? 'Campus Jungfernsee' : 'Hauptbahnhof',
});
const nauenerTor = [visit(0, 1536), visit(1, TOTAL - 1536)];
const campusJungfernsee = [visit(0, TOTAL, true), visit(1, 0)];

const vehicle = (overrides: Partial<LocatedVehicle> = {}): LocatedVehicle => ({
  vehicleId: 'v1',
  label: 'TRAM-201',
  routeId: 'sample-96',
  direction: 0,
  speedKmh: 30,
  crowding: 'low',
  recordedAt: now.toISOString(),
  alongM: 578,
  offRouteM: 5,
  ...overrides,
});

const arrivals = (visits: StopVisit[], vehicles: LocatedVehicle[]) =>
  computeArrivals(visits, vehicles, { now, limit: 20 });
const outbound = (visits: StopVisit[], vehicles: LocatedVehicle[]) =>
  arrivals(visits, vehicles).filter((a) => a.direction === 0);

describe('computeArrivals', () => {
  it('predicts an approaching vehicle at the average speed (958 m at 25 km/h)', () => {
    expect(outbound(nauenerTor, [vehicle()])).toEqual([
      {
        vehicleId: 'v1',
        label: 'TRAM-201',
        routeId: 'sample-96',
        direction: 0,
        destination: 'Campus Jungfernsee',
        etaSeconds: 138,
        status: 'approaching',
        crowding: 'low',
      },
    ]);
  });

  it('subtracts the age of the reading', () => {
    expect(outbound(nauenerTor, [vehicle({ recordedAt: secondsAgo(10) })])[0].etaSeconds).toBe(128);
  });

  // Stop area: 30 m either side of Nauener Tor (1506–1566 m)
  it.each([
    ['stopped just before the stop', 1530, 0, 'at_stop'],
    ['stopped just after the stop', 1550, 0, 'at_stop'],
    ['moving within 30 m before the stop', 1510, 30, 'at_stop'],
    ['speed unknown before the stop', 1530, null, 'at_stop'],
    ['moving past the stop, inside the area', 1550, 30, 'leaving'],
    ['speed unknown past the stop, inside the area', 1550, null, 'leaving'],
    ['moving 31 m before the stop', 1505, 30, 'approaching'],
  ] as const)('%s → %s', (_, alongM, speedKmh, status) => {
    const [a] = outbound(nauenerTor, [vehicle({ alongM, speedKmh })]);
    expect(a).toMatchObject({ status, ...(status === 'approaching' ? {} : { etaSeconds: 0 }) });
  });

  it('does not list a vehicle that has left the stop area in that direction', () => {
    expect(outbound(nauenerTor, [vehicle({ alongM: 1567, speedKmh: 30 })])).toEqual([]);
  });

  it.each([
    ['a reading older than 60 s', { recordedAt: secondsAgo(61) }],
    ['a vehicle 200 m off the line', { offRouteM: 200 }],
    ['a vehicle without route', { routeId: null }],
    ['a vehicle without direction', { direction: null }],
    ['a vehicle that could not be located', { alongM: null }],
  ])('skips %s', (_, overrides: Partial<LocatedVehicle>) => {
    expect(arrivals(nauenerTor, [vehicle(overrides)])).toEqual([]);
  });

  it('counts a vehicle standing at the terminus for the opposite origin (half layover)', () => {
    const result = arrivals(campusJungfernsee, [vehicle({ alongM: TOTAL, speedKmh: 0 })]);
    expect(result).toEqual([
      expect.objectContaining({
        direction: 1,
        destination: 'Hauptbahnhof',
        etaSeconds: 34,
        status: 'after_turnaround',
        crowding: 'unknown',
      }),
    ]);
  });

  it('never lists the terminus as a departure', () => {
    const result = arrivals(campusJungfernsee, [vehicle({ alongM: 4000 })]);
    expect(result.map((a) => a.status)).toEqual(['after_turnaround']);
  });

  it('predicts through the turnaround: to terminus, full layover, back to the stop', () => {
    // Outbound at 578 m, stop is Nauener Tor inbound: 3701 m + 68 s + 2743 m at 25 km/h
    const result = arrivals(nauenerTor, [vehicle({ recordedAt: secondsAgo(5) })]);
    expect(result.find((a) => a.status === 'after_turnaround')).toMatchObject({
      direction: 1,
      etaSeconds: Math.round((3701 + 2743) / (25 / 3.6) + 68 - 5),
    });
  });

  it('sorts by ETA, drops results beyond 45 min and applies the limit', () => {
    const near = vehicle({ vehicleId: 'near', alongM: 1200 });
    const far = vehicle({ vehicleId: 'far', alongM: 0 });
    const result = arrivals(nauenerTor, [far, near]);
    expect(result.map((a) => `${a.vehicleId}:${a.status}`)).toEqual([
      'near:approaching',
      'far:approaching',
      'near:after_turnaround',
      'far:after_turnaround',
    ]);
    expect(computeArrivals(nauenerTor, [far, near], { now, limit: 1 })).toHaveLength(1);

    const slow = { ...ETA_CONFIG, commercialKmh: { bus: 1, tram: 1 } };
    expect(computeArrivals(nauenerTor, [far], { now }, slow)).toEqual([]);
  });

  it('uses the next visit when a route passes the stop twice in one direction', () => {
    const loop = [visit(0, 500), visit(0, 3000)];
    const result = outbound(loop, [vehicle({ alongM: 1000 })]);
    expect(result).toHaveLength(1);
    expect(result[0].etaSeconds).toBe(Math.round(2000 / (25 / 3.6)));
  });
});

describe('alongInDirection', () => {
  it('measures inbound distance from the far end of the outbound line', () => {
    expect(alongInDirection(0.25, 4000, 0)).toBe(1000);
    expect(alongInDirection(0.25, 4000, 1)).toBe(3000);
  });
});
