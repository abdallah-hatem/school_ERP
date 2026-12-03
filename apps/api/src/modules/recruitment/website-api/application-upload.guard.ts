import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CodedException } from '../../../common/errors/coded.exception';
import { WebsiteRateLimiter, type WebsiteRateLimitedRequest } from '../../../common/rate-limit';
import { readApplicationUpload, type ApplicationUpload } from './application-upload';
import { WebsiteLimitSettingsSource } from './website-limit-settings';

const UPLOAD = Symbol('applicationUpload');

type UploadRequest = Request & WebsiteRateLimitedRequest & { [UPLOAD]?: ApplicationUpload };

/**
 * Reads the submission's body (`application-upload.ts`) — as a guard, so that:
 * - it runs **after** the global guards: the key (401), then the `website` bucket's per-IP and total
 *   windows (429), before a byte of the body is read (G-9: abuse first);
 * - it runs **before** the interceptors, so the upload streams outside the request's database
 *   transaction (`@Audited` opens one): a slow applicant never holds a connection or hits the
 *   transaction's time limit.
 * Then the IP + email window, now that the email is known (429). The body reaches the handler
 * through `@ApplicationUploadBody()`.
 */
@Injectable()
export class ApplicationUploadGuard implements CanActivate {
  constructor(
    private readonly limiter: WebsiteRateLimiter,
    private readonly limitSettings: WebsiteLimitSettingsSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<UploadRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const applicant = req.applicantKey;
    // The bucket always names the applicant of a submission; without it, refuse rather than count none.
    if (!applicant) throw WebsiteRateLimiter.badApplicantIp();

    let upload: ApplicationUpload;
    try {
      upload = await readApplicationUpload(req);
    } catch (error) {
      // Past the cap the rest of the body is never read: close the connection after the answer.
      if (error instanceof CodedException && error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE && !res.headersSent) {
        res.setHeader('Connection', 'close');
      }
      throw error;
    }
    req[UPLOAD] = upload;

    const email = emailOf(upload.application);
    if (email) this.limiter.submissionEmail(applicant, email, await this.limitSettings.submissionSettings(), res);
    return true;
  }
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
