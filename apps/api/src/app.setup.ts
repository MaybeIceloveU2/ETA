import type { INestApplication } from '@nestjs/common';

/** Origins allowed to call the API from a browser, from CORS_ORIGINS (comma-separated). */
export const parseOrigins = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

/**
 * How many reverse proxies stand in front of the API, from TRUST_PROXY. Unset means none: the
 * client address is the connection's own, and an X-Forwarded-For header is ignored, so nobody can
 * fake an address to get round the feedback and login limits.
 */
export function parseTrustProxy(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  if (!/^\d+$/.test(value.trim())) {
    throw new Error(`TRUST_PROXY must be a whole number of proxies, got "${value}"`);
  }
  return Number(value);
}

/**
 * Shared by main.ts and the e2e tests. CORS is off unless CORS_ORIGINS names the web app's
 * origin: with an open CORS policy any website could make its visitors' browsers post JSON here
 * (feedback from thousands of addresses at once). The web app does not need it in dev, where Vite
 * proxies /api on the same origin.
 */
export function setupApp(app: INestApplication) {
  app.setGlobalPrefix('api', { exclude: ['health'] });
  const origins = parseOrigins(process.env.CORS_ORIGINS);
  if (origins.length) app.enableCors({ origin: origins });
  // Behind Caddy (production) req.ip is otherwise Caddy's address, one limit for every visitor
  const hops = parseTrustProxy(process.env.TRUST_PROXY);
  if (hops !== undefined) app.getHttpAdapter().getInstance().set('trust proxy', hops);
}
