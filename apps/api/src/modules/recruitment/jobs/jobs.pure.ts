import { createHash } from 'node:crypto';
import {
  AuditEntityType,
  ErrorCode,
  JobStatus,
  jobPublishSchema,
  PermissionScope,
  notificationDedupeKey,
  schoolDayOf,
  type IsoDate,
  type JobQuestionType,
  type NotificationTypeKey,
} from '@school-erp/shared';
import type { UserScope } from '../../../core/permissions';

/*
 * Job posts' rules (§12, spec → Job post; plan T2). Pure: no database, no request, no clock of its
 * own — "now" is always passed in, so every rule is tested on fixed instants (the deadline day's
 * 23:59 and the next day's 00:01 Cairo, in winter and in summer time).
 */

// ── The school's clock ──────────────────────────────────────────────────────

/** `2027-01-14` → `2027-01-15` (calendar arithmetic, no time zone involved). */
export function nextDay(day: IsoDate): IsoDate {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * The first instant of a school day (Cairo). Found on the clock itself — the earliest instant whose
 * school day is `day` — so it is right on the days summer time starts (midnight skipped: the day
 * starts at 01:00) and ends (an hour repeated), whatever Egypt's rules become.
 */
export function startOfSchoolDay(day: IsoDate): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(y, m - 1, d);
  // Cairo is never more than 14 hours from UTC: the day starts within this window.
  let lo = utcMidnight - 14 * 3_600_000;
  let hi = utcMidnight + 14 * 3_600_000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (schoolDayOf(new Date(mid)) >= day) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/** The last instant of a school day: 23:59:59.999 Cairo (G-11's "closed at" of a deadline close). */
export function endOfSchoolDay(day: IsoDate): Date {
  return new Date(startOfSchoolDay(nextDay(day)).getTime() - 1);
}

// ── Accepting, closing ──────────────────────────────────────────────────────

/** What the clock rules look at. `deadline` is the last day applications are accepted, or null. */
export interface JobClock {
  status: JobStatus;
  deadline: IsoDate | null;
  closedAt: Date | null;
}

/** The deadline has passed on `today` (the school's day): it was yesterday or earlier. */
export function deadlinePassed(deadline: IsoDate | null, today: IsoDate): boolean {
  return deadline !== null && deadline < today;
}

/**
 * Whether the job takes an application at `now` (spec → F5): Open, and the school's today is on or
 * before the deadline — 23:59:59 Cairo on the deadline day is accepted, 00:00:01 the next day isn't,
 * even before the nightly close has run (edge case 1, E15).
 */
export function acceptingOn(job: Pick<JobClock, 'status' | 'deadline'>, now: Date): boolean {
  return job.status === JobStatus.OPEN && !deadlinePassed(job.deadline, schoolDayOf(now));
}

/**
 * When the job stopped accepting, as every reader sees it (G-11): a closed (or archived) job's
 * stored `closedAt`; an Open job past its deadline the deadline day's end — before the nightly close
 * has run too, so nobody ever sees it closed without a `closedAt`; otherwise null.
 */
export function effectiveClosedAt(job: JobClock, now: Date): Date | null {
  if (job.status === JobStatus.CLOSED || job.status === JobStatus.ARCHIVED) return job.closedAt;
  if (
    job.status === JobStatus.OPEN &&
    job.deadline &&
    deadlinePassed(job.deadline, schoolDayOf(now))
  ) {
    return endOfSchoolDay(job.deadline);
  }
  return null;
}

/** For the nightly close (T3): an Open job whose deadline was yesterday or earlier (E13). */
export function dueForDeadlineClose(
  job: Pick<JobClock, 'status' | 'deadline'>,
  today: IsoDate,
): boolean {
  return job.status === JobStatus.OPEN && deadlinePassed(job.deadline, today);
}

/** For the nightly close (T3): a deadline close's `closedAt` — the end of the deadline day (G-11). */
export function deadlineClosedAt(deadline: IsoDate): Date {
  return endOfSchoolDay(deadline);
}

// ── Status actions ──────────────────────────────────────────────────────────

/** What a person can do to a job. Copy works from any status (G-17) and isn't here. */
export type JobAction = 'edit' | 'publish' | 'close' | 'reopen' | 'archive' | 'delete';

/** Do it, do nothing (a second click: 200, no change, no entry — E3), or refuse with a code. */
export type JobActionOutcome =
  { kind: 'apply' } | { kind: 'noop' } | { kind: 'refuse'; code: ErrorCode };

const APPLY = { kind: 'apply' } as const;
const NOOP = { kind: 'noop' } as const;
const refuse = (code: ErrorCode) => ({ kind: 'refuse', code }) as const;
/** The screen showed another status: someone else acted since (409, naming who and when). */
const STALE = refuse(ErrorCode.JOB_STATUS_CHANGED);
const ARCHIVED = refuse(ErrorCode.JOB_ARCHIVED);

/**
 * The allowed transitions (spec → Status):
 *
 * ```
 * Draft ──publish──▶ Open ──close──▶ Closed ──archive──▶ Archived
 *   └─delete           ▲                 │
 *                      └─────reopen──────┘
 * ```
 *
 * Repeating the action the job is already past is a no-op (publish an Open job, close a Closed
 * one, reopen an Open one, archive an Archived one). Anything on an Archived job is
 * `JOB_ARCHIVED` (E7, G-1); deleting anything but a draft is `JOB_NOT_DRAFT` (E8); any other
 * mismatch means the screen was stale — `JOB_STATUS_CHANGED`.
 */
export function jobActionOutcome(status: JobStatus, action: JobAction): JobActionOutcome {
  if (action === 'delete')
    return status === JobStatus.DRAFT ? APPLY : refuse(ErrorCode.JOB_NOT_DRAFT);
  if (status === JobStatus.ARCHIVED) return action === 'archive' ? NOOP : ARCHIVED;
  switch (action) {
    case 'edit':
      return APPLY;
    case 'publish':
      return status === JobStatus.DRAFT ? APPLY : status === JobStatus.OPEN ? NOOP : STALE;
    case 'close':
      return status === JobStatus.OPEN ? APPLY : status === JobStatus.CLOSED ? NOOP : STALE;
    case 'reopen':
      return status === JobStatus.CLOSED ? APPLY : status === JobStatus.OPEN ? NOOP : STALE;
    case 'archive':
      return status === JobStatus.CLOSED ? APPLY : STALE;
  }
}

/** The HTTP status each refusal answers with. */
export function refusalStatus(code: ErrorCode): number {
  switch (code) {
    case ErrorCode.JOB_NOT_FOUND:
      return 404;
    case ErrorCode.JOB_DEADLINE_PASSED:
    case ErrorCode.LIST_ITEM_HIDDEN:
    case ErrorCode.FOREIGN_KEY_VIOLATION:
    case ErrorCode.VALIDATION_FAILED:
    case ErrorCode.INVALID_OTHER_STAGES:
      return 400;
    default:
      return 409;
  }
}

// ── Publish and edit checks ─────────────────────────────────────────────────

/** The fields publishing (and an edit of a published job) checks. */
export interface PublishableJob {
  titleEn: string;
  titleAr: string;
  departmentId: string | null;
  employmentType: string | null;
  openings: number;
  descriptionEn: string | null;
  descriptionAr: string | null;
}

/**
 * Why the job can't be on the website yet (F1): both titles, the department, the employment type and
 * a description in at least one language — one line per failing field, `field: why`, the same shape
 * as every 400 `VALIDATION_FAILED` (E2). Empty: publishable. The deadline is checked apart
 * (`JOB_DEADLINE_PASSED`), after these (scenario 1: the fields first).
 */
export function publishProblems(job: PublishableJob): string[] {
  const result = jobPublishSchema.safeParse(job);
  if (result.success) return [];
  return result.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`);
}

/**
 * Publishing's deadline rule (E1, E4): the deadline is empty, or today or later on the school's
 * clock. A deadline of today is fine: it accepts until 23:59:59.
 */
export function deadlineRefusal(deadline: IsoDate | null, today: IsoDate): ErrorCode | null {
  return deadlinePassed(deadline, today) ? ErrorCode.JOB_DEADLINE_PASSED : null;
}

// ── Questions ───────────────────────────────────────────────────────────────

/** A question as stored. */
export interface StoredQuestion {
  id: string;
  labelEn: string;
  labelAr: string;
  type: JobQuestionType;
  required: boolean;
}

/** A question as sent: `id` names an existing one. */
export interface QuestionInput {
  id?: string;
  labelEn: string;
  labelAr: string;
  type: JobQuestionType;
  required: boolean;
}

/**
 * What an edit does to the questions (spec → Job question): `none`; only `labels` corrected; or
 * `structure` — one added, removed, reordered, retyped or made required / optional — which is
 * refused once the job has an application (409 `JOB_QUESTIONS_LOCKED`, E9). An id that isn't one of
 * the job's questions is `unknown` (400: it belongs to another job, or never existed).
 */
export function questionsChange(
  stored: readonly StoredQuestion[],
  sent: readonly QuestionInput[],
): 'none' | 'labels' | 'structure' | 'unknown' {
  const byId = new Map(stored.map((q) => [q.id, q]));
  if (sent.some((q) => q.id !== undefined && !byId.has(q.id))) return 'unknown';
  if (new Set(sent.map((q) => q.id).filter(Boolean)).size !== sent.filter((q) => q.id).length)
    return 'unknown';
  if (sent.length !== stored.length) return 'structure';
  let labels = false;
  for (let i = 0; i < sent.length; i++) {
    const s = sent[i];
    const q = stored[i];
    if (s.id !== q.id || s.type !== q.type || s.required !== q.required) return 'structure';
    if (s.labelEn !== q.labelEn || s.labelAr !== q.labelAr) labels = true;
  }
  return labels ? 'labels' : 'none';
}

// ── Openings, archiving ─────────────────────────────────────────────────────

/** Hired applications have reached the openings (spec → Openings filled): suggest closing; nothing automatic. */
export function openingsFilled(hired: number, openings: number): boolean {
  return hired >= openings;
}

/**
 * Archiving a Closed job (S4, G-1): refused while any application is still in progress (new through
 * offer, `params.count`), then while any hired application has no employee record.
 */
export function archiveRefusal(counts: {
  inProgress: number;
  hiredWithoutEmployee: number;
}): { code: ErrorCode; count: number } | null {
  if (counts.inProgress > 0)
    return { code: ErrorCode.JOB_HAS_OPEN_APPLICATIONS, count: counts.inProgress };
  if (counts.hiredWithoutEmployee > 0) {
    return { code: ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE, count: counts.hiredWithoutEmployee };
  }
  return null;
}

// ── Scope ───────────────────────────────────────────────────────────────────

/**
 * Which jobs a recruitment key covers for a user (spec → New permissions, §2): `all` every job;
 * `own_stage` the jobs of the user's stages — their linked employee's main stage and "also teaches
 * in" (G-21), from core's `scopeFor` — never a job with no stage (or the "no stage" entry); `own_team`
 * and `self` reach no job (jobs have no team or owner); not held → none.
 */
export type JobScope =
  { kind: 'all' } | { kind: 'none' } | { kind: 'stages'; stageIds: readonly string[] };

export const ALL_JOBS: JobScope = { kind: 'all' };
export const NO_JOBS: JobScope = { kind: 'none' };

export function toJobScope(scope: UserScope | null): JobScope {
  if (!scope) return NO_JOBS;
  if (scope.scope === PermissionScope.ALL) return ALL_JOBS;
  if (scope.scope === PermissionScope.OWN_STAGE && scope.stageIds.length > 0) {
    return { kind: 'stages', stageIds: scope.stageIds };
  }
  return NO_JOBS;
}

/** A stage as the scope checks read it: its id, and whether it is the "no stage" entry. */
export interface ScopeStage {
  id: string;
  isNoStage: boolean;
}

/**
 * A job's stages as the scope checks read them (owner, 2026-12-05): the main stage and the other
 * stages ("also teaches in"), as Prisma selects them (`otherStages: { stage }`).
 */
export interface JobStageRefs {
  stage: ScopeStage | null;
  otherStages: readonly { stage: ScopeStage }[];
}

/** The ids of the job's real stages, main first — never the "no stage" entry (it reaches nobody by stage). */
export function jobStageIds(job: JobStageRefs): string[] {
  return [job.stage, ...job.otherStages.map((s) => s.stage)].flatMap((s) => (s && !s.isNoStage ? [s.id] : []));
}

/** Whether a job is in the scope: a stage scope covers it when its main **or** any other stage is one of the scope's. */
export function jobInScope(scope: JobScope, job: JobStageRefs): boolean {
  switch (scope.kind) {
    case 'all':
      return true;
    case 'none':
      return false;
    case 'stages':
      return jobStageIds(job).some((id) => scope.stageIds.includes(id));
  }
}

/** The narrower of two scopes (a write needs the view key's reach too). */
export function intersectScopes(a: JobScope, b: JobScope): JobScope {
  if (a.kind === 'none' || b.kind === 'none') return NO_JOBS;
  if (a.kind === 'all') return b;
  if (b.kind === 'all') return a;
  const ids = a.stageIds.filter((id) => b.stageIds.includes(id));
  return ids.length > 0 ? { kind: 'stages', stageIds: ids } : NO_JOBS;
}

// ── Other stages ────────────────────────────────────────────────────────────

/**
 * The job's other stages after a write (owner, 2026-12-05; the employee's rule, §3). `requested`
 * undefined = not sent: the current ones stay, less the main stage if it just became one of them.
 * Sent: each once, never the main stage, each known, and a hidden one only if the job already had it
 * (a newly picked stage must be shown, G-20). `stages` holds whether each requested id is visible
 * (absent = unknown). Returns the ids in the order sent, or the refusal.
 */
export function resolveOtherStages(input: {
  mainStageId: string | null;
  requested: readonly string[] | undefined;
  current: readonly string[];
  stages: ReadonlyMap<string, { isActive: boolean }>;
}): { ok: true; ids: string[] } | { ok: false; code: ErrorCode } {
  const { mainStageId, requested, current, stages } = input;
  if (requested === undefined) return { ok: true, ids: current.filter((id) => id !== mainStageId) };
  const unique = new Set(requested);
  if (unique.size !== requested.length || (mainStageId !== null && unique.has(mainStageId))) {
    return { ok: false, code: ErrorCode.INVALID_OTHER_STAGES };
  }
  for (const id of unique) {
    const state = stages.get(id);
    if (!state || (!state.isActive && !current.includes(id))) return { ok: false, code: ErrorCode.INVALID_OTHER_STAGES };
  }
  return { ok: true, ids: [...requested] };
}

/** Whether two lists of ids hold the same ids, whatever their order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

// ── Audit ───────────────────────────────────────────────────────────────────

/**
 * A long text in an audit snapshot (spec → Audit: descriptions as "changed"): never the text, only
 * a short fingerprint, so an edit shows as a change and nothing of the text is kept. Null when empty.
 */
export function textMark(text: string | null | undefined): string | null {
  if (!text) return null;
  return `#${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;
}

/** The job's name in the audit log: both titles; a draft without one shows the other, or its public id. */
export function jobAuditLabel(job: { titleEn: string; titleAr: string; publicId: string }): {
  en: string;
  ar: string;
} {
  return {
    en: job.titleEn || job.titleAr || job.publicId,
    ar: job.titleAr || job.titleEn || job.publicId,
  };
}

// ── The deadline close's notification (T3) ──────────────────────────────────

/** Sent when a job closes at its deadline (§11, G-16); resolved on reopen and archive. */
export const JOB_CLOSED_AT_DEADLINE =
  'recruitment.job.closed_at_deadline' as const satisfies NotificationTypeKey;

/**
 * The "closed at its deadline" notification of a job — the same whoever closed it (the nightly run,
 * or HR by hand after the deadline: lead, 2026-12-03): the job's title and how many applications
 * are still in progress, New through Offer (G-16; zero → the title alone), never an applicant. The
 * dedupe key names the job and its closed at, so one close tells each person once.
 */
export function closedAtDeadlineNotice(
  job: { id: string; label: { en: string; ar: string } },
  closedAt: Date,
  inProgress: number,
) {
  return {
    type: JOB_CLOSED_AT_DEADLINE,
    subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: job.id },
    params: { job: job.label, count: inProgress },
    dedupeKey: notificationDedupeKey(JOB_CLOSED_AT_DEADLINE, job.id, closedAt.toISOString()),
  };
}
