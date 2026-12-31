import { describe, expect, it } from 'vitest';
import {
  categoryWords,
  feedbackPath,
  feedbackTime,
  type AdminRoute,
  apiErrorMessages,
  inFormWords,
  routeDraft,
  routePayload,
  vehiclePayload,
} from './adminApi';

describe('apiErrorMessages', () => {
  it('passes on a list of field problems and a single message', () => {
    expect(
      apiErrorMessages(400, { message: ['label is required', 'capacity is required'] }),
    ).toEqual(['Vehicle name is required', 'Seats and standing places is required']);
    expect(apiErrorMessages(409, { message: 'Another vehicle already has this label' })).toEqual([
      'Another vehicle already has this vehicle name',
    ]);
  });

  it('falls back to the status when the body says nothing useful', () => {
    expect(apiErrorMessages(500, null)).toEqual([
      'The server answered 500. Try again in a moment.',
    ]);
    expect(apiErrorMessages(500, { message: [1, 2] })).toHaveLength(1);
  });
});

describe('inFormWords', () => {
  it.each([
    [
      'capacity must be a whole number from 1 to 400',
      'Seats and standing places must be a whole number from 1 to 400',
    ],
    ['trackerId may only use letters', 'Tracker serial number may only use letters'],
    ['color must look like #1a2b3c', 'Colour must look like #1a2b3c'],
    [
      'Another vehicle already has this trackerId',
      'Another vehicle already has this tracker serial number',
    ],
    ['is_active is not a vehicle field', 'is_active is not a vehicle field'],
    ['Vehicle 123 not found', 'Vehicle 123 not found'],
  ])('%s', (from, to) => {
    expect(inFormWords(from)).toBe(to);
  });
});

describe('vehiclePayload', () => {
  it('turns capacity into a number, and an empty one into null for the API to name', () => {
    const draft = {
      label: 'BUS-150',
      plateNumber: 'P-BU 150',
      trackerId: 'GPS-150',
      capacity: '80',
    };
    expect(vehiclePayload(draft)).toEqual({ ...draft, capacity: 80 });
    expect(vehiclePayload({ ...draft, capacity: ' ' }).capacity).toBeNull();
  });
});

describe('routePayload', () => {
  const tram: AdminRoute = {
    id: 'r96',
    shortName: '96',
    longName: 'Hbf - Campus',
    type: 'tram',
    color: '#E2001A',
    isActive: true,
  };

  it('sends no colour when it was not changed, also when the case differs', () => {
    expect(routePayload(routeDraft(tram), tram)).toEqual({
      shortName: '96',
      longName: 'Hbf - Campus',
    });
  });

  it('sends a changed colour and clears an empty long name', () => {
    expect(routePayload({ shortName: '96', longName: '  ', color: '#00843d' }, tram)).toEqual({
      shortName: '96',
      longName: null,
      color: '#00843d',
    });
  });

  it('does not save the fallback colour for a route without its own', () => {
    const plain = { ...tram, color: null };
    expect(routeDraft(plain).color).toBe('#b8122d');
    expect(routePayload(routeDraft(plain), plain)).not.toHaveProperty('color');
  });
});

describe('feedback helpers', () => {
  it('builds the list path, leaving out empty filters', () => {
    expect(feedbackPath({ status: '', routeId: '' })).toBe('feedback');
    expect(feedbackPath({ status: 'open', routeId: 'r 96' }, 'abc')).toBe(
      'feedback?status=open&routeId=r+96&before=abc',
    );
  });

  it('names categories in the passenger form words', () => {
    expect(categoryWords('bug')).toBe('Problem with this map');
  });

  it('shows the time in Potsdam, also across a date line', () => {
    expect(feedbackTime('2026-12-31T23:30:00Z')).toBe('1 Jan 2027, 00:30');
  });
});
