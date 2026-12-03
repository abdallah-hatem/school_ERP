import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ErrorCode, SETTING_DEFAULTS } from '@school-erp/shared';
import type { Response } from 'express';
import { CodedException } from '../errors/coded.exception';
import { WEBSITE_RATE_LIMITS } from './rate-limit.tokens';
import {
  applicantKey,
  backstopLimits,
  emailKey,
  parseApplicantIp,
  SlidingWindows,
  websiteWindows,
  type WebsiteRateLimits,
  type WebsiteSubmissionSettings,
} from './website-rate-limit.pure';

/**
 * Where the G-22 settings come from: Settings → Recruitment, provided by the recruitment module
 * (common knows no module). Absent (a test app without recruitment): the settings' defaults.
 */
export interface WebsiteLimitSettings {
  submissionSettings(): Promise<WebsiteSubmissionSettings>;
}

/** The G-22 settings' defaults (a test app without recruitment). */
export const DEFAULT_SUBMISSION_SETTINGS: WebsiteSubmissionSettings = {
  perIpPerHour: SETTING_DEFAULTS['recruitment.limits.perIpPerHour'],
  perIpEmailPerHour: SETTING_DEFAULTS['recruitment.limits.perIpEmailPerHour'],
};

/** What a request that passed the website bucket carries: the applicant it was counted as. */
export interface WebsiteRateLimitedRequest {
  /** The applicant's counting key (`applicantKey`), never stored; null for the website's own read. */
  applicantKey?: string | null;
}

/**
 * The `website` bucket's counters (`website-rate-limit.pure.ts`): one instance per API process,
 * shared by `RateLimitGuard` (reads, and a submission's per-IP and total windows, before the body
 * is read) and the submission's upload guard (the IP + email window, once the email is known).
 */
@Injectable()
export class WebsiteRateLimiter {
  private readonly windows = new SlidingWindows();

  constructor(@Inject(WEBSITE_RATE_LIMITS) private readonly limits: WebsiteRateLimits) {}

  /** The current instant. A test fixes it. */
  now(): number {
    return Date.now();
  }

  /**
   * `X-Applicant-Ip` as the counting key: null without the header; 400 `VALIDATION_FAILED`
   * (`params.fields` = the header) when it isn't one IP address. Call only once the key passed.
   */
  applicantOf(raw: string | string[] | undefined): string | null {
    const parsed = parseApplicantIp(raw);
    if (!parsed.ok) throw WebsiteRateLimiter.badApplicantIp();
    return parsed.ip === null ? null : applicantKey(parsed.ip);
  }

  /** The 400 for an `X-Applicant-Ip` that isn't one IP address (or is missing where required). */
  static badApplicantIp(): CodedException {
    return CodedException.withParams(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, {
      fields: 'X-Applicant-Ip',
    });
  }

  /** A read: per applicant, or the website's own count without one. */
  read(applicant: string | null, res?: Response): void {
    this.enforce(this.windows.hit(websiteWindows.read(applicant, this.limits), this.now()), res);
  }

  /** A submission, before its body is read: per applicant IP (twice the setting) and in total. */
  submission(applicant: string, settings: WebsiteSubmissionSettings, res?: Response): void {
    const { perIp } = backstopLimits(settings);
    this.enforce(this.windows.hit(websiteWindows.submission(applicant, perIp, this.limits), this.now()), res);
  }

  /** A submission's IP + email window (twice the setting), once the email is read. No email: not counted. */
  submissionEmail(applicant: string, email: string, settings: WebsiteSubmissionSettings, res?: Response): void {
    const key = emailKey(email);
    if (!key) return;
    const { perIpEmail } = backstopLimits(settings);
    this.enforce(this.windows.hit(websiteWindows.submissionEmail(applicant, key, perIpEmail), this.now()), res);
  }

  /** Over a limit → 429 `TOO_MANY_REQUESTS`, `params.count` = seconds to wait (also `Retry-After`). */
  private enforce(waitSeconds: number | null, res?: Response): void {
    if (waitSeconds === null) return;
    if (res && !res.headersSent) res.setHeader('Retry-After', String(waitSeconds));
    throw CodedException.withParams(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.TOO_MANY_REQUESTS, {
      count: waitSeconds,
    });
  }
}
