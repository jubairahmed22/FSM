import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../config.js';

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the window resets. */
  retryAfter: number;
}

/**
 * Fixed-window counters in Valkey, shared by every API instance. If Valkey is unavailable the
 * limiter fails closed for public endpoints (they reject rather than accept unlimited traffic).
 */
@Injectable()
export class RateLimiter implements OnApplicationShutdown {
  private readonly redis: Redis;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: true,
    });
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const redisKey = `fsm:rl:${key}`;
    try {
      const [[, count], [, ttl]] = (await this.redis
        .multi()
        .incr(redisKey)
        .ttl(redisKey)
        .exec()) as [[null, number], [null, number]];
      if (ttl < 0) await this.redis.expire(redisKey, windowSeconds);
      return { allowed: count <= limit, retryAfter: ttl > 0 ? ttl : windowSeconds };
    } catch {
      return { allowed: false, retryAfter: 60 };
    }
  }

  /** Whether a counter is already over its limit, without counting this request. */
  async exceeded(key: string, limit: number): Promise<boolean> {
    try {
      return Number((await this.redis.get(`fsm:rl:${key}`)) ?? 0) >= limit;
    } catch {
      return true;
    }
  }

  async onApplicationShutdown() {
    this.redis.disconnect();
  }
}

@Global()
@Module({ providers: [RateLimiter], exports: [RateLimiter] })
export class RateLimitModule {}
