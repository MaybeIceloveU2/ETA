import { assignVehicles } from './assign.js';
import { distanceM, Polyline } from './geo.js';
import { demandFactor, exchangePassengers } from './passengers.js';
import { seededRng } from './random.js';
import { SimVehicle, type SimRoute } from './vehicle.js';

// Sample tram 96, first four stops (Hbf → Nauener Tor)
const coords: Array<[number, number]> = [
  [13.0667, 52.3917],
  [13.0611, 52.3956],
  [13.0574, 52.3981],
  [13.0585, 52.4033],
];
const stops = coords.map(([lon, lat]) => ({ lat, lon }));
const route: SimRoute = {
  id: 'r1',
  type: 'tram',
  coordinates: coords,
  stops: { '0': stops, '1': [...stops].reverse() },
};
const device = { trackerId: 'T1', label: 'TRAM-1', capacity: 100 };

describe('Polyline', () => {
  const line = new Polyline(coords);

  it('measures its length as the sum of its segments', () => {
    const expected =
      distanceM(stops[0], stops[1]) + distanceM(stops[1], stops[2]) + distanceM(stops[2], stops[3]);
    expect(line.length).toBeCloseTo(expected, 6);
    expect(line.length).toBeGreaterThan(1450);
    expect(line.length).toBeLessThan(1600);
  });

  it('returns the ends and clamps outside values', () => {
    expect(line.pointAt(0)).toEqual(stops[0]);
    expect(line.pointAt(line.length)).toEqual(stops[3]);
    expect(line.pointAt(-50)).toEqual(stops[0]);
    expect(line.pointAt(1e9)).toEqual(stops[3]);
  });

  it('projects a point back to its distance along the line', () => {
    for (const d of [0, 123, 600, 1000, line.length]) {
      expect(line.project(line.pointAt(d))).toBeCloseTo(d, 0);
    }
  });

  it('projects an off-line point onto the nearest segment', () => {
    const nearSecondStop = { lat: stops[1].lat + 0.0002, lon: stops[1].lon + 0.0002 };
    expect(line.project(nearSecondStop)).toBeCloseTo(distanceM(stops[0], stops[1]), -2);
  });
});

describe('seededRng', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const values = Array.from({ length: 1000 }, () => a());
    expect(values.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => b()));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
  });
});

describe('passengers', () => {
  it('has commuter peaks and quiet nights', () => {
    expect(demandFactor(8)).toBeGreaterThan(0.9);
    expect(demandFactor(17)).toBeGreaterThan(0.9);
    expect(demandFactor(3)).toBeLessThan(0.3);
  });

  it('never exceeds capacity and empties at the terminus', () => {
    const rng = seededRng(1);
    for (let i = 0; i < 500; i++) {
      const load = Math.floor(rng() * 100);
      const after = exchangePassengers(
        { load, capacity: 100, demand: 1, isTerminus: false, isOrigin: i % 2 === 0 },
        rng,
      );
      expect(after).toBeGreaterThanOrEqual(0);
      expect(after).toBeLessThanOrEqual(100);
    }
    expect(
      exchangePassengers(
        { load: 80, capacity: 100, demand: 1, isTerminus: true, isOrigin: false },
        rng,
      ),
    ).toBe(0);
  });
});

describe('SimVehicle', () => {
  it('drives forward, stops at every stop, and turns around at the end', () => {
    const v = new SimVehicle(device, route, seededRng(7), 1);
    const seen = new Set<string>();
    let dwellings = 0;
    let wasDwelling = false;
    let turned = false;

    for (let t = 0; t < 1200; t++) {
      v.step(1, 0.8);
      seen.add(`${v.direction}`);
      if (v.isDwelling && !wasDwelling) dwellings++;
      wasDwelling = v.isDwelling;
      if (v.direction === 1) turned = true;
      expect(v.passengers).toBeLessThanOrEqual(device.capacity);
      expect(v.speedMs * 3.6).toBeLessThanOrEqual(45);
    }

    expect(turned).toBe(true);
    expect(dwellings).toBeGreaterThanOrEqual(3); // 3 stops after the origin outbound
  });

  it('stays on the route line', () => {
    const v = new SimVehicle(device, route, seededRng(3), 1);
    for (let t = 0; t < 600; t += 5) {
      v.step(5, 0.5);
      const p = v.position;
      expect(distanceM(p, v.line.pointAt(v.line.project(p)))).toBeLessThan(1);
    }
  });

  it('gives the same result for big and small time steps', () => {
    const a = new SimVehicle(device, route, seededRng(9), 1);
    const b = new SimVehicle(device, route, seededRng(9), 1);
    a.step(60, 0.5);
    for (let i = 0; i < 60; i++) b.step(1, 0.5);
    expect(a.traveledM).toBeCloseTo(b.traveledM, 6);
  });

  it('can start part-way along the inbound direction', () => {
    const v = new SimVehicle(device, route, seededRng(1), 1, { direction: 1, fraction: 0.5 });
    expect(v.direction).toBe(1);
    expect(v.traveledM).toBeCloseTo(v.line.length / 2);
    const t = v.telemetry(new Date('2026-11-12T10:00:00Z'));
    expect(t).toMatchObject({
      trackerId: 'T1',
      routeId: 'r1',
      direction: 1,
      recordedAt: '2026-11-12T10:00:00.000Z',
    });
  });
});

describe('assignVehicles', () => {
  const bus: SimRoute = { ...route, id: 'bus', type: 'bus' };
  const devices = [
    { trackerId: 'a', label: 'TRAM-1', capacity: 1 },
    { trackerId: 'b', label: 'TRAM-2', capacity: 1 },
    { trackerId: 'c', label: 'BUS-1', capacity: 1 },
  ];

  it('matches vehicles to routes of their mode and spreads them out', () => {
    const result = assignVehicles(devices, [route, bus]);
    expect(result.map((a) => a.route.id)).toEqual(['r1', 'r1', 'bus']);
    expect(result[0]).toMatchObject({ direction: 0, fraction: 0 });
    expect(result[1]).toMatchObject({ direction: 1, fraction: 0 }); // other end of the round trip
  });

  it('falls back to the other mode when a mode has no routes', () => {
    expect(assignVehicles(devices, [bus]).every((a) => a.route.id === 'bus')).toBe(true);
  });
});
