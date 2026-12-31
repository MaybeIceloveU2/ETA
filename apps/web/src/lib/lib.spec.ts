import { parseThemeChoice, resolveTheme } from './theme';
import { weatherLook } from './weather';
import { describe, expect, it } from 'vitest';
import type { LiveVehicle, Route } from '../types';
import {
  arrivalText,
  badgeTextColor,
  crowdingSummary,
  destination,
  isSignalLost,
  localHour,
  movement,
  secondsAgo,
  secondsLeft,
} from './format';
import { isSettled, positionAt, retarget } from './motion';

const route: Route = {
  id: 'r',
  shortName: '96',
  longName: 'A - B',
  type: 'tram',
  color: '#e2001a',
  startPoint: 'Hauptbahnhof',
  endPoint: 'Campus Jungfernsee',
  totalDistanceM: 4000,
  geometry: null,
};

const vehicle = (patch: Partial<LiveVehicle> = {}): LiveVehicle => ({
  vehicleId: 'v',
  label: 'TRAM-1',
  capacity: 100,
  lat: 52.4,
  lon: 13.06,
  speedKmh: 30,
  heading: 0,
  passengerCount: 10,
  occupancy: 0.1,
  crowding: 'low',
  routeId: 'r',
  direction: 0,
  recordedAt: '2026-11-12T10:00:00.000Z',
  receivedAt: '2026-11-12T10:00:00.000Z',
  ...patch,
});
const t0 = Date.parse('2026-11-12T10:00:00.000Z');

describe('format', () => {
  it('shows the destination for each direction', () => {
    expect(destination(vehicle(), route)).toBe('Campus Jungfernsee');
    expect(destination(vehicle({ direction: 1 }), route)).toBe('Hauptbahnhof');
    expect(destination(vehicle(), undefined)).toBe('Not in service');
  });

  it('describes movement and lost signals', () => {
    expect(movement(vehicle(), t0)).toBe('30 km/h');
    expect(movement(vehicle({ speedKmh: 0 }), t0)).toBe('At a stop');
    expect(isSignalLost(vehicle(), t0 + 31_000)).toBe(true);
    expect(movement(vehicle(), t0 + 31_000)).toBe('Signal lost');
  });

  it('formats relative times', () => {
    expect(secondsAgo(null, t0)).toBe('waiting for data');
    expect(secondsAgo('2026-11-12T10:00:00.000Z', t0 + 500)).toBe('just now');
    expect(secondsAgo('2026-11-12T10:00:00.000Z', t0 + 12_000)).toBe('12 s ago');
    expect(secondsAgo('2026-11-12T10:00:00.000Z', t0 + 180_000)).toBe('3 min ago');
  });

  it('words arrival times like a departure board', () => {
    expect(arrivalText('at_stop', 0)).toBe('At stop');
    expect(arrivalText('leaving', 0)).toBe('Leaving');
    expect(arrivalText('approaching', 44)).toBe('Now');
    expect(arrivalText('approaching', 45)).toBe('1 min');
    expect(arrivalText('approaching', 138)).toBe('2 min');
    expect(arrivalText('after_turnaround', 20)).toBe('about 1 min');
    expect(arrivalText('after_turnaround', 700)).toBe('about 12 min');
  });

  it('counts down from when the answer arrived, never below zero', () => {
    expect(secondsLeft(138, t0, t0 + 10_000)).toBe(128);
    expect(secondsLeft(5, t0, t0 + 10_000)).toBe(0);
  });

  it('picks a readable text colour for line badges', () => {
    expect(badgeTextColor('#e2001a')).toBe('#ffffff');
    expect(badgeTextColor('#ffd100')).toBe('#14213d');
    expect(badgeTextColor(null)).toBe('#ffffff');
  });
});

describe('motion', () => {
  const a = { lat: 52.4, lon: 13.06 };
  const b = { lat: 52.401, lon: 13.061 };

  it('places a new vehicle without animating', () => {
    const track = retarget(undefined, a, 0, 3000);
    expect(positionAt(track, 0)).toEqual(a);
    expect(isSettled(track, 0)).toBe(true);
  });

  it('glides between updates', () => {
    const track = retarget(retarget(undefined, a, 0, 3000), b, 1000, 3000);
    const mid = positionAt(track, 2500);
    expect(mid.lat).toBeCloseTo((a.lat + b.lat) / 2, 6);
    expect(positionAt(track, 9999)).toEqual(b);
  });

  it('continues from the drawn position when a new update arrives mid-glide', () => {
    const first = retarget(retarget(undefined, a, 0, 2000), b, 0, 2000);
    const second = retarget(first, a, 1000, 2000);
    expect(second.from.lat).toBeCloseTo((a.lat + b.lat) / 2, 6);
  });

  it('jumps instead of gliding across long distances', () => {
    const far = { lat: 52.5, lon: 13.2 };
    const track = retarget(retarget(undefined, a, 0, 3000), far, 0, 3000);
    expect(track.durationMs).toBe(0);
  });
});

describe('theme', () => {
  it('follows the system setting on auto', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
  });

  it('keeps a choice the user made', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('reads unknown or missing saved values as auto', () => {
    expect(parseThemeChoice(null)).toBe('auto');
    expect(parseThemeChoice('sepia')).toBe('auto');
    expect(parseThemeChoice('dark')).toBe('dark');
    expect(parseThemeChoice('weather')).toBe('weather');
  });

  it('uses the weather theme only in weather mode, once it is known', () => {
    expect(resolveTheme('weather', false, 'dark')).toBe('dark');
    expect(resolveTheme('weather', true, undefined)).toBe('dark');
    expect(resolveTheme('auto', false, 'dark')).toBe('light');
  });
});

describe('weatherLook', () => {
  it.each([
    [0, true, 'light', 'none', 'Clear'],
    [0, false, 'dark', 'none', 'Clear, night'],
    [3, true, 'light', 'fog', 'Cloudy'],
    [45, true, 'light', 'fog', 'Fog'],
    [73, true, 'light', 'snow', 'Snow'],
    [86, false, 'dark', 'snow', 'Snow, night'],
    [80, false, 'dark', 'none', 'Rain, night'],
    [2, true, 'light', 'none', 'Partly cloudy'],
  ] as const)('code %i, day %s: %s theme, %s', (code, isDay, theme, effect, label) => {
    expect(weatherLook(code, isDay)).toEqual({ theme, effect, label });
  });
});

describe('crowding history text', () => {
  const empty = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    occupancy: null as number | null,
    level: 'unknown' as 'low' | 'medium' | 'high' | 'unknown',
    samples: 0,
  }));
  const withData = empty.map((h) =>
    h.hour === 8
      ? { ...h, occupancy: 0.9, level: 'high' as const, samples: 50 }
      : h.hour === 14
        ? { ...h, occupancy: 0.3, level: 'low' as const, samples: 50 }
        : h,
  );

  it('says when there is no history at all', () => {
    expect(crowdingSummary(empty, 8)).toBe('No history yet. It builds up as vehicles report.');
  });

  it('describes the current hour and the busiest one', () => {
    expect(crowdingSummary(withData, 14)).toBe(
      'Usually plenty of seats at this hour. Busiest around 08:00.',
    );
  });

  it('says when the current hour has no data yet', () => {
    expect(crowdingSummary(withData, 3)).toBe(
      'No history for this hour yet. Busiest around 08:00.',
    );
  });

  it('reads the hour in the given time zone, summer time included', () => {
    expect(localHour(Date.UTC(2026, 0, 15, 12, 0), 'Europe/Berlin')).toBe(13);
    expect(localHour(Date.UTC(2026, 6, 15, 12, 0), 'Europe/Berlin')).toBe(14);
  });
});
