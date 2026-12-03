import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { RATE_LIMIT_BUCKETS, type RateLimits } from './rate-limit.pure';
import { RATE_LIMITS, WEBSITE_RATE_LIMITS } from './rate-limit.tokens';
import type { WebsiteRateLimits } from './website-rate-limit.pure';
import { WebsiteRateLimiter } from './website-rate-limit.service';

export { RATE_LIMITS };

@Module({
  providers: [
    {
      provide: RATE_LIMITS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): RateLimits => config.getOrThrow<RateLimits>('rateLimit'),
    },
  ],
  exports: [RATE_LIMITS],
})
export class RateLimitConfigModule {}

/** The `website` bucket's env defaults, when the config has none (a test app). */
const WEBSITE_DEFAULTS: WebsiteRateLimits = { submissionsTotalPerHour: 600, readsPerIpPerMinute: 600 };

/**
 * The `website` bucket's counters (`WebsiteRateLimiter`): one per process, shared by the global
 * `RateLimitGuard` and the website API's submission guard (recruitment imports this module).
 */
@Module({
  providers: [
    {
      provide: WEBSITE_RATE_LIMITS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): WebsiteRateLimits =>
        config.get<WebsiteRateLimits>('websiteRateLimit') ?? WEBSITE_DEFAULTS,
    },
    WebsiteRateLimiter,
  ],
  exports: [WebsiteRateLimiter, WEBSITE_RATE_LIMITS],
})
export class WebsiteRateLimitModule {}

/**
 * The rate limits' counters: one named throttler per bucket, kept in memory — one API process
 * per school (docs/ARCHITECTURE.md → Deployment model); a second replica would need a shared
 * store. `RateLimitGuard` (registered in AppModule after the auth guard) applies them, and sets
 * each request's limit itself (`rateLimitFor`): the numbers here are only the defaults. The
 * `website` bucket (service-key requests) has its own sliding-window counters (`WebsiteRateLimitModule`).
 */
@Module({
  imports: [
    RateLimitConfigModule,
    WebsiteRateLimitModule,
    ThrottlerModule.forRootAsync({
      imports: [RateLimitConfigModule],
      inject: [RATE_LIMITS],
      useFactory: (limits: RateLimits): ThrottlerModuleOptions => ({
        throttlers: RATE_LIMIT_BUCKETS.map((name) => ({
          name,
          ttl: limits.ttlSeconds * 1000,
          limit: limits[name],
        })),
      }),
    }),
  ],
  exports: [ThrottlerModule, RateLimitConfigModule, WebsiteRateLimitModule],
})
export class RateLimitModule {}
