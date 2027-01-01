/**
 * Pure parts of the load test (scripts/load-test.ts): delay counts, percentiles, the pass rule,
 * start offsets and the safety guard. No I/O, so they are unit-tested directly.
 * Why the test works this way: docs/week7-plan.md, section 2.
 */

/** NFR1.1: the map shows a reading within 5 s of the server receiving it. */
export const TARGET_P95_MS = 5_000;
/** Above this share of failed POSTs or missing messages the run fails. */
export const MAX_FAILURE_SHARE = 0.01;
/** Above this the load generator, not the API, is the bottleneck, so the run proves nothing. */
export const MAX_GENERATOR_LAG_MS = 100;

/** Delays are counted in 1 ms buckets up to 60 s; anything slower lands in the last bucket. */
export const DELAY_BUCKETS = 60_001;

export function newDelayCounts(): Uint32Array {
  return new Uint32Array(DELAY_BUCKETS);
}

/** Adds one delay; negative values (clock rounding) count as 0. */
export function recordDelay(counts: Uint32Array, ms: number): void {
  counts[Math.min(Math.max(Math.round(ms), 0), counts.length - 1)]++;
}

export function addCounts(into: Uint32Array, from: Uint32Array): void {
  for (let i = 0; i < from.length; i++) into[i] += from[i];
}

export interface DelaySummary {
  count: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

/** Nearest-rank percentile (p in 0–100) over 1 ms buckets; null when nothing was counted. */
export function percentile(counts: Uint32Array, p: number): number | null {
  let total = 0;
  for (const c of counts) total += c;
  if (total === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * total));
  let seen = 0;
  for (let ms = 0; ms < counts.length; ms++) {
    seen += counts[ms];
    if (seen >= rank) return ms;
  }
  return counts.length - 1;
}

export function summarize(counts: Uint32Array): DelaySummary {
  let count = 0;
  for (const c of counts) count += c;
  return {
    count,
    p50: percentile(counts, 50),
    p95: percentile(counts, 95),
    p99: percentile(counts, 99),
    max: percentile(counts, 100),
  };
}

export type Verdict = 'pass' | 'fail' | 'invalid';

export interface RunFacts {
  /** p95 of viewer receive time minus the server's receivedAt */
  p95Ms: number | null;
  posts: number;
  failedPosts: number;
  /** messages that should have reached viewers (live readings × connected viewers) */
  expectedMessages: number;
  receivedMessages: number;
  /** worst event-loop p99 delay of the load generator's threads */
  generatorLagP99Ms: number;
}

/** Why the run passed, failed or proves nothing; the first reason decides. */
export function verdict(f: RunFacts): { verdict: Verdict; reason: string } {
  if (f.generatorLagP99Ms > MAX_GENERATOR_LAG_MS) {
    return {
      verdict: 'invalid',
      reason: `load generator lagged ${Math.round(f.generatorLagP99Ms)} ms (limit ${MAX_GENERATOR_LAG_MS} ms): use fewer viewers or vehicles`,
    };
  }
  if (f.posts === 0 || f.p95Ms === null) {
    return { verdict: 'fail', reason: 'no reading reached a viewer' };
  }
  if (f.failedPosts > f.posts * MAX_FAILURE_SHARE) {
    return { verdict: 'fail', reason: `${f.failedPosts} of ${f.posts} POSTs failed` };
  }
  const missing = Math.max(0, f.expectedMessages - f.receivedMessages);
  if (missing > f.expectedMessages * MAX_FAILURE_SHARE) {
    return {
      verdict: 'fail',
      reason: `${missing} of ${f.expectedMessages} messages never reached a viewer`,
    };
  }
  if (f.p95Ms > TARGET_P95_MS) {
    return { verdict: 'fail', reason: `p95 ${f.p95Ms} ms is over ${TARGET_P95_MS} ms` };
  }
  return { verdict: 'pass', reason: `p95 ${f.p95Ms} ms is within ${TARGET_P95_MS} ms` };
}

/** Spreads vehicles evenly over one interval, so they do not all send in the same millisecond. */
export function startOffsets(count: number, intervalMs: number): number[] {
  return Array.from({ length: count }, (_, i) => Math.floor((i * intervalMs) / count));
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The load test writes and deletes rows, so it only runs against this machine. */
export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Names of the test vehicles; cleanup deletes everything with this label prefix. */
export const LOAD_LABEL_PREFIX = 'LOAD-';

export function loadVehicle(i: number) {
  const n = String(i + 1).padStart(4, '0');
  return {
    label: `${LOAD_LABEL_PREFIX}${n}`,
    plateNumber: `LOAD ${n}`,
    trackerId: `LOAD-GPS-${n}`,
    capacity: 100,
  };
}
