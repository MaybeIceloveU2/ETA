/**
 * Pure auth logic: input checks, cookie parsing, Redis keys. No I/O, so it is unit-tested directly.
 * Why sessions in Redis behind an HttpOnly cookie, and not JWT: docs/week5-plan.md, section 2.
 */
import { createHash } from 'node:crypto';

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_S = 8 * 60 * 60; // one working day; log in again after that
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_S = 15 * 60;

export type Role = 'admin' | 'passenger';

/** What Redis keeps per session. The token itself is never stored, only its hash. */
export interface SessionUser {
  userId: string;
  email: string;
  role: Role;
}

export interface LoginInput {
  email: string;
  password: string;
}

export type LoginValidation = { ok: true; value: LoginInput } | { ok: false; errors: string[] };

/** Emails are compared case-insensitively: "Admin@Example.com" is the same account. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function validateLogin(body: unknown): LoginValidation {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof b.email !== 'string' || b.email.trim() === '' || b.email.length > 254) {
    errors.push('email must be a non-empty string of at most 254 characters');
  }
  if (typeof b.password !== 'string' || b.password === '' || b.password.length > 200) {
    errors.push('password must be a non-empty string of at most 200 characters');
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { email: normalizeEmail(b.email as string), password: b.password as string },
  };
}

/** One cookie's value from a Cookie header, or undefined. Express does not parse cookies itself. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined; // malformed %-encoding: treat as no cookie
    }
  }
  return undefined;
}

/** Redis key for a session. Hashed, so a leaked Redis dump does not hand out live sessions. */
export const sessionKey = (token: string) =>
  `session:${createHash('sha256').update(token).digest('hex')}`;

/** Failed logins are counted per account and address, so one attacker cannot lock out everyone. */
export const loginFailureKey = (email: string, ip: string) => `login-fail:${email}:${ip}`;
