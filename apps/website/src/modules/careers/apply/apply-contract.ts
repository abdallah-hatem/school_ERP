/*
 * What the application form (browser) and the apply route handler (server) say to each other
 * (plan T18; spec → F2). Plain constants and types: imported by browser code, so nothing here may
 * import `server-only` code or the `@school-erp/shared` barrel (its zod would reach the browser).
 */

/** The apply route: `POST /careers/api/jobs/<publicId>/apply` (multipart, same origin only). */
export function applyRoute(publicId: string): string {
  return `/careers/api/jobs/${encodeURIComponent(publicId)}/apply`;
}

/** The form token route: `GET /careers/api/form-token?job=<publicId>` (`no-store`). */
export function formTokenRoute(publicId: string): string {
  return `/careers/api/form-token?job=${encodeURIComponent(publicId)}`;
}

/**
 * The multipart parts the form sends. `application` (the JSON the ERP takes) and `cv` are forwarded
 * to the ERP; the other three are the website's own and never leave it.
 */
export const APPLY_PARTS = {
  application: 'application',
  cv: 'cv',
  formToken: 'formToken',
  submissionId: 'submissionId',
  /**
   * The honeypot, hidden from people. A name and label no browser autofill recognises (not
   * "website", "url" or "company"), so a person's autofill never fills it and gets them dropped.
   */
  honeypot: 'hp_url',
} as const;

/** The route's answer (JSON), by what the form shows. */
export type ApplyAnswer =
  /** Stored — or a bot the website pretends to thank (honeypot, too fast): the confirmation. */
  | { result: 'received' }
  /** The token is older than 2 hours or not valid: a fresh one; the answers stay. */
  | { result: 'form-expired'; token: string | null }
  /** Field problems, as the ERP names them (`fullName`, `answers.<questionId>`, `answers.0.value`). */
  | { result: 'fields'; fields: string[] }
  /** The privacy notice changed while the form was open: the new one, consent to tick again. */
  | { result: 'notice-changed'; notice: { en: string; ar: string; version: number } }
  /** The CV: not a PDF or .docx by its content, or over 5 MB. */
  | { result: 'cv'; problem: 'type' | 'size' }
  /** The job stopped accepting applications (409 `JOB_CLOSED`) or is gone (404). */
  | { result: 'closed' }
  /** Over a rate limit: whole minutes to wait, rounded up (G-12). */
  | { result: 'too-many'; minutes: number }
  /** Not from this site's own page. */
  | { result: 'forbidden' }
  /** The ERP unreachable or busy, or anything else: "We couldn't send your application right now". */
  | { result: 'unavailable' };

/** The form token route's answer. */
export type FormTokenAnswer = { token: string } | { result: 'too-many'; minutes: number } | { result: 'unavailable' };
