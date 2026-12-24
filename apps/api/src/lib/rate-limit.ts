import type { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
}

export interface RateLimiter {
  consume(key: string, maxRequests: number, windowSeconds: number): Promise<RateLimitResult>;
}

const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

export class RedisRateLimiter implements RateLimiter {
  constructor(private readonly redis: Redis) {}

  async consume(key: string, maxRequests: number, windowSeconds: number): Promise<RateLimitResult> {
    const redisKey = `whrep:rl:${key}`;
    const [rawCount, rawTtl] = (await this.redis.eval(
      RATE_LIMIT_LUA,
      1,
      redisKey,
      String(windowSeconds),
    )) as [number, number];
    const count = Number(rawCount);
    const ttl = Math.max(1, Number(rawTtl));
    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      resetSeconds: ttl,
    };
  }
}

export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  async consume(key: string, maxRequests: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= now) {
      this.buckets.set(key, { count: 1, resetAtMs: now + windowSeconds * 1000 });
      return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetSeconds: windowSeconds };
    }
    existing.count += 1;
    return {
      allowed: existing.count <= maxRequests,
      remaining: Math.max(0, maxRequests - existing.count),
      resetSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
    };
  }
}
