import { Injectable, Logger } from '@nestjs/common';
import {
  ApplicationDeletionReason,
  AuditEntityType,
  notificationDedupeKey,
  RecruitmentSettingKey,
  schoolDayOf,
  type IsoDate,
} from '@school-erp/shared';
import { AuditService } from '../../../core/audit';
import { JobRunFailedError, jobFailureText, ScheduledJob, type JobHandler, type JobRunReport } from '../../../core/jobs';
import { NotificationsService } from '../../../core/notifications';
import { FileStorageService, SettingsService } from '../../../core/settings';
import { AfterCommit } from '../../../database/transactions';
import { nextDay, startOfSchoolDay } from '../jobs/jobs.pure';
import { ApplicationsRepository } from './repositories/applications.repository';
import { RetentionRepository } from './repositories/retention.repository';
import {
  dueForPurge,
  isOrphanToSweep,
  orphanSweepRefusal,
  purgeRunSummary,
  retentionCutoffDay,
  type PurgeRunCounts,
} from './retention.pure';
import { RECRUITMENT_CV_FOLDER } from './services/application-intake.service';
import { CvFileRemover } from './services/cv-file-remover';

export const RECRUITMENT_PURGE_JOB = 'recruitment.applications.purge';

/** Records one failed item: its label (ids, never values) and its failure text. */
type Fail = (what: string, e: unknown) => void;

/**
 * The nightly retention purge (§12 → Privacy; spec → Retention and the deletion job, F6; plan T7), at
 * 03:15 school time (Africa/Cairo) under the runner's advisory lock — a second container's run is
 * `skipped` (E43). Three steps, each on its own — one that can't even read its list is recorded and
 * the next still runs:
 *
 * 1. **CV files left marked** (`cv_pending_delete`: a file that wouldn't delete on an earlier night,
 *    or after a Delete now) are deleted again; the link is cleared once the file is really gone (E42).
 * 2. **Due applications** — Rejected or Withdrawn, latest decision day + N months (the setting, 1–36)
 *    today **or earlier** on the school's calendar, month ends clamped (E37, E38) — each in its own
 *    transaction, re-checked under its row lock: answers, notes and ratings deleted, the personal
 *    fields cleared, deleted at set, reason "retention rule" (`ApplicationsRepository.purge`, Delete
 *    now's own), its "new application" item resolved if still open (G-15: normally already), one
 *    `recruitment.application.purge` entry by the System, by reference. Its CV file is deleted after
 *    the commit (`CvFileRemover`, Delete now's own); a failure leaves it marked for the next night.
 *    Hired and in-progress applications are never touched (E41); a reopened one has no decided at (E39).
 * 3. **The orphan sweep** (T4 security review): files in `recruitment-cvs` that no application row
 *    points at and that are older than 24 hours — what a crash between the CV write and the
 *    rollback can leave — are deleted. **Safety valve**: when no row points at any stored file (a
 *    database restored behind the uploads, the wrong `DATABASE_URL`), or the sweep would delete more
 *    than 50 files or 10% of the folder, nothing is deleted and the run fails with the counts.
 *
 * Idempotent (a second run finds nothing due), catches up after missed nights (due = today or
 * earlier), and one failure never stops the others. The run's `job_runs` row keeps the counts; a run
 * with failures is `failed`, naming the failed ids first (then the stacks — kept to 4,000
 * characters), and reported once.
 */
@ScheduledJob({ name: RECRUITMENT_PURGE_JOB, cron: '15 3 * * *' })
@Injectable()
export class ApplicationsPurgeJob implements JobHandler {
  private readonly logger = new Logger(ApplicationsPurgeJob.name);

  constructor(
    private readonly retention: RetentionRepository,
    private readonly applications: ApplicationsRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly files: FileStorageService,
    private readonly cvFiles: CvFileRemover,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** The moment of the run (a test fixes it). */
  now(): Date {
    return new Date();
  }

  async run(): Promise<JobRunReport> {
    const now = this.now();
    const counts: PurgeRunCounts = { purged: 0, cvDeleted: 0, cvRetried: 0, orphansDeleted: 0, failed: 0 };
    const failed: string[] = [];
    const stacks: string[] = [];
    const fail: Fail = (what, e) => {
      failed.push(what);
      stacks.push(`${what}: ${jobFailureText(e)}`);
    };

    await this.step('cv retry', fail, () => this.retryMarkedCvs(counts, fail));
    await this.step('purge', fail, () => this.purgeDue(now, counts, fail));
    await this.step('orphan sweep', fail, () => this.sweepOrphans(now, counts, fail));

    counts.failed = failed.length;
    const summary = purgeRunSummary(counts);
    if (failed.length) {
      // The ids first, then the counts, then the stacks: the run's record keeps 4,000 characters,
      // and the ids are what the next step needs. Ids and codes only (Errors).
      throw new JobRunFailedError(
        `Retention purge failed for ${failed.length} item(s): ${failed.join(', ')}\n${summary}\n${stacks.join('\n')}`,
        summary,
      );
    }
    if (counts.purged || counts.cvRetried || counts.orphansDeleted) this.logger.log(`${summary} (${schoolDayOf(now)})`);
    return { summary };
  }

  /** Runs one step; a step that fails as a whole (its list unreadable) is one failed item. */
  private async step(name: string, fail: Fail, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      // not reported: here — collected, and the run throws them all at its end (JobRunner reports it).
      fail(name, e);
    }
  }

  /** 1. The CV files earlier nights (or Delete now) couldn't delete. */
  private async retryMarkedCvs(counts: PurgeRunCounts, fail: Fail): Promise<void> {
    for (const { id, cvUrl } of await this.retention.pendingCvDeletes()) {
      try {
        await this.cvFiles.remove(id, cvUrl);
        counts.cvRetried++;
      } catch (e) {
        // not reported: here — collected, and the run throws them all at its end (JobRunner reports it).
        fail(`cv ${id}`, e);
      }
    }
  }

  /** 2. What is due tonight, each in its own transaction. */
  private async purgeDue(now: Date, counts: PurgeRunCounts, fail: Fail): Promise<void> {
    const today = schoolDayOf(now);
    const months = (await this.settings.getValues([RecruitmentSettingKey.RETENTION_MONTHS]))[
      RecruitmentSettingKey.RETENTION_MONTHS
    ];
    const decidedBefore = startOfSchoolDay(nextDay(retentionCutoffDay(today, months)));
    for (const id of await this.retention.dueIds(decidedBefore)) {
      let purged: { cvUrl: string | null } | null;
      try {
        purged = await this.afterCommit.inTransaction(() => this.purgeOne(id, today, months, now));
      } catch (e) {
        // not reported: here — collected, and the run throws them all at its end (JobRunner reports it).
        fail(`application ${id}`, e);
        continue;
      }
      if (!purged) continue;
      counts.purged++;
      if (!purged.cvUrl) continue;
      try {
        await this.cvFiles.remove(id, purged.cvUrl);
        counts.cvDeleted++;
      } catch (e) {
        // The record is cleared; the file stays marked (`cv_pending_delete`) for the next night.
        // not reported: here — collected, and the run throws them all at its end (JobRunner reports it).
        fail(`cv ${id}`, e);
      }
    }
  }

  /**
   * 3. Files no application points at, older than the grace period — unless the safety valve holds.
   * The folder is listed before the links are read, so a file whose application commits in between
   * is seen as in use.
   */
  private async sweepOrphans(now: Date, counts: PurgeRunCounts, fail: Fail): Promise<void> {
    const stored = await this.files.listWithTimes(RECRUITMENT_CV_FOLDER);
    const inUse = await this.retention.cvUrlsInUse();
    const orphans = stored.filter((file) => isOrphanToSweep(file, inUse, now));
    const refusal = orphanSweepRefusal({
      stored: stored.length,
      referenced: stored.filter((file) => inUse.has(file.url)).length,
      toDelete: orphans.length,
    });
    if (refusal) {
      counts.orphansHeld = orphans.length;
      fail(refusal, new Error('orphan sweep safety valve'));
      return;
    }
    for (const file of orphans) {
      try {
        if ((await this.files.discard(file.url)) === 'not-ours') throw new Error('not a stored file address');
        counts.orphansDeleted++;
      } catch (e) {
        // not reported: here — collected, and the run throws them all at its end (JobRunner reports it).
        fail(`orphan ${file.name}`, e);
      }
    }
  }

  /**
   * Purges one application under its row lock (the job's row shared first, as every application
   * write does). Null: no longer due — reopened, deleted by Delete now, or not due after all.
   */
  private async purgeOne(id: string, today: IsoDate, months: number, now: Date): Promise<{ cvUrl: string | null } | null> {
    const jobId = await this.applications.jobIdOf(id);
    if (!jobId) return null;
    await this.applications.lockJobShared(jobId);
    await this.applications.lock([id]);
    const row = await this.retention.candidate(id);
    if (!row) return null;
    const decidedDay = row.decidedAt ? schoolDayOf(row.decidedAt) : null;
    if (!dueForPurge({ stage: row.stage, decidedDay, deleted: row.deletedAt !== null }, today, months)) return null;

    await this.applications.purge(id, {
      at: now,
      reason: ApplicationDeletionReason.RETENTION_RULE,
      note: null,
      hasCv: row.cvUrl !== null,
    });
    // Normally already resolved when it left New (G-15); resolving again changes nothing.
    await this.notifications.resolve({
      type: 'recruitment.application.received',
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: row.jobId },
      dedupeKey: notificationDedupeKey('recruitment.application.received', id),
      resolution: 'done',
      byUserId: null,
      now,
    });
    // The reference only: never the applicant's name or contact (spec → Audit).
    await this.audit.record({
      action: 'recruitment.application.purge',
      entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id, label: row.reference },
      before: { deleted: false },
      after: { deleted: true, deletionReason: ApplicationDeletionReason.RETENTION_RULE },
      actor: null,
    });
    return { cvUrl: row.cvUrl };
  }
}
