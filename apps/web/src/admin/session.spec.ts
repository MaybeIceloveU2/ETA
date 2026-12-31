import { describe, expect, it } from 'vitest';
import { loginErrorText } from './session';

describe('loginErrorText', () => {
  it('gives one message for a wrong password and an unknown email', () => {
    expect(loginErrorText(401, { message: 'Wrong email or password' })).toBe(
      'Wrong email or password.',
    );
  });

  it("uses the API's lockout message, with a fallback", () => {
    expect(
      loginErrorText(429, { message: 'Too many failed logins. Try again in 15 minutes.' }),
    ).toBe('Too many failed logins. Try again in 15 minutes.');
    expect(loginErrorText(429, null)).toBe('Too many failed logins. Try again later.');
  });

  it('asks for both fields on 400 and names the status otherwise', () => {
    expect(loginErrorText(400, { message: ['email must be …'] })).toBe(
      'Enter your email and password.',
    );
    expect(loginErrorText(503, null)).toBe(
      'Login failed: the server answered 503. Try again in a moment.',
    );
  });
});
