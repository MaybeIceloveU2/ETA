import { describe, expect, it } from 'vitest';
import { parseOrigins, parseTrustProxy } from './app.setup.js';

describe('parseOrigins', () => {
  it('splits, trims and drops empty entries', () => {
    expect(parseOrigins(' https://a.example , https://b.example,, ')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('allows nothing when unset or empty', () => {
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseOrigins('')).toEqual([]);
  });
});

describe('parseTrustProxy', () => {
  it('trusts no proxy when unset or empty', () => {
    expect(parseTrustProxy(undefined)).toBeUndefined();
    expect(parseTrustProxy(' ')).toBeUndefined();
  });

  it('reads a hop count', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
    expect(parseTrustProxy('0')).toBe(0);
  });

  it.each(['true', '-1', '1.5', 'loopback'])('refuses %j instead of guessing', (value) => {
    expect(() => parseTrustProxy(value)).toThrow(/TRUST_PROXY must be a whole number/);
  });
});
