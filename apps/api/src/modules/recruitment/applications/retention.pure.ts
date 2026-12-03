import { PURGEABLE_STAGES, type ApplicationStage, type IsoDate } from '@school-erp/shared';

/*
 * The retention rule (spec → Privacy → Retention and the deletion job; §12; plan T7): a Rejected or
 * Withdrawn application is deleted once its decision day plus N months is today or earlier, on the
 * school's calendar. A day the target month lacks counts as its last day (31 Aug + 6 → 28 Feb, or
 * 29 Feb in a leap year — the probation rule, §3; G-14). Pure: no clock, no database.
 */

/** Days in a month (`month` 1–12). */
function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `day` moved by `months` calendar months, a missing day clamped to the month's last (31 Aug + 6 → 29 Feb 2028). */
export function addMonthsClamped(day: IsoDate, months: number): IsoDate {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${year}-${pad(month)}-${pad(Math.min(d, daysIn(year, month)))}`;
}

/** The day an application decided on `decidedDay` is deleted by the 03:15 run: decision day + N months. */
export function retentionDueDay(decidedDay: IsoDate, months: number): IsoDate {
  return addMonthsClamped(decidedDay, months);
}

/**
 * The latest decision day that is due on `today` — every application decided on it or earlier is
 * due, every later one isn't (the query's bound; the job re-checks each with `retentionDueDay`).
 * When `today` is its month's last day, every day of the month N months back is due (29, 30 and
 * 31 Aug all reach 28 Feb 2027); otherwise the same day N months back, clamped.
 */
export function retentionCutoffDay(today: IsoDate, months: number): IsoDate {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const back = addMonthsClamped(`${y}-${pad(m)}-01`, -months);
  const [by, bm] = back.split('-').map(Number) as [number, number];
  const lastOfBack = daysIn(by, bm);
  const day = d === daysIn(y, m) ? lastOfBack : Math.min(d, lastOfBack);
  return `${by}-${pad(bm)}-${pad(day)}`;
}

/** What the purge needs of an application to decide (read under its row lock). */
export interface RetentionRow {
  stage: ApplicationStage;
  /** The school day of its latest decision; null once reopened (G-8) or never decided. */
  decidedDay: IsoDate | null;
  deleted: boolean;
}

/**
 * Due for the retention purge on `today`: Rejected or Withdrawn, not deleted, and its latest decision
 * day + N months is today or earlier. Never Hired, never in progress (on a closed job too), never a
 * reopened one (its decided at is cleared, G-8).
 */
export function dueForPurge(row: RetentionRow, today: IsoDate, months: number): boolean {
  if (row.deleted || row.decidedDay === null || !PURGEABLE_STAGES.includes(row.stage)) return false;
  return retentionDueDay(row.decidedDay, months) <= today;
}

/** What one night's run did, for its `job_runs` row. Counts only. */
export interface PurgeRunCounts {
  purged: number;
  cvDeleted: number;
  cvRetried: number;
  orphansDeleted: number;
  failed: number;
}

/** `purged 2; CV files deleted 2; CV deletions retried 1; orphan files deleted 0; failed 0`. */
export function purgeRunSummary(c: PurgeRunCounts): string {
  return [
    `purged ${c.purged}`,
    `CV files deleted ${c.cvDeleted}`,
    `CV deletions retried ${c.cvRetried}`,
    `orphan files deleted ${c.orphansDeleted}`,
    `failed ${c.failed}`,
  ].join('; ');
}

/** How long a file in the CV folder no application points at is kept: a submission may still be in flight. */
export const ORPHAN_CV_GRACE_MS = 24 * 60 * 60 * 1000;

/** A stored file no application row points at, older than the grace period. */
export function isOrphanToSweep(
  file: { url: string; modifiedAt: Date },
  referenced: ReadonlySet<string>,
  now: Date,
): boolean {
  return !referenced.has(file.url) && now.getTime() - file.modifiedAt.getTime() >= ORPHAN_CV_GRACE_MS;
}
