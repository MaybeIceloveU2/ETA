import type { Redis } from 'ioredis';

/**
 * Counts one attempt under `key` and returns the count in the current window, in one atomic step.
 * Count first, then decide: reading the count before acting would let many requests sent at once
 * all pass before any of them is counted. The window starts with the first attempt (EXPIRE NX).
 * Throws if Redis does not answer, so a limiter never fails open.
 */
export async function countInWindow(redis: Redis, key: string, windowS: number): Promise<number> {
  const replies = await redis.multi().incr(key).expire(key, windowS, 'NX').exec();
  const [error, count] = replies?.[0] ?? [new Error('rate limiter: no reply from Redis')];
  if (error) throw error;
  return Number(count);
}
