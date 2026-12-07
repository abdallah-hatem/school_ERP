import 'server-only';
import { applicationSubmitSchema, CV_UPLOAD, failingFields, websiteSubmissionIdSchema, WEBSITE_APPLICATION_UPLOAD } from '@school-erp/shared';
import { APPLY_PARTS, type ApplyAnswer, type FormTokenAnswer } from './apply-contract';
import { erp, isErpError, type ErpClient } from '@/lib/erp/erp';
import { captureServerMessage } from '@/lib/error-tracking/error-tracking';
import { formTokenSecretFrom, issueFormToken, verifyFormToken } from './form-token';
import {
  MINUTE_MS,
  retryAfterMinutes,
  submissionLimiter,
  uploadSlots,
  VisitorLimiter,
  type SubmissionLimiter,
  type SubmissionLimits,
  type UploadSlots,
} from '@/lib/security/rate-limit';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { APPLICATION_READ_DEADLINE_MS, APPLICATION_READ_IDLE_MS, checkDeclaredLength, readApplicationBody, sendApplication, type SendResult } from './submission';
import { visitorIp } from '@/lib/security/visitor-ip';

/*
 * The apply route handler (plan T18; spec → F2 and Abuse; docs/ARCHITECTURE.md → Public website →
 * Uploads and Abuse): `POST /careers/api/jobs/<publicId>/apply`, the form's multipart body. In
 * order, the first failure answering:
 *
 *   1. **same origin** — `Sec-Fetch-Site` (when sent) is `same-origin` and `Origin` is this site's
 *      own (its host is the request's `Host`, or it is `PUBLIC_BASE_URL`'s origin) → else 403 (E58);
 *   2. `checkDeclaredLength` — no length 411, over 5 MB + 64 KB 413 (E57), not multipart 415 —
 *      before a byte is read;
 *   3. the visitor (`lib/security/visitor-ip.ts`) and the school profile's limits (G-22); then the limiter's
 *      `peek` (per IP and total, nothing counted) → 429 (E56);
 *   4. `takeUploadSlot` — released in the `finally` whatever happens next;
 *   5. `readApplicationBody` — within the cap, 60 s and 10 s without a byte; unreadable → counted
 *      per IP only;
 *   6. the form's checks: the **honeypot** (filled → the confirmation, nothing sent, E54), the
 *      **form token** (under 3 s → the confirmation, nothing sent; expired or tampered → "Form
 *      expired" with a fresh token, counted per IP, E55), the submission id (a UUID, G-26), the
 *      JSON part (the shared `applicationSubmitSchema`), the CV (present, ≤ 5 MB, PDF or ZIP by its first bytes —
 *      the cheap check; the ERP checks it properly). A refusal here counts as the applicant's own
 *      error: per IP and per IP + email, the total given back (G-25);
 *   7. `sendApplication` — the windows counted all or none, the rebuilt body (only `application`
 *      and `cv`, the CV named `cv.pdf` or `cv.docx` by its content, never the visitor's file name: the
 *      token, the id and the honeypot never leave the website) forwarded with
 *      `X-Applicant-Ip` and `Idempotency-Key`, the counts settled by the answer (G-25).
 *
 * Every answer is JSON (`ApplyAnswer`) and `no-store`: the form shows it in place, the typed
 * answers kept (F2). `Retry-After` on a 429 and a 503.
 */

export interface ApplyDeps {
  env: Record<string, string | undefined>;
  now: () => number;
  /** The school profile's limits (throws `ErpError` when the ERP is unavailable and none is held). */
  limits: (ip: string) => Promise<SubmissionLimits>;
  /** The privacy notice as the ERP holds it now, past every cache. */
  freshNotice: (ip: string) => Promise<{ en: string; ar: string; version: number }>;
  limiter: () => Pick<SubmissionLimiter, 'peek' | 'countUnreadable' | 'admit' | 'settle'>;
  slots: () => Pick<UploadSlots, 'take'>;
  client: () => Pick<ErpClient, 'submitApplication'>;
  readDeadlineMs: number;
  /** How long the body may go without a byte (`APPLICATION_READ_IDLE_MS`). */
  readIdleMs: number;
  /** A problem worth a look (codes only). */
  report: (message: string) => void;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\3\4 — a .docx is a ZIP

function json(answer: ApplyAnswer, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(answer), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function tooMany(seconds: number): Response {
  return json({ result: 'too-many', minutes: retryAfterMinutes(seconds) }, 429, { 'Retry-After': String(Math.max(1, Math.ceil(seconds))) });
}

const unavailable = (retryAfter?: number) =>
  json({ result: 'unavailable' }, 503, retryAfter !== undefined ? { 'Retry-After': String(retryAfter) } : {});

/** Step 1: whether the request comes from this site's own page (see the top of this file). */
export function isSameOrigin(headers: Pick<Headers, 'get'>, env: Record<string, string | undefined>): boolean {
  const site = headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = headers.get('origin');
  if (!origin || origin === 'null') return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = headers.get('host');
  if (host && parsed.host === host.toLowerCase()) return true;
  try {
    return env.PUBLIC_BASE_URL ? new URL(env.PUBLIC_BASE_URL).origin === parsed.origin : false;
  } catch {
    return false;
  }
}

/** Whether `bytes` starts with `magic`. */
function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/** The CV's cheap check by content (spec → Abuse → CV checks: the website first, the ERP authoritative). */
export async function cvProblem(cv: Blob): Promise<'type' | 'size' | null> {
  if (cv.size > CV_UPLOAD.maxBytes) return 'size';
  if (cv.size === 0) return 'type';
  const head = new Uint8Array(await cv.slice(0, 8).arrayBuffer());
  return startsWith(head, PDF_MAGIC) || startsWith(head, ZIP_MAGIC) ? null : 'type';
}

/** The answer to an ERP refusal (or the website's own 429), as the form shows it. */
export async function answerForRefusal(
  result: Extract<SendResult, { ok: false }>,
  freshNotice: () => Promise<{ en: string; ar: string; version: number }>,
): Promise<Response> {
  switch (result.code) {
    case 'TOO_MANY_REQUESTS':
      return tooMany(result.retryAfterSeconds ?? 60);
    case 'JOB_CLOSED':
      return json({ result: 'closed' }, 409);
    case 'JOB_NOT_FOUND':
      return json({ result: 'closed' }, 404);
    case 'VALIDATION_FAILED': {
      const raw = result.params?.fields;
      const fields = typeof raw === 'string' ? raw.split(',').filter(Boolean) : [];
      return json({ result: 'fields', fields }, 400);
    }
    case 'PRIVACY_NOTICE_CHANGED':
      try {
        return json({ result: 'notice-changed', notice: await freshNotice() }, 400);
      } catch {
        return unavailable();
      }
    case 'INVALID_FILE_TYPE':
      return json({ result: 'cv', problem: 'type' }, 400);
    case 'FILE_TOO_LARGE':
      return json({ result: 'cv', problem: 'size' }, 413);
    case 'SERVICE_BUSY':
      return unavailable(result.retryAfterSeconds);
    default:
      return unavailable();
  }
}

type Parsed =
  | { ok: false }
  | { ok: true; application: string; cv: File | null; formToken: string; submissionId: string; honeypot: string };

/** The multipart body as the form sent it (`APPLY_PARTS`), or not readable as one. */
async function parseBody(bytes: Uint8Array, contentType: string): Promise<Parsed> {
  let form: FormData;
  try {
    form = await new Response(bytes as BodyInit, { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    return { ok: false };
  }
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  const cv = form.get(APPLY_PARTS.cv);
  return {
    ok: true,
    application: text(APPLY_PARTS.application),
    cv: cv instanceof File ? cv : null,
    formToken: text(APPLY_PARTS.formToken),
    submissionId: text(APPLY_PARTS.submissionId),
    honeypot: text(APPLY_PARTS.honeypot),
  };
}

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * The body the ERP receives: `application` then `cv`, nothing else (WEBSITE_APPLICATION_UPLOAD).
 * The CV goes as `cv.pdf` or `cv.docx` by its first bytes (already checked to be one or the other),
 * never under the visitor's own file name.
 */
async function erpBody(application: string, cv: File): Promise<{ body: Uint8Array; contentType: string }> {
  const head = new Uint8Array(await cv.slice(0, 8).arrayBuffer());
  const pdf = startsWith(head, PDF_MAGIC);
  const form = new FormData();
  form.append(WEBSITE_APPLICATION_UPLOAD.applicationPart, application);
  form.append(
    WEBSITE_APPLICATION_UPLOAD.cvPart,
    new Blob([cv], { type: pdf ? 'application/pdf' : DOCX_TYPE }),
    pdf ? 'cv.pdf' : 'cv.docx',
  );
  const encoded = new Response(form);
  const contentType = encoded.headers.get('content-type') ?? '';
  return { body: new Uint8Array(await encoded.arrayBuffer()), contentType };
}

/** The applicant's email from a JSON part that may not be valid (for the per IP + email window). */
function emailOf(raw: unknown): string {
  return typeof raw === 'object' && raw !== null && typeof (raw as { email?: unknown }).email === 'string'
    ? (raw as { email: string }).email
    : '';
}

/** `POST /careers/api/jobs/<publicId>/apply` (see the top of this file). */
export async function handleApply(req: Request, publicId: string, deps: ApplyDeps): Promise<Response> {
  // 1–2: before anything is read.
  if (!isSameOrigin(req.headers, deps.env)) return json({ result: 'forbidden' }, 403);
  const length = checkDeclaredLength(req.headers);
  if (!length.ok) return length.status === 413 ? json({ result: 'cv', problem: 'size' }, 413) : json({ result: 'unavailable' }, length.status);
  if (!/^[a-z0-9]{8}$/.test(publicId)) return json({ result: 'closed' }, 404);

  const secret = formTokenSecretFrom(deps.env);
  if (!secret) {
    deps.report('FORM_TOKEN_SECRET missing');
    return unavailable();
  }

  // 3: who, their limits, and a look at the windows (nothing counted yet).
  const ip = visitorIp(req.headers, deps.env);
  if (!ip) {
    deps.report('apply: no visitor IP');
    return unavailable();
  }
  let limits: SubmissionLimits;
  try {
    limits = await deps.limits(ip);
  } catch (e) {
    if (isErpError(e)) return unavailable();
    throw e;
  }
  const limiter = deps.limiter();
  const wait = limiter.peek(ip, limits);
  if (wait !== null) return tooMany(wait);

  // 4: an upload slot, given back however the request ends.
  const slot = deps.slots().take(ip);
  if (!slot.ok) return slot.status === 429 ? tooMany(slot.retryAfterSeconds) : unavailable(slot.retryAfterSeconds);
  try {
    // 5: the body, within the cap and the deadline.
    const read = await readApplicationBody(req.body, deps.readDeadlineMs, deps.readIdleMs);
    if (!read.ok) {
      limiter.countUnreadable(ip, limits);
      return read.reason === 'too-large' ? json({ result: 'cv', problem: 'size' }, 413) : json({ result: 'unavailable' }, 408);
    }
    const parsed = await parseBody(read.bytes, req.headers.get('content-type') ?? '');
    if (!parsed.ok) {
      limiter.countUnreadable(ip, limits);
      return json({ result: 'unavailable' }, 400);
    }

    // 6: the form's own checks. A bot is thanked and nothing is sent (E54, E55).
    if (parsed.honeypot.trim() !== '') {
      limiter.countUnreadable(ip, limits);
      return json({ result: 'received' }, 200);
    }
    const token = verifyFormToken(secret, parsed.formToken, publicId, deps.now());
    if (!token.ok && token.reason === 'too-fast') {
      limiter.countUnreadable(ip, limits);
      return json({ result: 'received' }, 200);
    }
    if (!token.ok) {
      // Counted per IP like any unread submission, so "Form expired" hands out no free tokens and no
      // way past the per-IP window.
      limiter.countUnreadable(ip, limits);
      return json({ result: 'form-expired', token: issueFormToken(secret, publicId, deps.now()) }, 400);
    }
    if (!websiteSubmissionIdSchema.safeParse(parsed.submissionId).success) {
      limiter.countUnreadable(ip, limits);
      return json({ result: 'unavailable' }, 400);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(parsed.application);
    } catch {
      raw = undefined;
    }
    const checked = applicationSubmitSchema.safeParse(raw);
    const cv = parsed.cv ? await cvProblem(parsed.cv) : 'type';
    if (!checked.success || cv !== null) {
      // The applicant's own error: it counts per IP and per IP + email, the total given back (G-25).
      const admitted = limiter.admit(ip, emailOf(raw), limits);
      if ('retryAfterSeconds' in admitted) return tooMany(admitted.retryAfterSeconds);
      limiter.settle(admitted.ticket, 'refused');
      const fields = checked.success ? [] : failingFields(checked.error);
      if (fields.length > 0) return json({ result: 'fields', fields: cv === null ? fields : [...fields, APPLY_PARTS.cv] }, 400);
      return cv === 'size' ? json({ result: 'cv', problem: 'size' }, 413) : json({ result: 'cv', problem: 'type' }, 400);
    }

    // 7: to the ERP, settled by its answer.
    const forward = await erpBody(parsed.application, parsed.cv!);
    const sent = await sendApplication(
      {
        publicId,
        body: forward.body,
        contentType: forward.contentType,
        applicantIp: ip,
        submissionId: parsed.submissionId,
        email: checked.data.email,
        limits,
      },
      { client: deps.client, limiter: () => limiter },
    );
    if (sent.ok) return json({ result: 'received' }, 200);
    return await answerForRefusal(sent, () => deps.freshNotice(ip));
  } finally {
    slot.release();
  }
}

// ── GET /careers/api/form-token ─────────────────────────────────────────────

/** Form tokens per visitor: 30 per sliding 10 minutes (spec → Abuse → Rate limits). */
export const FORM_TOKENS_PER_WINDOW = 30;
export const FORM_TOKEN_WINDOW_MS = 10 * MINUTE_MS;

export interface FormTokenDeps {
  env: Record<string, string | undefined>;
  now: () => number;
  limiter: () => Pick<VisitorLimiter, 'hit'>;
  report: (message: string) => void;
}

function tokenJson(answer: FormTokenAnswer, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(answer), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

/**
 * `GET /careers/api/form-token?job=<publicId>`: a token for the form that just opened (`no-store`,
 * never cached anywhere). 30 per visitor per 10 minutes; over → 429 with the minutes to wait.
 */
export function handleFormToken(req: Request, deps: FormTokenDeps): Response {
  const job = new URL(req.url).searchParams.get('job') ?? '';
  if (!/^[a-z0-9]{8}$/.test(job)) return tokenJson({ result: 'unavailable' }, 400);
  const wait = deps.limiter().hit(visitorIp(req.headers, deps.env));
  if (wait !== null) {
    return tokenJson({ result: 'too-many', minutes: retryAfterMinutes(wait) }, 429, { 'Retry-After': String(wait) });
  }
  const secret = formTokenSecretFrom(deps.env);
  if (!secret) {
    deps.report('FORM_TOKEN_SECRET missing');
    return tokenJson({ result: 'unavailable' }, 503);
  }
  return tokenJson({ token: issueFormToken(secret, job, deps.now()) }, 200);
}

const reported = new Set<string>();

/** The process's dependencies. */
export const applyDeps: ApplyDeps = {
  env: process.env,
  now: Date.now,
  limits: async (ip) => {
    const { limits } = await getSchoolProfile(ip);
    return { perIpPerHour: limits.submissionsPerIpPerHour, perIpEmailPerHour: limits.submissionsPerIpEmailPerHour };
  },
  freshNotice: async (ip) => {
    const { privacyNotice } = await erp().schoolFresh(ip);
    return { en: privacyNotice.en, ar: privacyNotice.ar, version: privacyNotice.version };
  },
  limiter: submissionLimiter,
  slots: uploadSlots,
  client: erp,
  readDeadlineMs: APPLICATION_READ_DEADLINE_MS,
  readIdleMs: APPLICATION_READ_IDLE_MS,
  report: reportOnce,
};

/**
 * Each message once per process: a missing secret would otherwise report on every request, and one
 * problem reported must not silence a different one.
 */
export function reportOnce(message: string, seen: Set<string> = reported): void {
  if (seen.has(message)) return;
  seen.add(message);
  console.error(JSON.stringify({ level: 'error', msg: message }));
  captureServerMessage(message, { area: 'apply' });
}

let tokenLimiter: VisitorLimiter | null = null;

/** The process's dependencies for the form token route. */
export const formTokenDeps: FormTokenDeps = {
  env: process.env,
  now: Date.now,
  limiter: () => (tokenLimiter ??= new VisitorLimiter('form-token', FORM_TOKENS_PER_WINDOW, FORM_TOKEN_WINDOW_MS)),
  report: reportOnce,
};
