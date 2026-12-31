import { describe, expect, it } from 'vitest';
import { hourlyCrowding } from './crowding.logic.js';

describe('hourlyCrowding', () => {
  it('returns all 24 hours, empty ones as unknown', () => {
    const hours = hourlyCrowding([{ hour: 8, occupancy: 0.9, samples: 40 }]);
    expect(hours).toHaveLength(24);
    expect(hours.map((h) => h.hour)).toEqual([...Array(24).keys()]);
    expect(hours[3]).toEqual({ hour: 3, occupancy: null, level: 'unknown', samples: 0 });
  });

  it.each([
    [0.2, 'low'],
    [0.5, 'medium'],
    [0.849, 'medium'],
    [0.85, 'high'],
    [1.2, 'high'],
  ] as const)('occupancy %s is %s', (occupancy, level) => {
    expect(hourlyCrowding([{ hour: 8, occupancy, samples: 40 }])[8].level).toBe(level);
  });

  it('rounds occupancy to two decimals', () => {
    expect(hourlyCrowding([{ hour: 17, occupancy: 0.4567, samples: 40 }])[17].occupancy).toBe(0.46);
  });

  it('treats an hour with too few readings as unknown, but reports the count', () => {
    const hours = hourlyCrowding([{ hour: 6, occupancy: 0.9, samples: 29 }], 30);
    expect(hours[6]).toEqual({ hour: 6, occupancy: null, level: 'unknown', samples: 29 });
  });
});
