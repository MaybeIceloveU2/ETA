import { describe, expect, it } from 'vitest';
import { pgError } from './fields.js';

describe('pgError', () => {
  it('finds the Postgres error directly or inside a Drizzle wrapper', () => {
    const pg = { code: '23505', constraint: 'vehicles_label_unique' };
    expect(pgError(pg)).toBe(pg);
    expect(pgError(Object.assign(new Error('Failed query'), { cause: pg }))).toBe(pg);
    expect(pgError(new Error('other'))).toEqual({});
    expect(pgError(undefined)).toEqual({});
  });
});
