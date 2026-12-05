import { z } from 'zod';
import { WORK_SYSTEMS } from '../enums';
import { ErrorCode } from '../errors';
import { CV_UPLOAD, JOB_QUESTION_TYPES } from './constants';

/*
 * The careers website's contract with the ERP — the internal API v1 (spec → The internal API
 * contract; plan T9). The API answers exactly these shapes. Each shape exists twice, built by one
 * factory (`contractSchemas`) so they never drift:
 * - **strict** (`websiteJobDetailSchema`, …): the ERP's own output check. An answer carrying a key
 *   the contract doesn't name fails, so nothing internal (notes, counts, ids, who edited a job) can
 *   slip through unnoticed — `website-api.e2e-spec.ts` and the API's specs check every answer
 *   with these.
 * - **for the website** (`websiteReadSchemas`): the same shapes, but unknown keys are dropped, not
 *   refused (owner, 2026-12-05). The website and the API ship independently, so within v1 the API
 *   may **add** fields and a website built before them keeps working. Removing or renaming a field,
 *   or changing its meaning, needs `/v2` (docs/CONVENTIONS.md → Website contract). The website reads
 *   every answer with these only — a guard test refuses the strict ones in its code.
 *
 * Transport (the same for every route):
 * - base `WEBSITE_API_BASE` on the ERP's internal listener (`ERP_INTERNAL_URL`), never the public
 *   hostname; `Authorization: Service <ERP_SERVICE_KEY>`;
 * - answers come in the API's usual envelope — `{ success: true, data: <the shape below>, … }`,
 *   errors `{ success: false, statusCode, error: <code>, message, params? }` — see
 *   `websiteApiSuccessSchema` / `websiteApiErrorSchema`;
 * - `X-Applicant-Ip` (`APPLICANT_IP_HEADER`): the visitor's IP as the website sees it. The website
 *   **must send it on every read and submission a visitor's request causes** (only its own
 *   background reads — a cache refresh — go without, and count as the website's own). Required on
 *   the submission. Used for the ERP's backstop rate limit only, never stored. Not one IP address
 *   → 400 `VALIDATION_FAILED` (`params.fields`: `X-Applicant-Ip`).
 * - A breaking change is a new version path (`/v2`), so an older website keeps working in a rollout.
 */

/** The internal API's base path (on the internal listener only). */
export const WEBSITE_API_BASE = '/internal/website/v1';

/** The header carrying the applicant's IP (lower-case, as Node reads headers). */
export const APPLICANT_IP_HEADER = 'x-applicant-ip';

/**
 * The submission's id (lower-case, as Node reads headers): a UUID the website makes once per form
 * submit and sends with `POST /jobs/:publicId/applications` — every retry of that submit carries
 * the same one. The ERP stores it with the application; a repeat of a stored submission answers the
 * same 201 without storing again (G-26). Optional; anything but a UUID → 400 `VALIDATION_FAILED`
 * (`params.fields`: `Idempotency-Key`).
 */
export const SUBMISSION_ID_HEADER = 'idempotency-key';

/** A valid submission id (`SUBMISSION_ID_HEADER`). */
export const websiteSubmissionIdSchema = z.uuid();

/** `GET /jobs`: at most this many per page; the default page size; the last page number asked for. */
export const WEBSITE_JOBS_PAGE = { maxLimit: 50, defaultLimit: 20, maxPage: 1000 } as const;

/**
 * The submission's multipart body (spec → `POST /jobs/:publicId/applications`): the JSON part
 * `application` (a text field or a JSON file part, at most 64 KB) then the file part `cv`. The
 * whole body may be at most the CV's limit + 64 KB: the website refuses a larger `Content-Length`
 * before reading, the ERP stops reading past it (413 `FILE_TOO_LARGE`).
 */
export const WEBSITE_APPLICATION_UPLOAD = {
  applicationPart: 'application',
  cvPart: 'cv',
  applicationMaxBytes: 64 * 1024,
  bodyMaxBytes: CV_UPLOAD.maxBytes + 64 * 1024,
} as const;

const text = z.string();
const isoDay = z.iso.date();
const isoInstant = z.iso.datetime({ offset: true });

// ── GET /school/logo ────────────────────────────────────────────────────────

/**
 * `GET /school/logo`: the logo as PNG bytes (`Content-Type: image/png`), with `ETag` = the logo's
 * version and `X-Logo-Version` naming the version these bytes are, so the website files them under
 * the right `/school-logo-<version>.png`. 404 without a logo.
 */
export const WEBSITE_LOGO_VERSION_HEADER = 'x-logo-version';

// ── GET /jobs query ─────────────────────────────────────────────────────────

/** `?page&limit`: page 1–1000; `limit` 1–50 (more is refused, 400), default 20. */
export const websiteJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(WEBSITE_JOBS_PAGE.maxPage).default(1),
  limit: z.coerce.number().int().min(1).max(WEBSITE_JOBS_PAGE.maxLimit).default(WEBSITE_JOBS_PAGE.defaultLimit),
});
export type WebsiteJobsQuery = z.input<typeof websiteJobsQuerySchema>;

/** How a contract object treats a key it doesn't name: refuse it (strict) or drop it (strip). */
type ObjectOf<C extends z.core.$ZodObjectConfig> = <S extends z.ZodRawShape>(shape: S) => z.ZodObject<S, C>;

/** Every answer's shape, built with `object` — strict for the ERP's check, strip for the website. */
function contractSchemas<C extends z.core.$ZodObjectConfig>(object: ObjectOf<C>) {
  /** A name in both languages (both always present). */
  const bilingual = object({ en: text, ar: text });
  /** A text in both languages, either of which may be missing. */
  const bilingualOptional = object({ en: text.nullable(), ar: text.nullable() });

  // ── GET /school ───────────────────────────────────────────────────────────

  /** The school profile: only what the website shows or needs (G-22's limits included). */
  const school = object({
    name: bilingual,
    defaultLanguage: z.enum(['en', 'ar']),
    /** The current logo's version (changes with the logo); null: no logo (`GET /school/logo` is 404). */
    logo: object({ version: text.min(1) }).nullable(),
    /** Settings → School, for the JSON-LD job location. */
    address: bilingualOptional,
    /** Settings → Recruitment. */
    careersIntro: bilingualOptional,
    /** The notice as the applicant reads it (the retention months filled in) and its version. */
    privacyNotice: object({
      en: text,
      ar: text,
      version: z.number().int().min(1),
      retentionMonths: z.number().int().min(1),
    }),
    captcha: object({ enabled: z.boolean() }),
    /** The website's own submission limits (G-22 settings); the ERP's backstop is twice these. */
    limits: object({
      submissionsPerIpPerHour: z.number().int().min(1),
      submissionsPerIpEmailPerHour: z.number().int().min(1),
    }),
  });

  // ── GET /jobs, GET /jobs/:publicId ────────────────────────────────────────

  const jobSummaryShape = {
    publicId: z.string().regex(/^[a-z0-9]{8}$/),
    /** Cosmetic, from the English title (`jobSlug`): a wrong slug in an address redirects to this one. */
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    title: bilingual,
    department: bilingual,
    /** Where the job is (its main stage); null = none (the whole school, unless `otherStages` has some). */
    stage: bilingual.nullable(),
    /**
     * Its other stages (owner, 2026-12-05), in stage order; added to v1 without breaking it: an answer
     * without it reads as none.
     */
    otherStages: z.array(bilingual).default([]),
    employmentType: z.enum(WORK_SYSTEMS),
    openings: z.number().int().min(1),
    /** The last day applications are accepted (school clock); null = until closed by hand. */
    deadline: isoDay.nullable(),
    publishedAt: isoInstant,
  };

  const jobSummary = object(jobSummaryShape);

  /** Open jobs accepting today, newest published first. */
  const jobsPage = object({
    items: z.array(jobSummary),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(WEBSITE_JOBS_PAGE.maxLimit),
  });

  const jobQuestion = object({
    id: z.uuid(),
    label: bilingual,
    type: z.enum(JOB_QUESTION_TYPES),
    required: z.boolean(),
  });

  /**
   * One job. A Closed job (also an Open one past its deadline before the nightly close) is answered
   * for 30 calendar days (Cairo) from `closedAt`, then 404 `JOB_NOT_FOUND` like a draft, an archived
   * or an unknown job (G-11). `closedAt` is never null when CLOSED.
   */
  const jobDetail = object({
    ...jobSummaryShape,
    status: z.enum(['OPEN', 'CLOSED']),
    description: bilingualOptional,
    requirements: bilingualOptional,
    questions: z.array(jobQuestion),
    closedAt: isoInstant.nullable(),
  }).refine((job) => (job.status === 'CLOSED') === (job.closedAt !== null), {
    message: 'closedAt is set exactly when the job is closed',
    path: ['closedAt'],
  });

  // ── POST /jobs/:publicId/applications ─────────────────────────────────────

  /**
   * The answer to a submission: `201 { received: true }`, the same for a new application and for a
   * duplicate ("applied again") — a caller can't tell them apart (G-9). The JSON part itself is
   * `applicationSubmitSchema` (`schemas.ts`).
   */
  const applicationReceived = object({ received: z.literal(true) });

  return { school, jobSummary, jobsPage, jobQuestion, jobDetail, applicationReceived };
}

const strict = contractSchemas((shape) => z.strictObject(shape));

/** The ERP's own output check (strict): the school profile. */
export const websiteSchoolProfileSchema = strict.school;
export type WebsiteSchoolProfile = z.infer<typeof websiteSchoolProfileSchema>;
export const websiteJobSummarySchema = strict.jobSummary;
export type WebsiteJobSummary = z.infer<typeof websiteJobSummarySchema>;
export const websiteJobsPageSchema = strict.jobsPage;
export type WebsiteJobsPage = z.infer<typeof websiteJobsPageSchema>;
export const websiteJobQuestionSchema = strict.jobQuestion;
export type WebsiteJobQuestion = z.infer<typeof websiteJobQuestionSchema>;
export const websiteJobDetailSchema = strict.jobDetail;
export type WebsiteJobDetail = z.infer<typeof websiteJobDetailSchema>;
export const websiteApplicationReceivedSchema = strict.applicationReceived;

/**
 * What the website reads every ERP answer with: the contract's shapes with unknown keys dropped
 * (an API newer than the website may have added fields within v1). One per endpoint.
 */
export const websiteReadSchemas = (() => {
  const read = contractSchemas((shape) => z.object(shape));
  return {
    'GET /school': read.school,
    'GET /jobs': read.jobsPage,
    'GET /jobs/:publicId': read.jobDetail,
    'POST /jobs/:publicId/applications': read.applicationReceived,
  } as const;
})();
export type WebsiteReadRoute = keyof typeof websiteReadSchemas;
/** An answer as the website reads it from `route`. */
export type WebsiteReadAnswer<R extends WebsiteReadRoute> = z.infer<(typeof websiteReadSchemas)[R]>;

/**
 * Every error code the internal API answers (spec → the answers table), in G-9's order for a
 * submission: the key (401) and the ERP's rate limit (429) — and a malformed `X-Applicant-Ip`
 * (400) — then the job (404, then 409), then the fields, notice version and CV (400 / 413). Two
 * transport answers come before the job's: a body over the whole-body cap (413 `FILE_TOO_LARGE`,
 * never read) and too many submissions in flight at once (503 `SERVICE_BUSY` with `Retry-After`).
 */
export const WEBSITE_API_ERROR_CODES = [
  ErrorCode.SERVICE_KEY_INVALID,
  ErrorCode.TOO_MANY_REQUESTS,
  ErrorCode.JOB_NOT_FOUND,
  ErrorCode.JOB_CLOSED,
  ErrorCode.VALIDATION_FAILED,
  ErrorCode.PRIVACY_NOTICE_CHANGED,
  ErrorCode.INVALID_FILE_TYPE,
  ErrorCode.FILE_TOO_LARGE,
  ErrorCode.NOT_FOUND,
  ErrorCode.SERVICE_BUSY,
] as const;
export type WebsiteApiErrorCode = (typeof WEBSITE_API_ERROR_CODES)[number];

// ── The envelope ────────────────────────────────────────────────────────────

/** A success answer around one of the shapes above: validate `data` with it. */
export function websiteApiSuccessSchema<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), statusCode: z.number().int(), data });
}

/** An error answer: `error` is the code; `params` its values (`count` seconds for a 429, `fields` for a 400). */
export const websiteApiErrorSchema = z.object({
  success: z.literal(false),
  statusCode: z.number().int(),
  error: z.string(),
  message: z.union([z.string(), z.array(z.string())]),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

// ── The slug ────────────────────────────────────────────────────────────────

const SLUG_MAX = 60;

/**
 * A job's slug from its English title: lower-case ASCII letters and digits joined by single dashes,
 * accents dropped (`Café Manager` → `cafe-manager`), at most 60 characters cut at a dash; `job`
 * when nothing is left (an Arabic-only title). Cosmetic: the address finds the job by its public id.
 */
export function jobSlug(titleEn: string): string {
  const words = titleEn
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let slug = '';
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > SLUG_MAX) break;
    slug = next;
  }
  if (!slug && words[0]) slug = words[0].slice(0, SLUG_MAX);
  return slug || 'job';
}
