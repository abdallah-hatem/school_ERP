import { Injectable, Logger } from '@nestjs/common';
import {
  AuditEntityType,
  JobClosedHow,
  JobStatus,
  notificationDedupeKey,
  schoolDayOf,
  type IsoDate,
} from '@school-erp/shared';
import { toIsoDate } from '../../../common/utils/dates.util';
import { AuditService } from '../../../core/audit';
import { ScheduledJob, type JobHandler } from '../../../core/jobs';
import { NotificationsService } from '../../../core/notifications';
import { AfterCommit } from '../../../database/transactions';
import { deadlineClosedAt, dueForDeadlineClose, jobAuditLabel } from './jobs.pure';
import { JobsRepository } from './repositories/jobs.repository';

export const RECRUITMENT_CLOSE_DUE_JOB = 'recruitment.jobs.close_due';

/** The notification a deadline close sends (§11, G-16); resolved on reopen and archive (`JobsService`). */
export const JOB_CLOSED_AT_DEADLINE = 'recruitment.job.closed_at_deadline' as const;

/**
 * The nightly deadline close (§12, spec → F5, plan T3), at 00:05 school time (Africa/Cairo): every
 * Open job whose deadline was yesterday **or earlier** (E12, E13) is Closed — how = at the deadline,
 * closed at = the end of its deadline day, 23:59:59.999 Cairo (G-11), whatever night it runs — with
 * one `recruitment.job.close` entry by the System, and holders of `recruitment.jobs.manage` covering
 * the job are told, with how many applications are still in progress, New through Offer (G-16).
 *
 * - **Once per job**: the job's advisory lock (one container runs it), then each job's row lock and
 *   a re-check under it — a job closed by hand, reopened or archived meanwhile is left alone (E14),
 *   so a second run, or two runs racing, closes nothing twice. The dedupe key (`job_closed:<id>:
 *   <closedAt>`) makes the notification once per close too.
 * - **One transaction per job** (`afterCommit.inTransaction`): the close, its entry and its
 *   notification commit together; a job that fails rolls back alone, the others still close, and the
 *   run is recorded `failed` naming the failed job ids (the next night retries them).
 */
@ScheduledJob({ name: RECRUITMENT_CLOSE_DUE_JOB, cron: '5 0 * * *' })
@Injectable()
export class JobsCloseDueJob implements JobHandler {
  private readonly logger = new Logger(JobsCloseDueJob.name);

  constructor(
    private readonly repository: JobsRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** The moment of the run (a test fixes it). */
  now(): Date {
    return new Date();
  }

  async run(): Promise<void> {
    const now = this.now();
    const today = schoolDayOf(now);
    const due = await this.repository.dueForDeadlineClose(today);
    const failures: string[] = [];
    let closed = 0;
    for (const id of due) {
      try {
        if (await this.afterCommit.inTransaction(() => this.closeOne(id, today, now))) closed++;
      } catch (e) {
        // Ids only, never a title (Errors: ids and codes).
        failures.push(`job ${id}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      }
    }
    if (closed) this.logger.log(`${closed} job(s) closed at their deadline (${today})`);
    if (failures.length) {
      throw new Error(`Deadline close failed for ${failures.length} job(s):\n${failures.join('\n')}`);
    }
  }

  /** Closes one job at its deadline, under its row lock. False: no longer due (closed, reopened…). */
  private async closeOne(id: string, today: IsoDate, now: Date): Promise<boolean> {
    if (!(await this.repository.lock(id))) return false;
    const row = await this.repository.findById(id);
    const deadline = row?.deadline ? toIsoDate(row.deadline) : null;
    if (!row || !deadline || !dueForDeadlineClose({ status: row.status, deadline }, today)) {
      return false;
    }

    const closedAt = deadlineClosedAt(deadline);
    const after = await this.repository.update(id, {
      status: JobStatus.CLOSED,
      closedAt,
      closedHow: JobClosedHow.DEADLINE,
      statusChangedById: null,
      statusChangedAt: now,
    });
    const label = jobAuditLabel(after);
    await this.audit.record({
      action: 'recruitment.job.close',
      entity: { type: AuditEntityType.RECRUITMENT_JOB, id, label },
      before: { status: row.status, closedHow: null },
      after: { status: after.status, closedHow: after.closedHow },
      actor: null,
    });

    // Everything still in progress, New through Offer (G-16); the reader's own application too —
    // it is a fact about the job, and no applicant is named. Zero: the title alone.
    const { inProgress } = await this.repository.archiveCounts(id);
    await this.notifications.notify({
      type: JOB_CLOSED_AT_DEADLINE,
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: id },
      params: { job: label, count: inProgress },
      dedupeKey: notificationDedupeKey(JOB_CLOSED_AT_DEADLINE, id, closedAt.toISOString()),
      actorId: null,
      now,
    });
    return true;
  }
}
