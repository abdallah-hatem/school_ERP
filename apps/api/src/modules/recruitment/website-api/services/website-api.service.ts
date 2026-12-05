import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  appIconVersion,
  ErrorCode,
  isJobPublicId,
  type ApplicationReceived,
  type WebsiteJobDetail,
  type WebsiteJobsPage,
  type WebsiteSchoolProfile,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { fromIsoDate } from '../../../../common/utils/dates.util';
import { FileStorageService, SettingsService } from '../../../../core/settings';
import { ApplicationIntakeService } from '../../applications/services/application-intake.service';
import { JobsService } from '../../jobs/services/jobs.service';
import type { ApplicationUpload } from '../application-upload';
import { WebsiteApiRepository } from '../repositories/website-api.repository';
import { jobDetail, jobSummary, parseSubmissionId, schoolProfile } from '../website-api.pure';
import { logoAsPng } from '../website-logo';

/** The settings `GET /school` reads, in one query. */
const PROFILE_KEYS = [
  'school.nameEn',
  'school.nameAr',
  'school.defaultLanguage',
  'school.logoUrl',
  'school.addressEn',
  'school.addressAr',
  'recruitment.careersIntro.en',
  'recruitment.careersIntro.ar',
  'recruitment.privacyNotice.en',
  'recruitment.privacyNotice.ar',
  'recruitment.privacyNotice.version',
  'recruitment.retention.months',
  'recruitment.captcha.enabled',
  'recruitment.limits.perIpPerHour',
  'recruitment.limits.perIpEmailPerHour',
] as const;

/** The logo as the website gets it: PNG bytes and the version they are. */
export interface WebsiteLogo {
  png: Buffer;
  version: string;
}

const jobNotFound = () => new CodedException(HttpStatus.NOT_FOUND, ErrorCode.JOB_NOT_FOUND);

/**
 * The careers website's internal API v1 (spec → The internal API contract; plan T9): what the
 * website may read — the school profile and logo, the open jobs, one job's page — and the one write,
 * a submission, handed to the intake service. Answers are built key by key from the contract
 * (`website-api.pure.ts`), never from a whole row. The clock is `JobsService.now()` (the school's,
 * fixed by tests), the same one intake checks a submission against.
 */
@Injectable()
export class WebsiteApiService {
  private readonly logger = new Logger(WebsiteApiService.name);
  /**
   * The last logo converted, by its version — the PNG, or null when it couldn't be drawn: either way
   * converting runs once per logo, never on every read.
   */
  private logoCache: { version: string; png: Buffer | null } | null = null;

  constructor(
    private readonly repository: WebsiteApiRepository,
    private readonly settings: SettingsService,
    private readonly files: FileStorageService,
    private readonly jobs: JobsService,
    private readonly intake: ApplicationIntakeService,
  ) {}

  /** `GET /school`. */
  async school(): Promise<WebsiteSchoolProfile> {
    const v = await this.settings.getValues(PROFILE_KEYS);
    return schoolProfile({
      nameEn: v['school.nameEn'],
      nameAr: v['school.nameAr'],
      defaultLanguage: v['school.defaultLanguage'],
      logoUrl: v['school.logoUrl'],
      addressEn: v['school.addressEn'],
      addressAr: v['school.addressAr'],
      careersIntroEn: v['recruitment.careersIntro.en'],
      careersIntroAr: v['recruitment.careersIntro.ar'],
      privacyNoticeEn: v['recruitment.privacyNotice.en'],
      privacyNoticeAr: v['recruitment.privacyNotice.ar'],
      privacyNoticeVersion: v['recruitment.privacyNotice.version'],
      retentionMonths: v['recruitment.retention.months'],
      captchaEnabled: v['recruitment.captcha.enabled'],
      perIpPerHour: v['recruitment.limits.perIpPerHour'],
      perIpEmailPerHour: v['recruitment.limits.perIpEmailPerHour'],
    });
  }

  /**
   * `GET /school/logo`: the current logo as a PNG of at most 1024 px (`logoAsPng`), or 404 without
   * one, when its file is gone, or when it can't be drawn (remembered for that logo).
   */
  async logo(): Promise<WebsiteLogo> {
    const logoUrl = (await this.settings.getValues(['school.logoUrl']))['school.logoUrl'];
    if (!logoUrl) throw new NotFoundException();
    const version = appIconVersion(logoUrl);
    if (this.logoCache?.version !== version) {
      const bytes = await this.files.readUrl(logoUrl);
      // A missing file isn't remembered: it may be a moment before a new upload lands.
      if (!bytes) throw new NotFoundException();
      // not reported: a logo that can't be drawn (a broken upload) answers 404, like a missing one.
      const png = await logoAsPng(bytes, logoUrl).catch((e: unknown) => {
        this.logger.warn(`logo ${version} can't be drawn: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      });
      this.logoCache = { version, png };
    }
    const { png } = this.logoCache;
    if (!png) throw new NotFoundException();
    return { png, version };
  }

  /** `GET /jobs`: the jobs open and accepting today on the school's clock, newest published first. */
  async openJobs(page: number, limit: number): Promise<WebsiteJobsPage> {
    const { rows, total } = await this.repository.openJobsPage(fromIsoDate(this.jobs.today()), page, limit);
    return {
      items: rows.flatMap((row) => {
        const item = jobSummary(row);
        return item ? [item] : [];
      }),
      total,
      page,
      limit,
    };
  }

  /** `GET /jobs/:publicId`: 404 `JOB_NOT_FOUND`, the same body, for every job the website may not name (G-11). */
  async job(publicId: string): Promise<WebsiteJobDetail> {
    const detail = await this.visibleJob(publicId);
    if (!detail) throw jobNotFound();
    return detail;
  }

  /**
   * `POST /jobs/:publicId/applications`, after the rate limits (the guards): through the intake
   * service, which checks in G-9's order — the job (404, 409), the fields, notice and CV (400 / 413),
   * then duplicates — and answers a new application and a duplicate alike. A body whose JSON part is
   * missing, not JSON or too large is refused as `application` — after the same job checks, so it
   * can't be told apart from any other invalid field.
   */
  async submit(publicId: string, upload: ApplicationUpload, submissionIdHeader?: string | string[]): Promise<ApplicationReceived> {
    const submissionId = parseSubmissionId(submissionIdHeader);
    if (submissionId === false) {
      throw CodedException.withParams(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, { fields: 'Idempotency-Key' });
    }
    if (upload.applicationProblem) {
      const detail = await this.visibleJob(publicId);
      if (!detail) throw jobNotFound();
      if (detail.status !== 'OPEN') throw new CodedException(HttpStatus.CONFLICT, ErrorCode.JOB_CLOSED);
      throw CodedException.withParams(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, {
        fields: upload.cv ? 'application' : 'application,cv',
      });
    }
    return this.intake.submit({ publicId, application: upload.application, cv: upload.cv, submissionId });
  }

  /** The job's page as the website may see it now, or null (unknown, draft, archived, closed > 30 days). */
  private async visibleJob(publicId: string): Promise<WebsiteJobDetail | null> {
    if (!isJobPublicId(publicId)) return null;
    const row = await this.repository.jobByPublicId(publicId);
    return row ? jobDetail(row, this.jobs.now()) : null;
  }
}
