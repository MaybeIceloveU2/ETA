import {
  isInside,
  parseBoundingBox,
  pickRepresentativeTrips,
  POTSDAM_BBOX,
  toCssColor,
  toLineStringWkt,
  toTransitMode,
  type TripStats,
} from './gtfs.utils.js';

describe('toTransitMode', () => {
  it.each([
    ['0', 'tram'],
    ['900', 'tram'],
    ['3', 'bus'],
    ['700', 'bus'],
    ['2', null], // rail
    ['109', null], // suburban railway (S-Bahn)
  ])('maps route_type %s to %s', (input, expected) => {
    expect(toTransitMode(input)).toBe(expected);
  });
});

describe('bounding box', () => {
  it('contains Potsdam Hauptbahnhof but not Berlin Alexanderplatz', () => {
    expect(isInside(52.3917, 13.0667, POTSDAM_BBOX)).toBe(true);
    expect(isInside(52.5219, 13.4132, POTSDAM_BBOX)).toBe(false);
  });

  it('parses a valid bbox string', () => {
    expect(parseBoundingBox('52.3,12.9,52.5,13.2')).toEqual({
      minLat: 52.3,
      minLon: 12.9,
      maxLat: 52.5,
      maxLon: 13.2,
    });
  });

  it('rejects malformed input', () => {
    expect(() => parseBoundingBox('1,2,3')).toThrow();
    expect(() => parseBoundingBox('52.5,13.2,52.3,12.9')).toThrow();
  });
});

describe('toLineStringWkt', () => {
  it('uses lon/lat order', () => {
    expect(
      toLineStringWkt([
        { lat: 1, lon: 2 },
        { lat: 3, lon: 4 },
      ]),
    ).toBe('LINESTRING(2 1, 4 3)');
  });

  it('returns null for fewer than two points', () => {
    expect(toLineStringWkt([{ lat: 1, lon: 2 }])).toBeNull();
  });
});

describe('toCssColor', () => {
  it('normalises valid colours and rejects invalid ones', () => {
    expect(toCssColor('BE1414')).toBe('#be1414');
    expect(toCssColor('')).toBeNull();
    expect(toCssColor('red')).toBeNull();
  });
});

describe('pickRepresentativeTrips', () => {
  const trips = new Map<string, TripStats>([
    ['short', { routeId: 'R1', direction: 0, stopCount: 5, stopsInArea: 5 }],
    ['long', { routeId: 'R1', direction: 0, stopCount: 9, stopsInArea: 8 }],
    ['inbound', { routeId: 'R1', direction: 1, stopCount: 7, stopsInArea: 7 }],
    ['mostlyOutside', { routeId: 'R2', direction: 0, stopCount: 20, stopsInArea: 3 }],
  ]);

  it('keeps the longest in-area trip per route and direction', () => {
    const picked = pickRepresentativeTrips(trips);
    expect(picked.get('R1:0')).toBe('long');
    expect(picked.get('R1:1')).toBe('inbound');
  });

  it('drops routes that mostly run outside the area', () => {
    expect(pickRepresentativeTrips(trips).has('R2:0')).toBe(false);
  });
});
