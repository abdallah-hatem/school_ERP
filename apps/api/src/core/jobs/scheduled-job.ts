import { DiscoveryService } from '@nestjs/core';

/** A scheduled job's name and clock (docs/ARCHITECTURE.md → Scheduled jobs). */
export interface JobDefinition {
  /** Unique, `<area>.<what>` (e.g. `login-attempts.cleanup`). Also the advisory lock's key. */
  name: string;
  /** A cron expression read on the school's clock (`SCHOOL_TIME_ZONE`), e.g. `0 3 * * *` = 03:00. */
  cron: string;
  /**
   * Default true: each run holds the job's advisory lock, so two containers never run it at once.
   * False for a job that is safe to run concurrently on its own (e.g. it claims rows with
   * `FOR UPDATE SKIP LOCKED`): the lock's transaction would hold a pooled connection for the whole
   * run while the job's own work needs another.
   */
  lock?: boolean;
}

/**
 * What a run did, in a line for its `job_runs` row (`summary`): counts and ids, never a value it saw
 * (Errors: ids and codes). E.g. `purged 3; CV files deleted 3; orphan files deleted 1`.
 */
export interface JobRunReport {
  summary: string;
}

/**
 * A run that failed but did part of its work: `summary` is kept on its `job_runs` row next to the
 * error, like a successful run's report.
 */
export class JobRunFailedError extends Error {
  constructor(
    message: string,
    readonly summary: string,
  ) {
    super(message);
    this.name = 'JobRunFailedError';
  }
}

/**
 * What a job does. Throwing marks the run `failed`; it never reaches the API. Returning `'idle'`
 * says it found nothing to do: the run is not recorded in `job_runs` (a frequent poll). Returning a
 * `JobRunReport` keeps its summary on the run's row.
 */
export interface JobHandler {
  run(): Promise<void | 'idle' | JobRunReport>;
}

/**
 * One item's failure for a run's record: the error's kind, its code (Prisma's `P2002`…) and where it
 * was thrown — not its message, which may quote a value it saw (a title, a name), and the record
 * keeps ids and codes only (Errors).
 */
export function jobFailureText(e: unknown): string {
  if (!(e instanceof Error)) return 'a non-Error value';
  const code = (e as { code?: unknown }).code;
  const frames = (e.stack ?? '').split('\n').filter((l) => l.trimStart().startsWith('at '));
  return [`${e.name}${typeof code === 'string' ? ` (${code})` : ''}`, ...frames].join('\n');
}

/**
 * Marks a provider as a scheduled job: `@ScheduledJob({ name, cron })` on a class that implements
 * `JobHandler`, listed in its module's providers. `JobRunner` finds it at boot.
 */
export const ScheduledJob = DiscoveryService.createDecorator<JobDefinition>();

export const JOB_RUN_STATUSES = ['success', 'failed'] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];

/**
 * What `JobRunner.run` did: ran it (and how it ended), skipped it — another API held the lock — or
 * ran it and it had nothing to do (`idle`, not recorded).
 */
export type JobRunOutcome = JobRunStatus | 'skipped' | 'idle';
