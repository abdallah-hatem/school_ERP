import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ErrorCode } from '@school-erp/shared';
import type { Request, Response } from 'express';
import { CodedException } from '../../../common/errors/coded.exception';
import { WebsiteRateLimiter, type WebsiteRateLimitedRequest } from '../../../common/rate-limit';
import { readApplicationUpload, type ApplicationUpload } from './application-upload';
import { WebsiteLimitSettingsSource } from './website-limit-settings';

const UPLOAD = Symbol('applicationUpload');

type UploadRequest = Request & WebsiteRateLimitedRequest & { [UPLOAD]?: ApplicationUpload };

/** At most this many submissions are read at once (each may hold up to 5 MB + 64 KB in memory). */
export const MAX_SUBMISSIONS_IN_FLIGHT = 10;
/** What a 503 `SERVICE_BUSY` tells the website to wait, in seconds. */
export const SERVICE_BUSY_RETRY_SECONDS = 5;

/**
 * Reads the submission's body (`application-upload.ts`) — as a guard, so that:
 * - it runs **after** the global guards: the key (401), then the `website` bucket's look at the
 *   per-IP and total windows (429) — before a byte of the body is read (G-9: abuse first);
 * - it runs **before** the interceptors, so the upload streams outside the request's database
 *   transaction (`@Audited` opens one): a slow applicant never holds a connection or hits the
 *   transaction's time limit.
 *
 * At most `MAX_SUBMISSIONS_IN_FLIGHT` are read at once; one more → 503 `SERVICE_BUSY` with
 * `Retry-After`. Once the JSON part is read, the submission is counted in all its windows together
 * (per IP, per IP + email, total — 429 counts nothing); its place in the total is given back when
 * the answer is anything but a 201 (only stored applications use up the total). A body that can't be
 * read (over the cap, cut off) counts in the per-IP window only. The body reaches the handler
 * through `@ApplicationUploadBody()`.
 */
@Injectable()
export class ApplicationUploadGuard implements CanActivate {
  private inFlight = 0;

  constructor(
    private readonly limiter: WebsiteRateLimiter,
    private readonly limitSettings: WebsiteLimitSettingsSource,
  ) {}

  /** Submissions being handled right now (tests). */
  submissionsInFlight(): number {
    return this.inFlight;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<UploadRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const applicant = req.applicantKey;
    // The bucket always names the applicant of a submission; without it, refuse rather than count none.
    if (!applicant) throw WebsiteRateLimiter.badApplicantIp();

    if (this.inFlight >= MAX_SUBMISSIONS_IN_FLIGHT) {
      if (!res.headersSent) res.setHeader('Retry-After', String(SERVICE_BUSY_RETRY_SECONDS));
      throw new CodedException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCode.SERVICE_BUSY);
    }
    this.inFlight++;
    // Until the answer is sent or the connection is gone, whichever comes first.
    afterResponse(res, () => this.inFlight--);

    const settings = await this.limitSettings.submissionSettings();
    let upload: ApplicationUpload;
    try {
      upload = await readApplicationUpload(req);
    } catch (error) {
      this.limiter.countUnreadSubmission(applicant, settings);
      // Past the cap the rest of the body is never read: close the connection after the answer.
      if (error instanceof CodedException && error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE && !res.headersSent) {
        res.setHeader('Connection', 'close');
      }
      throw error;
    }
    req[UPLOAD] = upload;

    const { refundTotal } = this.limiter.countSubmission(applicant, emailOf(upload.application), settings, res);
    afterResponse(res, () => {
      if (res.statusCode !== HttpStatus.CREATED || !res.writableFinished) refundTotal();
    });
    return true;
  }
}

/** Runs `fn` once, when the response finished or its connection closed (whichever comes first). */
function afterResponse(res: Response, fn: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    fn();
  };
  res.once('finish', once);
  res.once('close', once);
}

/** The email the JSON part names, if it names one (checked properly by intake later). */
function emailOf(application: unknown): string | null {
  if (typeof application !== 'object' || application === null) return null;
  const email = (application as { email?: unknown }).email;
  return typeof email === 'string' ? email : null;
}

/** The body `ApplicationUploadGuard` read (it must guard the handler). */
export const ApplicationUploadBody = createParamDecorator((_data: unknown, context: ExecutionContext): ApplicationUpload => {
  const upload = context.switchToHttp().getRequest<UploadRequest>()[UPLOAD];
  if (!upload) throw new Error('ApplicationUploadBody: the handler is not guarded by ApplicationUploadGuard');
  return upload;
});
