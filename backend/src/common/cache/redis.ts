import type { RedisOptions } from 'ioredis';

/** Where Redis is: `REDIS_URL` (on Railway: `${{Redis.REDIS_URL}}`). Null: no cache and no queue, everything runs as it did without them. */
export function redisUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = String(env.REDIS_URL ?? '').trim();
  return /^rediss?:\/\/.+/.test(v) ? v : null;
}

/** Railway's private network answers on IPv6 only, which ioredis looks up only when told to take either family. */
export const REDIS_BASE: RedisOptions = { family: 0, connectTimeout: 5000, retryStrategy: (times) => Math.min(times * 500, 10_000) };
