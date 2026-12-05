import type { WebsiteJobDetail, WebsiteJobSummary } from '@school-erp/shared';
import { HOME_SECTION, otherLocale, type Locale } from '@/shared/i18n/config';
import { daysUntil, DEADLINE_SOON_DAYS, NEW_FOR_DAYS, schoolToday } from './dates';

/*
 * The careers pages' rules for what they show, pure (`jobs.test.ts`): the addresses, the text in the
 * page's language (or the other one, marked), the deadline's state, "New", the closed state and the
 * paging. The ERP decides which jobs are open; these only word what it answers.
 */

type JobRef = Pick<WebsiteJobSummary, 'publicId' | 'slug'>;

/**
 * The job's stages in the page's language — its main stage, then its other stages (owner,
 * 2026-12-05): ["Primary", "Preparatory"]. Empty: none, the whole school.
 */
export function jobStageNames(job: Pick<WebsiteJobSummary, 'stage' | 'otherStages'>, locale: Locale): string[] {
  return [...(job.stage ? [job.stage] : []), ...(job.otherStages ?? [])].map((s) => s[locale]);
}

/** `/<lang>/careers` (page 1), `/<lang>/careers?page=2`. */
export function listPath(locale: Locale, page = 1): string {
  return `/${locale}/${HOME_SECTION}${page > 1 ? `?page=${page}` : ''}`;
}

/** A job's address: `/<lang>/careers/<publicId>-<slug>` (spec → The website → Routes). */
export function jobPath(locale: Locale, job: JobRef): string {
  return `/${locale}/${HOME_SECTION}/${job.publicId}-${job.slug}`;
}

/** Where "Apply" goes: the application form's page (T18, design A1's separate "Apply" screen). */
export function applyPath(locale: Locale, job: JobRef): string {
  return `${jobPath(locale, job)}/apply`;
}

/** The confirmation after a submission (spec → Routes: `/<lang>/careers/<publicId>-<slug>/thanks`). */
export function thanksPath(locale: Locale, job: JobRef): string {
  return `${jobPath(locale, job)}/thanks`;
}

// Any case: an uppercase id or slug (a hand-typed link) redirects to the lowercase address.
const SEGMENT = /^([A-Za-z0-9]{8})(?:-([A-Za-z0-9-]*))?$/;

/** The `<publicId>-<slug>` segment of a job's address, or null when it can't be one (→ 404 without asking the ERP). */
export function parseJobSegment(segment: string): { publicId: string; slug: string | null } | null {
  const match = SEGMENT.exec(segment);
  if (!match) return null;
  return { publicId: match[1]!, slug: match[2] ?? null };
}

/**
 * A text in the page's language, or — missing there — in the other one, marked so the block gets
 * that language's `lang` and `dir` (plan → i18n: an English description in the Arabic page reads
 * left to right). Null when neither language has it.
 */
export function textIn(
  text: { en: string | null; ar: string | null },
  locale: Locale,
): { text: string; lang: Locale; fallback: boolean } | null {
  const own = text[locale]?.trim();
  if (own) return { text: own, lang: locale, fallback: false };
  const other = otherLocale(locale);
  const theirs = text[other]?.trim();
  return theirs ? { text: theirs, lang: other, fallback: true } : null;
}

export type DeadlineState = { kind: 'none' } | { kind: 'left'; days: number; soon: boolean };

/** What the deadline says on an open job: none, or the days left (0 = the last day), "soon" at 7 or fewer. */
export function deadlineState(job: Pick<WebsiteJobSummary, 'deadline'>, today: string): DeadlineState {
  if (!job.deadline) return { kind: 'none' };
  const days = Math.max(0, daysUntil(job.deadline, today));
  return { kind: 'left', days, soon: days <= DEADLINE_SOON_DAYS };
}

/** "New" for a week after publishing (school clock). */
export function isNewJob(job: Pick<WebsiteJobSummary, 'publishedAt'>, today: string): boolean {
  const published = schoolToday(new Date(job.publishedAt));
  const age = daysUntil(today, published);
  return age >= 0 && age < NEW_FOR_DAYS;
}

/**
 * Whether the job page shows the closed state: the ERP says CLOSED (also past the deadline before
 * the nightly close — the contract answers CLOSED then). Its page is `noindex` and offers no Apply.
 */
export function isClosed(job: Pick<WebsiteJobDetail, 'status'>): boolean {
  return job.status === 'CLOSED';
}

/** How many pages `total` jobs make at `limit` a page (at least 1). */
export function pageCount(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, limit)));
}

/**
 * The list's `?page=` as a page number: absent → 1; a whole number 1–1000 → it; anything else →
 * null (the page redirects to the first page, so junk never becomes a cache key).
 */
export function parsePageParam(raw: string | string[] | undefined): number | null {
  if (raw === undefined) return 1;
  if (Array.isArray(raw) || !/^[1-9]\d{0,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 1000 ? n : null;
}
