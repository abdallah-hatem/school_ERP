import 'server-only';
import { WEBSITE_APPLICATION_UPLOAD } from '@school-erp/shared';
import { readWithin, type BodyRead } from '@/lib/security/body';
import { erp, isErpError, type ErpClient, type ErpErrorCode } from '@/lib/erp/erp';
import {
  submissionLimiter,
  uploadSlots,
  type SubmissionLimiter,
  type SubmissionLimits,
  type SubmissionOutcome,
  type UploadSlot,
} from '@/lib/security/rate-limit';

/*
 * The plumbing of an application's submission, for T18's apply route handler (docs/ARCHITECTURE.md
 * → Public website → Uploads and Abuse; spec → F2). In order:
 *
 *   1. `checkDeclaredLength` — `Content-Length` checked **before** a byte is read: missing → 411,
 *      over 5 MB + 64 KB → 413 (E57); not multipart → 415;
 *   2. the limiter's `peek` (per IP and total looked at, nothing counted), by the route handler;
 *   3. `takeUploadSlot` — at most 10 uploads held in the process (the 11th → 503 `SERVICE_BUSY`
 *      with `Retry-After`) and 2 per visitor (429); released in a `finally` when the request ends;
 *   4. `readApplicationBody` — the body read within the same cap, a 60 s deadline and 10 s
 *      without a byte (a lying `Content-Length`, a stalled sender or one dripping bytes stops being
 *      read there); an unreadable body counts per IP only (`countUnreadable`);
 *   5. the form's own checks on the JSON part (T18: honeypot, form token, fields) — which give the
 *      email;
 *   6. `sendApplication` — every window counted all or none (`admit`), the bytes forwarded to the
 *      ERP with `X-Applicant-Ip` and the submission's id (`Idempotency-Key`, G-26), `no-store`, then
 *      settled by the answer: a 201 keeps every count; the applicant's own error (400, 404, 409,
 *      413) or the ERP's 429 gives back the total only; the ERP unavailable or busy, or a privacy
 *      notice that changed under the applicant, gives back all three (G-25).
 *
 * The body is held in memory (at most 5 MB + 64 KB, never on disk) rather than streamed through, so
 * a 503 `SERVICE_BUSY` from the ERP can be retried once without asking the applicant again; the
 * submission id makes that retry — and T18's own — store one application at most.
 */

export const APPLICATION_BODY_MAX_BYTES = WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes;
/** How long a visitor may take to send the body. */
export const APPLICATION_READ_DEADLINE_MS = 60_000;
/** How long the body may go without a byte: a sender dripping bytes can't hold an upload slot. */
export const APPLICATION_READ_IDLE_MS = 10_000;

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

/** Step 3: an upload slot for this visitor, or why not (release it when the request ends). */
export function takeUploadSlot(visitor: string): UploadSlot {
  return uploadSlots().take(visitor);
}

/** Step 4: the body, read within the cap, the deadline and the idle limit. */
export function readApplicationBody(
  body: ReadableStream<Uint8Array> | null,
  deadlineMs: number = APPLICATION_READ_DEADLINE_MS,
  idleMs: number = APPLICATION_READ_IDLE_MS,
): Promise<BodyRead> {
  return readWithin(body, APPLICATION_BODY_MAX_BYTES, deadlineMs, idleMs);
}

export interface ApplicationToSend {
  publicId: string;
  body: Uint8Array;
  contentType: string;
  applicantIp: string;
  /** The submission's id: a UUID made once per form submit (T18), the same on every retry of it. */
  submissionId: string;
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

/** How an ERP refusal settles the counts (G-25). */
export function outcomeOf(code: ErpErrorCode): SubmissionOutcome {
  // A privacy notice changed under the applicant is the school's change, not their error (lead, 2026-12-04).
  return code === 'ERP_UNAVAILABLE' || code === 'SERVICE_BUSY' || code === 'PRIVACY_NOTICE_CHANGED' ? 'not-reached' : 'refused';
}

/** Step 6 (see above). Never throws an `ErpError`: every answer comes back as a `SendResult`. */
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
      submissionId: input.submissionId,
    });
    limiter.settle(admitted.ticket, 'stored');
    return { ok: true };
  } catch (e) {
    if (!isErpError(e)) {
      limiter.settle(admitted.ticket, 'not-reached');
      throw e;
    }
    limiter.settle(admitted.ticket, outcomeOf(e.code));
    return {
      ok: false,
      code: e.code,
      ...(e.details.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.details.retryAfterSeconds } : {}),
      ...(e.details.params ? { params: e.details.params } : {}),
    };
  }
}
