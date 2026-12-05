import {
  jobSlug,
  websiteSubmissionIdSchema,
  privacyNoticeText,
  appIconVersion,
  type JobQuestionType,
  type JobStatus,
  type WebsiteJobDetail,
  type WebsiteJobSummary,
  type WebsiteSchoolProfile,
  type WorkSystem,
} from '@school-erp/shared';
import { toIsoDate } from '../../../common/utils/dates.util';
import { jobGoneFromWebsite } from '../applications/intake.pure';
import { acceptingOn, effectiveClosedAt } from '../jobs/jobs.pure';

/*
 * The website API's answers (spec → The internal API contract; plan T9), built from database rows
 * and settings. Pure: "now" is passed in. Each function builds its answer key by key from the
 * contract — never by spreading a row — so a column added to the table can't reach the website.
 */

interface Names {
  nameEn: string;
  nameAr: string;
}

/** A job row as the website's answers read it (`WEBSITE_JOB_SELECT`). */
export interface JobSummarySource {
  publicId: string;
  titleEn: string;
  titleAr: string;
  employmentType: WorkSystem | null;
  openings: number;
  deadline: Date | null;
  publishedAt: Date | null;
  department: Names | null;
  stage: (Names & { isNoStage: boolean }) | null;
  otherStages: { stage: Names & { isNoStage: boolean } }[];
}

/** A job row with its page's parts (`WEBSITE_JOB_DETAIL_SELECT`). */
export interface JobDetailSource extends JobSummarySource {
  status: JobStatus;
  closedAt: Date | null;
  descriptionEn: string | null;
  descriptionAr: string | null;
  requirementsEn: string | null;
  requirementsAr: string | null;
  questions: { id: string; labelEn: string; labelAr: string; type: JobQuestionType; required: boolean }[];
}

const both = (n: Names) => ({ en: n.nameEn, ar: n.nameAr });
/** An empty text is no text. */
const orNull = (v: string | null | undefined) => (v && v.trim() ? v : null);

/**
 * A job in the list. Null for a row that can't be described (no department, employment type or
 * publication date — never the case for a published job; the repository leaves such rows out too).
 */
export function jobSummary(row: JobSummarySource): WebsiteJobSummary | null {
  if (!row.department || !row.employmentType || !row.publishedAt) return null;
  return {
    publicId: row.publicId,
    slug: jobSlug(row.titleEn),
    title: { en: row.titleEn, ar: row.titleAr },
    department: both(row.department),
    // "No stage" is the whole school, like an empty stage.
    stage: row.stage && !row.stage.isNoStage ? both(row.stage) : null,
    // Its other stages (owner, 2026-12-05); the "no stage" entry names no place, so it is left out.
    otherStages: row.otherStages.flatMap(({ stage }) => (stage.isNoStage ? [] : [both(stage)])),
    employmentType: row.employmentType,
    openings: row.openings,
    deadline: row.deadline ? toIsoDate(row.deadline) : null,
    publishedAt: row.publishedAt.toISOString(),
  };
}

/**
 * One job's page at `now`, or null when the website may not name it (404 `JOB_NOT_FOUND`, the same
 * for every reason): a draft or archived job, one closed more than 30 calendar days ago (Cairo,
 * G-11), or a closed one without its closing instant. OPEN only while it accepts (Open, today on or
 * before the deadline); an Open job past its deadline is already CLOSED at its deadline day's end,
 * before the nightly close has run.
 */
export function jobDetail(row: JobDetailSource, now: Date): WebsiteJobDetail | null {
  const clock = { status: row.status, deadline: row.deadline ? toIsoDate(row.deadline) : null, closedAt: row.closedAt };
  if (jobGoneFromWebsite(clock, now)) return null;
  const summary = jobSummary(row);
  if (!summary) return null;
  const open = acceptingOn(clock, now);
  const closedAt = open ? null : effectiveClosedAt(clock, now);
  if (!open && !closedAt) return null;
  return {
    ...summary,
    status: open ? 'OPEN' : 'CLOSED',
    description: { en: orNull(row.descriptionEn), ar: orNull(row.descriptionAr) },
    requirements: { en: orNull(row.requirementsEn), ar: orNull(row.requirementsAr) },
    questions: row.questions.map((q) => ({
      id: q.id,
      label: { en: q.labelEn, ar: q.labelAr },
      type: q.type,
      required: q.required,
    })),
    closedAt: closedAt ? closedAt.toISOString() : null,
  };
}

/** The settings the school profile reads. */
export interface SchoolProfileSource {
  nameEn: string;
  nameAr: string;
  defaultLanguage: string;
  logoUrl: string | null;
  addressEn: string;
  addressAr: string;
  careersIntroEn: string;
  careersIntroAr: string;
  privacyNoticeEn: string;
  privacyNoticeAr: string;
  privacyNoticeVersion: number;
  retentionMonths: number;
  captchaEnabled: boolean;
  perIpPerHour: number;
  perIpEmailPerHour: number;
}

/** The school profile (`GET /school`): the notice with its months filled in, the logo by its version. */
export function schoolProfile(s: SchoolProfileSource): WebsiteSchoolProfile {
  return {
    name: { en: s.nameEn, ar: s.nameAr },
    defaultLanguage: s.defaultLanguage === 'ar' ? 'ar' : 'en',
    logo: s.logoUrl ? { version: appIconVersion(s.logoUrl) } : null,
    address: { en: orNull(s.addressEn), ar: orNull(s.addressAr) },
    careersIntro: { en: orNull(s.careersIntroEn), ar: orNull(s.careersIntroAr) },
    privacyNotice: {
      en: privacyNoticeText(s.privacyNoticeEn, s.retentionMonths),
      ar: privacyNoticeText(s.privacyNoticeAr, s.retentionMonths),
      version: s.privacyNoticeVersion,
      retentionMonths: s.retentionMonths,
    },
    captcha: { enabled: s.captchaEnabled },
    limits: {
      submissionsPerIpPerHour: s.perIpPerHour,
      submissionsPerIpEmailPerHour: s.perIpEmailPerHour,
    },
  };
}

/**
 * `Idempotency-Key` as sent (G-26): absent → null (no submission id); one UUID → it, lower-cased;
 * anything else — empty, two headers, not a UUID — → false (400 on `Idempotency-Key`).
 */
export function parseSubmissionId(raw: string | string[] | undefined): string | null | false {
  if (raw === undefined) return null;
  if (Array.isArray(raw)) return false;
  const value = raw.trim().toLowerCase();
  return websiteSubmissionIdSchema.safeParse(value).success ? value : false;
}
