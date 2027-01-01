import { describe, expect, it } from 'vitest';
import {
  addressBucket,
  loginFailureKey,
  readCookie,
  sessionKey,
  validateLogin,
} from './auth.logic.js';

describe('validateLogin', () => {
  it('accepts an email and password, normalising the email', () => {
    expect(validateLogin({ email: '  Admin@Example.COM ', password: 'secret123' })).toEqual({
      ok: true,
      value: { email: 'admin@example.com', password: 'secret123' },
    });
  });

  it.each([
    [undefined],
    [null],
    ['text'],
    [{}],
    [{ email: '', password: 'x' }],
    [{ email: 'a@b.c', password: '' }],
    [{ email: 42, password: 'x' }],
    [{ email: 'a@b.c', password: ['x'] }],
    [{ email: `${'a'.repeat(250)}@b.cd`, password: 'x' }],
    [{ email: 'a@b.c', password: 'x'.repeat(201) }],
  ])('rejects %j', (body) => {
    expect(validateLogin(body).ok).toBe(false);
  });

  it('does not trim the password', () => {
    const result = validateLogin({ email: 'a@b.c', password: ' pass ' });
    expect(result.ok && result.value.password).toBe(' pass ');
  });
});

describe('readCookie', () => {
  it('finds one cookie among several', () => {
    expect(readCookie('theme=dark; sid=abc123; other=1', 'sid')).toBe('abc123');
  });

  it('does not match a cookie whose name only ends with the name', () => {
    expect(readCookie('xsid=evil; sid=good', 'sid')).toBe('good');
    expect(readCookie('xsid=evil', 'sid')).toBeUndefined();
  });

  it('decodes %-encoding and survives malformed values', () => {
    expect(readCookie('sid=a%2Bb', 'sid')).toBe('a+b');
    expect(readCookie('sid=%E0%A4%A', 'sid')).toBeUndefined();
  });

  it('keeps "=" inside a value', () => {
    expect(readCookie('sid=abc==', 'sid')).toBe('abc==');
  });

  it.each([undefined, '', 'nonsense', 'sid'])('returns undefined for %j', (header) => {
    expect(readCookie(header, 'sid')).toBeUndefined();
  });
});

describe('addressBucket', () => {
  it.each([
    ['127.0.0.1', '127.0.0.1'],
    ['::ffff:127.0.0.1', '127.0.0.1'],
    ['::FFFF:192.168.1.20', '192.168.1.20'],
    ['2001:db8:85a3:1234:5678:9abc:def0:1', '2001:db8:85a3:1234::/64'],
    ['2001:0db8:0000:0042:0000:8a2e:0370:7334', '2001:db8:0:42::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:DB8:1:2::abcd', '2001:db8:1:2::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['::', '0:0:0:0::/64'],
  ])('%s -> %s', (ip, bucket) => {
    expect(addressBucket(ip)).toBe(bucket);
  });

  it('can cut IPv6 to a /48, and leaves IPv4 alone', () => {
    expect(addressBucket('2001:db8:85a3:1234:5678::1', 48)).toBe('2001:db8:85a3::/48');
    expect(addressBucket('2001:db8::1', 48)).toBe('2001:db8:0::/48');
    expect(addressBucket('::ffff:10.0.0.7', 48)).toBe('10.0.0.7');
  });

  it('puts every address of one /64 in the same bucket', () => {
    expect(addressBucket('2001:db8:1:2:aaaa::1')).toBe(addressBucket('2001:db8:1:2:ffff:1:2:3'));
    expect(addressBucket('2001:db8:1:3::1')).not.toBe(addressBucket('2001:db8:1:2::1'));
  });
});

describe('Redis keys', () => {
  it('stores a hash of the session token, never the token', () => {
    const key = sessionKey('my-secret-token');
    expect(key).toMatch(/^session:[0-9a-f]{64}$/);
    expect(key).not.toContain('my-secret-token');
    expect(sessionKey('my-secret-token')).toBe(key);
    expect(sessionKey('other-token')).not.toBe(key);
  });

  it('counts failed logins per email and address', () => {
    expect(loginFailureKey('a@b.c', '127.0.0.1')).toBe('login-fail:a@b.c:127.0.0.1');
  });
});
