import { describe, expect, it } from 'vitest';
import { checkRouteChange, checkVehicle, pgError } from './admin.logic.js';

const NEW_BUS = {
  label: 'BUS-150',
  plateNumber: 'P-BU 150',
  capacity: 80,
  trackerId: 'GPS-BU-0150',
};

describe('checkVehicle (create)', () => {
  it('accepts a new vehicle, trims text, leaves isActive to the database default', () => {
    expect(checkVehicle({ ...NEW_BUS, label: '  BUS-150 ' }, false)).toEqual({
      ok: true,
      value: NEW_BUS,
    });
  });

  it('names every missing field', () => {
    const result = checkVehicle({}, false);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toEqual([
      'label is required',
      'plateNumber is required',
      'capacity is required',
      'trackerId is required',
    ]);
  });

  it.each([
    [{ capacity: 0 }, 'capacity must be a whole number from 1 to 400'],
    [{ capacity: 401 }, 'capacity must be a whole number from 1 to 400'],
    [{ capacity: 80.5 }, 'capacity must be a whole number from 1 to 400'],
    [{ capacity: '80' }, 'capacity must be a whole number from 1 to 400'],
    [{ label: '   ' }, 'label must be text of 1-40 characters'],
    [{ label: 'x'.repeat(41) }, 'label must be text of 1-40 characters'],
    [{ plateNumber: 7 }, 'plateNumber must be text of 1-20 characters'],
    [{ trackerId: 'GPS 01' }, 'trackerId may only use letters, digits, ".", "_" and "-"'],
    [{ isActive: 'yes' }, 'isActive must be true or false'],
    [{ is_active: false }, 'is_active is not a vehicle field'],
  ])('refuses %j', (change, message) => {
    const result = checkVehicle({ ...NEW_BUS, ...change }, false);
    expect(!result.ok && result.errors).toEqual([message]);
  });

  it.each([null, [], 'BUS-150', 42])('refuses a body that is not an object: %j', (body) => {
    expect(checkVehicle(body, false)).toEqual({ ok: false, errors: ['send a JSON object'] });
  });

  it('accepts the limits 1 and 400', () => {
    expect(checkVehicle({ ...NEW_BUS, capacity: 1 }, false).ok).toBe(true);
    expect(checkVehicle({ ...NEW_BUS, capacity: 400 }, false).ok).toBe(true);
  });
});

describe('checkVehicle (change)', () => {
  it('accepts a single field', () => {
    expect(checkVehicle({ isActive: false }, true)).toEqual({
      ok: true,
      value: { isActive: false },
    });
  });

  it('refuses an empty change', () => {
    expect(checkVehicle({}, true)).toEqual({
      ok: false,
      errors: ['send at least one field to change'],
    });
  });

  it('still checks the fields it gets', () => {
    expect(checkVehicle({ capacity: -1 }, true).ok).toBe(false);
  });
});

describe('checkRouteChange', () => {
  it('accepts a name, colour and switch, trimming text', () => {
    expect(
      checkRouteChange({
        shortName: ' 96 ',
        longName: 'Hbf - Campus',
        color: '#E2001A',
        isActive: false,
      }),
    ).toEqual({
      ok: true,
      value: { shortName: '96', longName: 'Hbf - Campus', color: '#E2001A', isActive: false },
    });
  });

  it('lets null clear the long name and colour, but not the short name', () => {
    expect(checkRouteChange({ longName: null, color: null })).toEqual({
      ok: true,
      value: { longName: null, color: null },
    });
    expect(checkRouteChange({ shortName: null }).ok).toBe(false);
  });

  it.each([
    [{ color: 'red' }, 'color must look like #1a2b3c'],
    [{ color: '#12345' }, 'color must look like #1a2b3c'],
    [{ color: '#1234567' }, 'color must be text of 1-7 characters'],
    [{ shortName: '' }, 'shortName must be text of 1-20 characters'],
    [{ longName: 'x'.repeat(121) }, 'longName must be text of 1-120 characters'],
    [{ isActive: 0 }, 'isActive must be true or false'],
    [{ type: 'bus' }, 'type is not a route field'],
    [{ geometry: null }, 'geometry is not a route field'],
  ])('refuses %j', (change, message) => {
    const result = checkRouteChange(change);
    expect(!result.ok && result.errors).toEqual([message]);
  });

  it('refuses an empty change', () => {
    expect(checkRouteChange({}).ok).toBe(false);
  });
});

describe('pgError', () => {
  it('finds the Postgres error directly or inside a Drizzle wrapper', () => {
    const pg = { code: '23505', constraint: 'vehicles_label_unique' };
    expect(pgError(pg)).toBe(pg);
    expect(pgError(Object.assign(new Error('Failed query'), { cause: pg }))).toBe(pg);
    expect(pgError(new Error('other'))).toEqual({});
    expect(pgError(undefined)).toEqual({});
  });
});
