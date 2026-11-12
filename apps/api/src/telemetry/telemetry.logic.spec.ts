import {
  bearingDeg,
  crowdingLevel,
  distanceM,
  nextHeading,
  validateTelemetry,
} from './telemetry.logic.js';

const now = new Date('2026-11-12T10:00:00Z');
const valid = { trackerId: 'GPS-BU-0101', lat: 52.39, lon: 13.06 };

describe('validateTelemetry', () => {
  it('accepts a minimal message', () => {
    const result = validateTelemetry(valid, now);
    expect(result).toEqual({ ok: true, value: expect.objectContaining(valid) });
  });

  it('accepts a full message and trims the tracker id', () => {
    const result = validateTelemetry(
      {
        ...valid,
        trackerId: '  GPS-BU-0101 ',
        speedKmh: 32.5,
        passengerCount: 41,
        routeId: 'sample-605',
        direction: 1,
        recordedAt: '2026-11-12T09:59:58Z',
      },
      now,
    );
    expect(result.ok && result.value.trackerId).toBe('GPS-BU-0101');
  });

  it('collects every error at once', () => {
    const result = validateTelemetry({ lat: 100, lon: 'x', passengerCount: -1, direction: 2 }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(5);
  });

  it.each([null, [], 'text', 42])('rejects a non-object body (%j)', (body) => {
    expect(validateTelemetry(body, now).ok).toBe(false);
  });

  it('rejects fractional passenger counts and timestamps from the future', () => {
    expect(validateTelemetry({ ...valid, passengerCount: 1.5 }, now).ok).toBe(false);
    expect(validateTelemetry({ ...valid, recordedAt: '2026-11-12T10:05:00Z' }, now).ok).toBe(false);
    expect(validateTelemetry({ ...valid, recordedAt: 'yesterday' }, now).ok).toBe(false);
  });
});

describe('crowdingLevel', () => {
  it.each([
    [0, 80, 'low'],
    [39, 80, 'low'],
    [40, 80, 'medium'],
    [67, 80, 'medium'],
    [68, 80, 'high'],
    [95, 80, 'high'],
    [null, 80, 'unknown'],
    [10, 0, 'unknown'],
  ] as const)('%s of %s passengers → %s', (count, capacity, expected) => {
    expect(crowdingLevel(count, capacity)).toBe(expected);
  });
});

describe('geo helpers', () => {
  const hbf = { lat: 52.3917, lon: 13.0667 };
  const alterMarkt = { lat: 52.3956, lon: 13.0611 };

  it('measures distance in metres', () => {
    expect(distanceM(hbf, alterMarkt)).toBeGreaterThan(550);
    expect(distanceM(hbf, alterMarkt)).toBeLessThan(600);
  });

  it('computes compass bearings', () => {
    expect(bearingDeg({ lat: 52, lon: 13 }, { lat: 53, lon: 13 })).toBeCloseTo(0);
    expect(bearingDeg({ lat: 52, lon: 13 }, { lat: 52, lon: 14 })).toBeCloseTo(90, 0);
    expect(bearingDeg({ lat: 53, lon: 13 }, { lat: 52, lon: 13 })).toBeCloseTo(180);
  });

  it('keeps the previous heading when the vehicle barely moved', () => {
    const previous = { ...hbf, heading: 315 };
    expect(nextHeading(previous, { lat: hbf.lat + 0.00001, lon: hbf.lon })).toBe(315);
    expect(nextHeading(previous, alterMarkt)).toBeGreaterThan(300);
    expect(nextHeading(null, alterMarkt)).toBeNull();
  });
});
