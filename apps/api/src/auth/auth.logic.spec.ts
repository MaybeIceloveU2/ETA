import { describe, expect, it } from 'vitest';
import { loginFailureKey, readCookie, sessionKey, validateLogin } from './auth.logic.js';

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
