import 'server-only';
import { WEBSITE_APPLICATION_UPLOAD } from '@school-erp/shared';
import { readWithin } from './body';
import { erp, isErpError, type ErpClient, type ErpErrorCode } from './erp';
import { submissionLimiter, type SubmissionLimiter, type SubmissionLimits } from './rate-limit';

/*
 * The plumbing of an application's submission, for T18's apply route handler (docs/ARCHITECTURE.md
 * → Public website → Uploads and Abuse; spec → F2). In order:
 *
 *   1. `checkDeclaredLength` — `Content-Length` checked **before** a byte is read: missing → 411,
 *      over 5 MB + 64 KB → 413 (E57); not multipart → 415;
 *   2. the limiter's `peek` (per IP and total looked at, nothing counted), by the route handler;
 *   3. `readApplicationBody` — the body read within the same cap (a lying `Content-Length` stops
 *      being read there); an unreadable body counts per IP only (`countUnreadable`);
 *   4. the form's own checks on the JSON part (T18: honeypot, form token, fields) — which give the
 *      email;
 *   5. `sendApplication` — every window counted all or none (`admit`), the bytes forwarded to the
 *      ERP with `X-Applicant-Ip`, `no-store`, then the total settled: **only a stored application
 *      (201) keeps its place**; any other answer gives it back.
 *
 * The body is held in memory (at most 5 MB + 64 KB, never on disk) rather than streamed through, so
 * a 503 `SERVICE_BUSY` from the ERP can be retried once without asking the applicant again.
 */

export const APPLICATION_BODY_MAX_BYTES = WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes;

export type LengthCheck = { ok: true } | { ok: false; status: 411 | 413 | 415 };

/** Step 1: the request's declared length and type, before reading anything. */
export function checkDeclaredLength(headers: Pick<Headers, 'get'>): LengthCheck {
  if (!(headers.get('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) return { ok: false, status: 415 };
  const raw = headers.get('content-length');
  if (raw === null || raw.trim() === '') return { ok: false, status: 411 };
  const length = Number(raw);
  if (!Number.isInteger(length) || length < 0) return { ok: false, status: 411 };
  return length > APPLICATION_BODY_MAX_BYTES ? { ok: false, status: 413 } : { ok: true };
}

/** Step 3: the body, read within the cap; null when it passed it (413). */
export function readApplicationBody(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array | null> {
  return readWithin(body, APPLICATION_BODY_MAX_BYTES);
}

export interface ApplicationToSend {
  publicId: string;
  body: Uint8Array;
  contentType: string;
  applicantIp: string;
  /** The applicant's email from the JSON part (for the per IP + email window). */
  email: string;
  /** The school profile's G-22 settings. */
  limits: SubmissionLimits;
}

export type SendResult =
  | { ok: true }
  | {
      ok: false;
      /** `TOO_MANY_REQUESTS` from the website's own windows or the ERP's; the rest as the ERP answered. */
      code: ErpErrorCode;
      retryAfterSeconds?: number;
      params?: Record<string, string | number>;
    };

export interface SendDeps {
  client: () => Pick<ErpClient, 'submitApplication'>;
  limiter: () => Pick<SubmissionLimiter, 'admit' | 'settle'>;
}

const defaultDeps: SendDeps = { client: erp, limiter: submissionLimiter };

/** Step 5 (see above). Never throws an `ErpError`: every answer comes back as a `SendResult`. */
export async function sendApplication(input: ApplicationToSend, deps: SendDeps = defaultDeps): Promise<SendResult> {
  const limiter = deps.limiter();
  const admitted = limiter.admit(input.applicantIp, input.email, input.limits);
  if ('retryAfterSeconds' in admitted) {
    return { ok: false, code: 'TOO_MANY_REQUESTS', retryAfterSeconds: admitted.retryAfterSeconds };
  }
  try {
    await deps.client().submitApplication({
      publicId: input.publicId,
      body: input.body,
      contentType: input.contentType,
      applicantIp: input.applicantIp,
    });
    limiter.settle(admitted.ticket, true);
    return { ok: true };
  } catch (e) {
    limiter.settle(admitted.ticket, false);
    if (!isErpError(e)) throw e;
    return {
      ok: false,
      code: e.code,
      ...(e.details.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.details.retryAfterSeconds } : {}),
      ...(e.details.params ? { params: e.details.params } : {}),
    };
  }
}
