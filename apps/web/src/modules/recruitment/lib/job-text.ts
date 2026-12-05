import { ErrorCode, JobStatus, type IsoDate, type JobListItem, type JobPublishField } from '@school-erp/shared';
import type { StatusTone } from '@/shared/components/ui/status-pill';
import { apiErrorText } from '@/shared/lib/api-error';
import { formatDateTime } from '@/shared/lib/format';
import { localName, type Locale, type Translate } from '@/shared/lib/i18n';

/*
 * The jobs screens' rules for what they show (spec → Job post, Status): the status pill, the
 * deadline line, which actions a job offers in its status, and the words for a refusal — the
 * stale action's "who changed it, and when" above all. View only: the API decides every write.
 */

type I18n = { t: Translate; has: (key: string) => boolean; locale: Locale };

/** Draft (sunflower: not live yet), Open (green: on the website), Closed and Archived (grey; archived hollow). */
export const STATUS_LOOK: Record<JobStatus, { tone: StatusTone; hollow?: boolean }> = {
  [JobStatus.DRAFT]: { tone: 'accent' },
  [JobStatus.OPEN]: { tone: 'success' },
  [JobStatus.CLOSED]: { tone: 'neutral' },
  [JobStatus.ARCHIVED]: { tone: 'neutral', hollow: true },
};

/** The job's title in the page's language, the other one when it is missing, or "Untitled draft". */
export function jobTitle(job: Pick<JobListItem, 'titleEn' | 'titleAr'>, i18n: Pick<I18n, 't' | 'locale'>): string {
  const [first, second] = i18n.locale === 'ar' ? [job.titleAr, job.titleEn] : [job.titleEn, job.titleAr];
  return first.trim() || second.trim() || i18n.t('recruitment.jobs.untitled');
}

/**
 * Where the job is, in the page's language: its main stage then its other stages (owner,
 * 2026-12-05), "Primary · KG"; "Whole school" when it has none.
 */
export function jobStagesText(job: Pick<JobListItem, 'stage' | 'otherStages'>, i18n: Pick<I18n, 't' | 'locale'>): string {
  const names = [...(job.stage ? [job.stage] : []), ...job.otherStages].map((s) => localName(s, i18n.locale));
  return names.length > 0 ? names.join(' · ') : i18n.t('recruitment.jobs.wholeSchool');
}

/** Whole days from `today` to `day` (both `YYYY-MM-DD`, the school's calendar); negative once past. */
export function daysUntil(day: IsoDate, today: IsoDate): number {
  const utc = (d: IsoDate) => {
    const [y = 0, m = 1, dd = 1] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((utc(day) - utc(today)) / 86_400_000);
}

/** "Days left" turns red at 7 days or fewer (T10). */
export const DEADLINE_SOON_DAYS = 7;

/** What a job's deadline cell says under the date: days left (red when soon), passed, or nothing. */
export function deadlineState(
  job: Pick<JobListItem, 'status' | 'deadline'>,
  today: IsoDate,
): { kind: 'none' } | { kind: 'left'; days: number; soon: boolean } | { kind: 'passed' } | { kind: 'quiet' } {
  if (!job.deadline) return { kind: 'none' };
  // Only a job that can still take applications counts down; a closed or archived one just shows its date.
  if (job.status !== JobStatus.DRAFT && job.status !== JobStatus.OPEN) return { kind: 'quiet' };
  const days = daysUntil(job.deadline, today);
  if (days < 0) return { kind: 'passed' };
  return { kind: 'left', days, soon: days <= DEADLINE_SOON_DAYS };
}

export type JobActionId = 'edit' | 'publish' | 'close' | 'reopen' | 'rejectRemaining' | 'archive' | 'copy' | 'delete';

/** One action a job's row offers: absent when its status doesn't allow it; disabled with the reason when it can't run yet. */
export interface JobAbility {
  id: JobActionId;
  /**
   * The reason key and its values, when the action applies but can't run yet. `fields`: the draft's
   * missing fields, named in the reason's `{fields}` (the screen words them).
   */
  blocked?: { key: string; values?: Record<string, number>; fields?: readonly JobPublishField[] };
}

/**
 * The actions a job offers in its status (spec → Status; the time walk's "Actions shown"), only to
 * holders of `recruitment.jobs.manage`: Draft — Edit, Publish, Copy, Delete; Open — Edit, Close,
 * Copy; Closed — Edit, Reopen, Archive, Copy; Archived — Copy only (fully read-only, G-1).
 * None refuses on click: Publish waits, with what is missing, until the API says the draft is
 * `publishable` (every field publishing needs, a deadline not passed); Archive waits while
 * applications are in progress or a hire has no employee record (G-1). While applications are in
 * progress a Closed job also offers **Reject the remaining N** (plan T11, spec → Status: the bulk
 * reject dialog with "position filled", then archive) to whoever may also manage applications —
 * greyed past 200, which one bulk reject can't take (G-5).
 */
export function jobAbilities(
  job: Pick<JobListItem, 'status' | 'deadline' | 'applications' | 'publishable' | 'publishMissing' | 'hiredWithoutEmployee'>,
  { manage, today, rejectApplications = false }: { manage: boolean; today: IsoDate; rejectApplications?: boolean },
): JobAbility[] {
  if (!manage) return [];
  switch (job.status) {
    case JobStatus.DRAFT: {
      const passed = job.deadline !== null && daysUntil(job.deadline, today) < 0;
      const blocked = job.publishMissing.length
        ? { key: 'recruitment.jobs.reasons.publishMissing', fields: job.publishMissing }
        : passed || !job.publishable
          ? { key: 'recruitment.jobs.reasons.publishDeadlinePassed' }
          : undefined;
      return [{ id: 'edit' }, { id: 'publish', blocked }, { id: 'copy' }, { id: 'delete' }];
    }
    case JobStatus.OPEN:
      return [{ id: 'edit' }, { id: 'close' }, { id: 'copy' }];
    case JobStatus.CLOSED: {
      const { inProgress } = job.applications;
      const blocked =
        inProgress > 0
          ? { key: 'recruitment.jobs.reasons.archiveInProgress', values: { count: inProgress } }
          : job.hiredWithoutEmployee > 0
            ? { key: 'recruitment.jobs.reasons.archiveHires', values: { count: job.hiredWithoutEmployee } }
            : undefined;
      const remaining: JobAbility[] =
        rejectApplications && inProgress > 0
          ? [{ id: 'rejectRemaining' }]
          : [];
      return [{ id: 'edit' }, { id: 'reopen' }, ...remaining, { id: 'archive', blocked }, { id: 'copy' }];
    }
    case JobStatus.ARCHIVED:
      return [{ id: 'copy' }];
  }
}

const FIELD_LABEL: Record<JobPublishField, string> = {
  titleEn: 'recruitment.jobs.form.fields.titleEn',
  titleAr: 'recruitment.jobs.form.fields.titleAr',
  departmentId: 'recruitment.jobs.form.fields.department',
  employmentType: 'recruitment.jobs.form.fields.employmentType',
  description: 'recruitment.jobs.form.fields.description',
};

/** A blocked action's reason, worded: its values, and the missing fields by their labels in a list. */
export function blockedReason(blocked: NonNullable<JobAbility['blocked']>, i18n: Pick<I18n, 't' | 'locale'>): string {
  const separator = i18n.locale === 'ar' ? '، ' : ', ';
  const fields = blocked.fields?.map((f) => i18n.t(FIELD_LABEL[f])).join(separator);
  return i18n.t(blocked.key, { ...blocked.values, ...(fields ? { fields } : {}) });
}

/** What a stale action's 409 names: the status the job has now, who set it (a person, or the system) and when (T2). */
interface StaleParams {
  status?: string;
  by?: string;
  byKind?: 'person' | 'system';
  at?: string;
}

/**
 * Refusals that mean the job changed since the screen loaded it (a colleague, or the nightly
 * close): the status moved on, it was published or archived, or its first application arrived and
 * locked the questions. Each gets the stale notice with Reload, never a dialog left to retry.
 */
const STALE_CODES: readonly unknown[] = [
  ErrorCode.JOB_STATUS_CHANGED,
  ErrorCode.JOB_NOT_DRAFT,
  ErrorCode.JOB_ARCHIVED,
  ErrorCode.JOB_QUESTIONS_LOCKED,
];

/** Whether a failed write was refused because the job changed since the screen loaded it. */
export function isStale(res: { error?: unknown }): boolean {
  return STALE_CODES.includes(res.error);
}

/**
 * The text for a refused job write in the screen's language. A stale action says who changed the
 * job to which status and when when the API names them (409 `JOB_STATUS_CHANGED`: "Mona changed
 * this job to Closed on 3 Dec 2026, 2:15 PM…"; the nightly deadline close reads "System"); any other
 * stale refusal says the job changed, then its own reason. Any other code is its `errors.<CODE>`
 * message with its values.
 */
export function jobErrorText(res: { error?: unknown; message?: unknown; params?: unknown }, i18n: I18n): string {
  if (res.error === ErrorCode.JOB_STATUS_CHANGED) {
    const p = (res.params ?? {}) as StaleParams;
    const status = p.status && i18n.has(`recruitment.jobStatus.${p.status}`) ? i18n.t(`recruitment.jobStatus.${p.status}`) : '';
    if (status && p.at) {
      // The nightly deadline close (or a deleted user) is "System", in the screen's language.
      const name = p.byKind === 'system' || !p.by ? i18n.t('recruitment.jobs.stale.system') : p.by;
      return i18n.t('recruitment.jobs.stale.byPerson', { name, status, when: formatDateTime(p.at, i18n.locale) });
    }
    return i18n.t('recruitment.jobs.stale.generic');
  }
  if (isStale(res)) {
    const reason = apiErrorText(res, i18n);
    return [i18n.t('recruitment.jobs.stale.generic'), reason].filter(Boolean).join(' ');
  }
  return apiErrorText(res, i18n) || i18n.t('errors.INTERNAL_ERROR');
}

/** A block of a job's plain text: a paragraph (its lines), or a bulleted list (its items). */
export type TextBlock = { kind: 'paragraph'; lines: string[] } | { kind: 'bullets'; items: string[] };

const BULLET = /^\s*-\s+/;

/**
 * A job's plain text as the website shows it (spec → Why plain text): paragraphs split by an empty
 * line; lines starting with "- " are bullets, consecutive ones one list. Nobody's HTML is rendered —
 * the blocks become React elements.
 */
export function plainTextBlocks(text: string | null | undefined): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const chunk of (text ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let current: TextBlock | null = null;
    for (const raw of chunk.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const bullet = BULLET.test(raw) ? raw.replace(BULLET, '').trim() : null;
      if (bullet !== null) {
        if (current?.kind !== 'bullets') blocks.push((current = { kind: 'bullets', items: [] }));
        current.items.push(bullet);
      } else {
        if (current?.kind !== 'paragraph') blocks.push((current = { kind: 'paragraph', lines: [] }));
        current.lines.push(line);
      }
    }
  }
  return blocks;
}
