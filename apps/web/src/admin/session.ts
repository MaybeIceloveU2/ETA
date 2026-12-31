/**
 * Talks to /api/auth. The session lives in an HttpOnly cookie that this code never sees: the
 * browser sends it by itself. That needs the admin and the API on one origin (the Vite proxy in
 * dev, a reverse proxy in production), because the cookie is SameSite=Strict and Path=/api.
 */

export type Role = 'admin' | 'passenger';

export interface Session {
  email: string;
  role: Role;
}

export type LoginResult = { ok: true; session: Session } | { ok: false; message: string };

export const OFFLINE_TEXT = "Can't reach the server. Check your connection and try again.";

/** What to tell the person after a refused login. The API's own message wins for a lockout. */
export function loginErrorText(status: number, body: unknown): string {
  const message = (body as { message?: unknown } | null)?.message;
  if (status === 401) return 'Wrong email or password.';
  if (status === 429) {
    return typeof message === 'string' ? message : 'Too many failed logins. Try again later.';
  }
  if (status === 400) return 'Enter your email and password.';
  return `Login failed: the server answered ${status}. Try again in a moment.`;
}

/** Who is logged in, or null. Throws when the server cannot be reached or fails. */
export async function fetchSession(): Promise<Session | null> {
  const response = await fetch('/api/auth/me');
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`/api/auth/me answered ${response.status}`);
  return (await response.json()) as Session;
}

export async function logIn(email: string, password: string): Promise<LoginResult> {
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      return { ok: false, message: loginErrorText(response.status, body) };
    }
    const session = await fetchSession();
    return session ? { ok: true, session } : { ok: false, message: OFFLINE_TEXT };
  } catch {
    return { ok: false, message: OFFLINE_TEXT };
  }
}

export const LOGOUT_FAILED_TEXT = "Couldn't log out: you are still logged in. Try again.";

/** Ends the session on the server. Throws unless the server confirmed it. */
export async function logOut(): Promise<void> {
  // JSON body: the API refuses anything else, so another site cannot log you out with a form
  const response = await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) throw new Error(`/api/auth/logout answered ${response.status}`);
}
