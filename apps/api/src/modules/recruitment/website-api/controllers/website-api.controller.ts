import {
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  SUBMISSION_ID_HEADER,
  websiteJobsQuerySchema,
  type ApplicationReceived,
  type WebsiteJobDetail,
  type WebsiteJobsPage,
  type WebsiteSchoolProfile,
} from '@school-erp/shared';
import { ServiceKey } from '../../../../common/decorators/service-key.decorator';
import { SchemaPipe } from '../../../../common/pipes/schema.pipe';
import { Audited } from '../../../../core/audit';
import { ApplicationUploadBody, ApplicationUploadGuard } from '../application-upload.guard';
import type { ApplicationUpload } from '../application-upload';
import { LogoHeadersInterceptor } from '../logo-headers.interceptor';
import { WebsiteApiService, type WebsiteLogo } from '../services/website-api.service';

/**
 * The careers website's internal API v1 (spec → The internal API contract; docs/ARCHITECTURE.md →
 * Public website and the internal service API). Every route is `@ServiceKey('website')`: it exists
 * only on the internal listener (`INTERNAL_PORT`) — on the public one it is the 404 of a route that
 * doesn't exist — and only with the website's key. Each request is counted in the `website`
 * rate-limit bucket by the applicant IP the website forwards (`X-Applicant-Ip`). Reads aren't
 * audited (§9); the submission is, with the website as the actor and no IP or device.
 */
@Controller('internal/website/v1')
export class WebsiteApiController {
  constructor(private readonly website: WebsiteApiService) {}

  @Get('school')
  @ServiceKey('website')
  school(): Promise<WebsiteSchoolProfile> {
    return this.website.school();
  }

  /**
   * The logo as PNG; `ETag` and `X-Logo-Version` name its version (`LogoHeadersInterceptor`). This
   * URL's bytes change with the logo, so it is revalidated every time; the website keeps the bytes
   * under the version's own address (`/school-logo-<version>.png`). 404 without a logo.
   */
  @Get('school/logo')
  @ServiceKey('website')
  @Header('Cache-Control', 'private, no-cache')
  @Header('X-Content-Type-Options', 'nosniff')
  @UseInterceptors(LogoHeadersInterceptor)
  logo(): Promise<WebsiteLogo> {
    return this.website.logo();
  }

  /** `?page&limit` (≤ 50, default 20). */
  @Get('jobs')
  @ServiceKey('website')
  jobs(
    @Query(new SchemaPipe(websiteJobsQuerySchema)) query: { page: number; limit: number },
  ): Promise<WebsiteJobsPage> {
    return this.website.openJobs(query.page, query.limit);
  }

  @Get('jobs/:publicId')
  @ServiceKey('website')
  job(@Param('publicId') publicId: string): Promise<WebsiteJobDetail> {
    return this.website.job(publicId);
  }

  /**
   * Multipart: `application` (JSON) then `cv`. 201 `{ received: true }` for a new application and
   * for a duplicate alike (G-9), and for a repeat of a stored submission (`Idempotency-Key`, G-26). The body is read by `ApplicationUploadGuard`, after the rate limits
   * and outside the request's transaction.
   */
  @Post('jobs/:publicId/applications')
  @ServiceKey('website')
  @Audited('recruitment.application.submit', 'recruitment.application.applied_again')
  @UseGuards(ApplicationUploadGuard)
  submit(
    @Param('publicId') publicId: string,
    @ApplicationUploadBody() upload: ApplicationUpload,
    @Headers(SUBMISSION_ID_HEADER) submissionId: string | string[] | undefined,
  ): Promise<ApplicationReceived> {
    return this.website.submit(publicId, upload, submissionId);
  }
}
