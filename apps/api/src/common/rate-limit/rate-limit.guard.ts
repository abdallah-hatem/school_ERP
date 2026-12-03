import { ExecutionContext, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { ErrorCode } from '@school-erp/shared';
import type { Request, Response } from 'express';
import type { ServiceKeyRequest } from '../decorators/service-key.decorator';
import { CodedException } from '../errors/coded.exception';
import { clientIpOf } from '../security/client-ip';
import { isInternalListener } from '../security/internal-listener';
import { RATE_LIMIT_ROUTE, type RouteRateLimitMeta } from './rate-limit.decorator';
import { RATE_LIMITS, WEBSITE_LIMIT_SETTINGS } from './rate-limit.tokens';
import {
  bucketApplies,
  rateLimitFor,
  rateLimitKey,
  rateLimitTracker,
  retryAfterSeconds,
  type RateLimitBucket,
  type RateLimits,
  type RateLimitSubject,
} from './rate-limit.pure';
import {
  DEFAULT_SUBMISSION_SETTINGS,
  WebsiteRateLimiter,
  type WebsiteLimitSettings,
  type WebsiteRateLimitedRequest,
} from './website-rate-limit.service';

type RequestWithUser = Request & { user?: { id?: string } } & ServiceKeyRequest & WebsiteRateLimitedRequest;

/**
 * The rate limits (`rate-limit.pure.ts`) as a global guard. It runs after `JwtAuthGuard`, so a
 * signed-in caller is counted by user. Over a limit → 429 `TOO_MANY_REQUESTS` in the usual
 * envelope, `params.count` = seconds to wait, plus a `Retry-After-<bucket>` header.
 *
 * A service-key request on the internal listener — its key already passed (`ServiceKeyGuard` runs
 * first) — is counted in the `website` bucket alone (`website-rate-limit.pure.ts`), by the
 * applicant IP the website names in `X-Applicant-Ip`: never in the buckets above, which would
 * count every applicant as the website container's one address. Anywhere else that header means
 * nothing.
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  private readonly trustCloudflare: boolean;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService,
    @Inject(RATE_LIMITS) private readonly limits: RateLimits,
    private readonly website: WebsiteRateLimiter,
    @Optional() @Inject(WEBSITE_LIMIT_SETTINGS) private readonly websiteSettings?: WebsiteLimitSettings,
  ) {
    super(options, storage, reflector);
    this.trustCloudflare = config.get<boolean>('http.trustCloudflare') ?? false;
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<RequestWithUser>();
      if (isInternalListener(req) && req.serviceCaller === 'website') {
        await this.countWebsite(req, context.switchToHttp().getResponse<Response>());
        return true;
      }
    }
    return super.canActivate(context);
  }

  /**
   * The `website` bucket: a read is counted per applicant (or as the website's own); a submission
   * must name its applicant, and is only checked here — per IP and in total, before its body is
   * read. It is counted once its JSON part is read (`ApplicationUploadGuard`).
   */
  private async countWebsite(req: RequestWithUser, res: Response): Promise<void> {
    const applicant = this.website.applicantOf(req.headers['x-applicant-ip']);
    req.applicantKey = applicant;
    if (req.method === 'GET' || req.method === 'HEAD') {
      this.website.read(applicant, res);
      return;
    }
    if (applicant === null) throw WebsiteRateLimiter.badApplicantIp();
    const settings = this.websiteSettings
      ? await this.websiteSettings.submissionSettings()
      : DEFAULT_SUBMISSION_SETTINGS;
    this.website.checkSubmission(applicant, settings, res);
  }

  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const bucket = props.throttler.name as RateLimitBucket;
    const route = this.reflector.getAllAndOverride<RouteRateLimitMeta | undefined>(RATE_LIMIT_ROUTE, [
      props.context.getHandler(),
      props.context.getClass(),
    ]);
    if (!bucketApplies(bucket, route?.bucket)) return true;
    const req = props.context.switchToHttp().getRequest<RequestWithUser>();
    const subject: RateLimitSubject = route?.subject?.(req) ?? null;
    return super.handleRequest({
      ...props,
      limit: rateLimitFor(bucket, this.limits, Boolean(req.user?.id)),
      getTracker: () =>
        rateLimitTracker(bucket, {
          userId: req.user?.id,
          ip: clientIpOf(req, { trustCloudflare: this.trustCloudflare }),
          subject,
        }),
      generateKey: (_context, tracker) => rateLimitKey(bucket, tracker),
    });
  }

  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw CodedException.withParams(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.TOO_MANY_REQUESTS, {
      count: retryAfterSeconds(detail.timeToBlockExpire),
    });
  }
}
