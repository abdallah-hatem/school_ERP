import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationStage,
  AuditEntityType,
  ErrorCode,
  JobStatus,
  notificationDedupeKey,
  RECRUITMENT_LIMITS,
  type ApplicationDeleteNowParsed,
  type Application,
  type ApplicationMoveParsed,
  type ApplicationRejectParsed,
  type AuditAction,
  type BulkRejectParsed,
  type BulkRejectResult,
  type PermissionKey,
  type RejectRemainingParsed,
  type RejectRemainingResult,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { reportError } from '../../../../common/error-tracking';
import { AuditService } from '../../../../core/audit';
import { NotificationsService } from '../../../../core/notifications';
import { CvFileRemover } from './cv-file-remover';
import { AfterCommit } from '../../../../database/transactions';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import { jobInScope } from '../../jobs/jobs.pure';
import { JobsService } from '../../jobs/services/jobs.service';
import {
  decidedAtAfter,
  isOwnApplication,
  moveOutcome,
  planBulkReject,
  rejectOutcome,
  reopenOutcome,
  withdrawOutcome,
  type PipelineOutcome,
  type ReopenOutcome,
} from '../pipeline.pure';
import { ApplicationsRepository, type ApplicationRow, type StageData } from '../repositories/applications.repository';
import { ApplicationsService } from './applications.service';

const VIEW: PermissionKey = 'recruitment.applications.view';
const REVIEW: PermissionKey = 'recruitment.applications.review';
const MANAGE: PermissionKey = 'recruitment.applications.manage';
const SETTINGS: PermissionKey = 'recruitment.settings.edit';

const refused = (status: HttpStatus, code: ErrorCode) => new CodedException(status, code);

/** What a write found, locked, and may act on. */
export interface LockedApplication {
  row: ApplicationRow;
  /** The job's status as locked (archived refuses every write, G-1). */
  jobStatus: JobStatus;
}

/** How `lockForWrite` treats a deleted application and an archived job. */
interface WriteRules {
  /** Allow a deleted application (Delete now's second click is a no-op). Default: 409 `APPLICATION_DELETED`. */
  allowDeleted?: boolean;
  /** Allow an archived job (Delete now honours a privacy request on any job). Default: 409 `JOB_ARCHIVED`. */
  allowArchived?: boolean;
}

/**
 * The pipeline's writes (§12 → Working through applications; spec → The pipeline, Bulk reject; plan
 * T5): move, reject, withdraw, reopen, bulk reject, notes, ratings and Delete now.
 *
 * Every write, in the request's transaction:
 * - reads the application within reach of **all** its keys (the action's own and
 *   `recruitment.applications.view`) — outside, 404 like an unknown id (never 403);
 * - locks the job's row (shared: an archive waits) and then the application's row, and decides on
 *   what it finds there: one's own application → 409 `OWN_APPLICATION` (G-6); an archived job → 409
 *   `JOB_ARCHIVED` (G-1); a deleted application → 409 `APPLICATION_DELETED`;
 * - follows the stage table (`pipeline.pure.ts`) with the stage the screen showed: a repeat is a 200
 *   no-op without an entry, a stale screen 409 `APPLICATION_STAGE_CHANGED` naming who moved it and
 *   when, anything off the table 409 `APPLICATION_MOVE_NOT_ALLOWED`;
 * - writes one audit entry per application changed, labelled with the **reference only**;
 * - resolves the "new application" notification item ("done", with the mover) when it leaves New.
 * Dates come from `JobsService.now()` — one clock for the module, fixed by tests.
 */
@Injectable()
export class PipelineService {
  constructor(
    private readonly repository: ApplicationsRepository,
    private readonly applications: ApplicationsService,
    private readonly jobs: JobsService,
    private readonly access: RecruitmentAccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly cvFiles: CvFileRemover,
    private readonly afterCommit: AfterCommit,
  ) {}

  // ── single moves ───────────────────────────────────────────────────────────

  /**
   * One step forward or back (`MOVES`). A move to Interview may set its date and time and place
   * (left as they were when not sent). At Interview, the same move with a changed date / time or place
   * edits the interview (one entry, the changed fields as "changed"); with the same values it is a
   * no-op. Reaching Hired sets "decided at"; Hired → Offer clears it (G-8) and is refused once an
   * employee record exists (409 `APPLICATION_HAS_EMPLOYEE`). A move clears the stage a past decision
   * left, so a late Reopen is stale rather than a no-op.
   */
  async move(id: string, input: ApplicationMoveParsed): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, MANAGE);
      const interview = this.interviewChange(row, input);
      const changed = Object.keys(interview.data).length > 0;
      const outcome = moveOutcome(this.pipelineRow(row), input.fromStage, input.toStage, changed);
      if (!(await this.proceed(row, outcome, 'recruitment.application.move'))) return this.applications.get(id);

      if (row.stage === input.toStage) {
        // Already at Interview: only its date / time or place change.
        await this.repository.updateStage(id, interview.data);
        await this.record('recruitment.application.move', row, interview.before, interview.after);
        return this.applications.get(id);
      }
      const now = this.jobs.now();
      const data: StageData = { stage: input.toStage, decidedFromStage: null, ...interview.data, ...this.stamp(now) };
      const decidedAt = decidedAtAfter(row.stage, input.toStage, now);
      if (decidedAt !== undefined) data.decidedAt = decidedAt;
      const set = Object.fromEntries(Object.entries(interview.data).filter(([, v]) => v !== null).map(([k]) => [k, 'set']));
      await this.repository.updateStage(id, data);
      await this.record('recruitment.application.move', row, { stage: row.stage }, { stage: input.toStage, ...set });
      await this.leftNew(row);
      return this.applications.get(id);
    });
  }

  /**
   * The interview fields a move to Interview sends that differ from what is stored (undefined = not
   * sent = unchanged), and how the entry shows them: "set" before when there was a value, "changed"
   * after (the values themselves stay off the log).
   */
  private interviewChange(
    row: ApplicationRow,
    input: ApplicationMoveParsed,
  ): { data: Pick<StageData, 'interviewAt' | 'interviewPlace'>; before: Record<string, string | null>; after: Record<string, string | null> } {
    const data: Pick<StageData, 'interviewAt' | 'interviewPlace'> = {};
    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};
    if (input.toStage !== ApplicationStage.INTERVIEW) return { data, before, after };
    if (input.interviewAt !== undefined) {
      const next = input.interviewAt ? new Date(input.interviewAt) : null;
      if ((next?.getTime() ?? null) !== (row.interviewAt?.getTime() ?? null)) {
        data.interviewAt = next;
        before.interviewAt = row.interviewAt ? 'set' : null;
        after.interviewAt = next ? 'changed' : null;
      }
    }
    if (input.interviewPlace !== undefined) {
      const next = input.interviewPlace ?? null;
      if (next !== row.interviewPlace) {
        data.interviewPlace = next;
        before.interviewPlace = row.interviewPlace ? 'set' : null;
        after.interviewPlace = next ? 'changed' : null;
      }
    }
    return { data, before, after };
  }

  /** Reject with a reason (the note required with "other", checked by the schema — G-7). From New to Offer. */
  async reject(id: string, input: ApplicationRejectParsed): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, MANAGE);
      const outcome = rejectOutcome(this.pipelineRow(row), input.fromStage);
      if (!(await this.proceed(row, outcome, 'recruitment.application.reject'))) return this.applications.get(id);
      const now = this.jobs.now();
      await this.repository.updateStage(id, {
        stage: ApplicationStage.REJECTED,
        decidedFromStage: row.stage,
        decidedAt: now,
        rejectionReason: input.reason,
        rejectionNote: input.note ?? null,
        ...this.stamp(now),
      });
      await this.record(
        'recruitment.application.reject',
        row,
        { stage: row.stage },
        { stage: ApplicationStage.REJECTED, rejectionReason: input.reason, ...(input.note ? { rejectionNote: 'added' } : {}) },
      );
      await this.leftNew(row);
      return this.applications.get(id);
    });
  }

  /** Mark withdrawn (the applicant pulled out; HR records it). From New to Offer. */
  async withdraw(id: string, fromStage: ApplicationStage): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, MANAGE);
      const outcome = withdrawOutcome(this.pipelineRow(row), fromStage);
      if (!(await this.proceed(row, outcome, 'recruitment.application.withdraw'))) return this.applications.get(id);
      const now = this.jobs.now();
      await this.repository.updateStage(id, {
        stage: ApplicationStage.WITHDRAWN,
        decidedFromStage: row.stage,
        decidedAt: now,
        rejectionReason: null,
        rejectionNote: null,
        ...this.stamp(now),
      });
      await this.record('recruitment.application.withdraw', row, { stage: row.stage }, { stage: ApplicationStage.WITHDRAWN });
      await this.leftNew(row);
      return this.applications.get(id);
    });
  }

  /**
   * Reopen a Rejected or Withdrawn application, back to the stage it left; "decided at" cleared, so
   * the retention clock stops (G-8). Refused on an archived job and on a deleted application.
   */
  async reopen(id: string, fromStage: ApplicationStage): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, MANAGE);
      const outcome = reopenOutcome(this.pipelineRow(row), fromStage);
      if (!(await this.proceed(row, outcome, 'recruitment.application.reopen')) || outcome.kind !== 'apply') {
        return this.applications.get(id);
      }
      const now = this.jobs.now();
      const to = outcome.to;
      await this.repository.updateStage(id, {
        stage: to,
        decidedAt: null,
        rejectionReason: null,
        rejectionNote: null,
        ...this.stamp(now),
      });
      await this.record('recruitment.application.reopen', row, { stage: row.stage }, { stage: to });
      return this.applications.get(id);
    });
  }

  // ── bulk reject ────────────────────────────────────────────────────────────

  /**
   * Reject many of one job's applications with one reason (G-5), all or nothing (`planBulkReject`):
   * more than 200 → 400 `SELECTION_TOO_LARGE` (`params.count`); one's own application in it → 409
   * `OWN_APPLICATION`; any row hired, withdrawn or moved since the list loaded → 409
   * `APPLICATIONS_NOT_REJECTABLE` with those references in `data`; rows already Rejected are skipped.
   * An id that isn't one of the job's applications within reach is 404 for the whole action. One
   * entry per application rejected; each leaves New's notification item resolved.
   */
  async bulkReject(jobId: string, input: BulkRejectParsed): Promise<BulkRejectResult> {
    if (input.items.length > RECRUITMENT_LIMITS.bulkRejectMax) {
      throw CodedException.withParams(HttpStatus.BAD_REQUEST, ErrorCode.SELECTION_TOO_LARGE, { count: input.items.length });
    }
    return this.afterCommit.inTransaction(async () => {
      const job = await this.jobs.findInScope(jobId, VIEW, MANAGE);
      await this.repository.lockJobShared(job.id);
      const ids = input.items.map((i) => i.id);
      await this.repository.lock(ids, job.id);
      const locked = await this.jobs.findInScope(job.id, VIEW, MANAGE);
      if (locked.status === JobStatus.ARCHIVED) throw refused(HttpStatus.CONFLICT, ErrorCode.JOB_ARCHIVED);
      const rows = await this.repository.findForBulk(job.id, ids);
      if (rows.length !== ids.length) throw new NotFoundException();
      const byId = new Map(rows.map((r) => [r.id, r]));
      const own = await this.access.ownContact();
      const plan = planBulkReject(
        input.items.map((item) => {
          const row = byId.get(item.id)!;
          return { id: row.id, reference: row.reference, fromStage: item.fromStage, stage: row.stage, own: isOwnApplication(own, row) };
        }),
      );
      if (plan.kind === 'refuse') {
        if (plan.code === ErrorCode.APPLICATIONS_NOT_REJECTABLE) {
          throw CodedException.withData(HttpStatus.CONFLICT, plan.code, { count: plan.references?.length ?? 0 }, plan.references ?? []);
        }
        if (plan.code === ErrorCode.SELECTION_TOO_LARGE) {
          throw CodedException.withParams(HttpStatus.BAD_REQUEST, plan.code, { count: input.items.length });
        }
        throw refused(HttpStatus.CONFLICT, plan.code);
      }
      const now = this.jobs.now();
      const by = this.access.actorId();
      await this.repository.rejectMany(plan.reject, {
        rejectionReason: input.reason,
        rejectionNote: input.note ?? null,
        by,
        at: now,
      });
      for (const id of plan.reject) {
        const row = byId.get(id)!;
        await this.audit.record({
          action: 'recruitment.application.reject',
          entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
          before: { stage: row.stage },
          after: {
            stage: ApplicationStage.REJECTED,
            rejectionReason: input.reason,
            ...(input.note ? { rejectionNote: 'added' } : {}),
          },
        });
        await this.leftNew(row);
      }
      // A send where every row was already rejected writes nothing; the call satisfies `@Audited`.
      if (plan.reject.length === 0) {
        const first = rows[0];
        await this.audit.record({
          action: 'recruitment.application.reject',
          entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: first.id, label: first.reference },
          before: { stage: first.stage },
          after: { stage: first.stage },
        });
      }
      return { rejected: plan.reject.length, skipped: plan.skip.length };
    });
  }

  /**
   * Reject the remaining (the archive refusal's offer, spec → Bulk reject): every application of the
   * job still in progress, with one reason, in one transaction under the job's lock (no move, bulk
   * reject or new application interleaves). `expectedCount` is the N the screen showed: another
   * number now → 409 `APPLICATIONS_COUNT_CHANGED` with the fresh count, nothing rejected. One's own
   * application among them → 409 `OWN_APPLICATION` (G-6); an archived job → 409 `JOB_ARCHIVED`.
   * One entry per application rejected; each leaves New's notification item resolved.
   */
  async rejectRemaining(jobId: string, input: RejectRemainingParsed): Promise<RejectRemainingResult> {
    return this.afterCommit.inTransaction(async () => {
      const job = await this.jobs.findInScope(jobId, VIEW, MANAGE);
      await this.repository.lockJobForUpdate(job.id);
      const locked = await this.jobs.findInScope(job.id, VIEW, MANAGE);
      if (locked.status === JobStatus.ARCHIVED) throw refused(HttpStatus.CONFLICT, ErrorCode.JOB_ARCHIVED);
      const rows = await this.repository.inProgressOf(job.id);
      await this.repository.lock(
        rows.map((r) => r.id),
        job.id,
      );
      const own = await this.access.ownContact();
      if (rows.some((row) => isOwnApplication(own, row))) throw refused(HttpStatus.CONFLICT, ErrorCode.OWN_APPLICATION);
      if (rows.length !== input.expectedCount) {
        throw CodedException.withParams(HttpStatus.CONFLICT, ErrorCode.APPLICATIONS_COUNT_CHANGED, { count: rows.length });
      }
      const now = this.jobs.now();
      await this.repository.rejectMany(
        rows.map((r) => r.id),
        { rejectionReason: input.reason, rejectionNote: input.note ?? null, by: this.access.actorId(), at: now },
      );
      for (const row of rows) {
        await this.audit.record({
          action: 'recruitment.application.reject',
          entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
          before: { stage: row.stage },
          after: {
            stage: ApplicationStage.REJECTED,
            rejectionReason: input.reason,
            ...(input.note ? { rejectionNote: 'added' } : {}),
          },
        });
        await this.leftNew(row);
      }
      return { rejected: rows.length };
    });
  }

  // ── notes and ratings ──────────────────────────────────────────────────────

  /** Appends a note (never edited or deleted). The entry counts notes; it never holds the text. */
  async addNote(id: string, text: string): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, REVIEW);
      const actorId = this.access.actorId();
      const name = (actorId ? await this.repository.userName(actorId) : null) ?? '';
      const before = await this.repository.notesCount(id);
      const after = await this.repository.addNote(id, text, { id: actorId, name });
      await this.record('recruitment.application.note_add', row, { notes: before }, { notes: after });
      return this.applications.get(id);
    });
  }

  /** Sets or clears (null) the reader's own 1–5 stars: one rating per person, changeable. */
  async rate(id: string, stars: number | null): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, REVIEW);
      const userId = this.access.actorId();
      if (!userId) throw new NotFoundException();
      const before = await this.repository.starsBy(id, userId);
      if (before !== stars) await this.repository.setStars(id, userId, stars);
      // Equal snapshots (the same stars again) write nothing.
      await this.record('recruitment.application.rate', row, { stars: before }, { stars });
      return this.applications.get(id);
    });
  }

  // ── Delete now (G-23) ──────────────────────────────────────────────────────

  /**
   * Deletes a Rejected or Withdrawn application at once, with the reason picked ("other" needs a
   * note — the schema). Its answers, notes, ratings and personal fields go; the bare line keeps the
   * reference, job, stage, dates and the reason. The CV file is removed after the commit (its link,
   * marked to delete, until then; a failure is reported and left for the nightly retry). Allowed on
   * an archived job (a privacy request is honoured on any job); a second click is a no-op. Anything
   * still in progress or hired → 409 `APPLICATION_MOVE_NOT_ALLOWED`.
   */
  async deleteNow(id: string, input: ApplicationDeleteNowParsed): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.lockForWrite(id, MANAGE, { allowDeleted: true, allowArchived: true }, SETTINGS);
      if (row.deletedAt) {
        await this.record('recruitment.application.purge', row, { deleted: true }, { deleted: true });
        return this.applications.get(id);
      }
      if (row.stage !== ApplicationStage.REJECTED && row.stage !== ApplicationStage.WITHDRAWN) {
        throw refused(HttpStatus.CONFLICT, ErrorCode.APPLICATION_MOVE_NOT_ALLOWED);
      }
      const now = this.jobs.now();
      const cvUrl = row.cvUrl;
      await this.repository.purge(id, { at: now, reason: input.reason, note: input.note ?? null, hasCv: cvUrl !== null });
      await this.record(
        'recruitment.application.purge',
        row,
        { deleted: false },
        { deleted: true, deletionReason: input.reason, ...(input.note ? { deletionNote: 'added' } : {}) },
      );
      if (cvUrl) await this.afterCommit.run(() => this.removeCv(id, cvUrl));
      return this.applications.get(id);
    });
  }

  private async removeCv(id: string, cvUrl: string): Promise<void> {
    try {
      // The same removal as the nightly purge's: throws (link kept, still marked) when the file
      // won't go or the link isn't a stored file's address.
      await this.cvFiles.remove(id, cvUrl);
    } catch (e) {
      // The record is already cleared; the file stays marked (`cv_pending_delete`) for the nightly retry.
      reportError(e, { tags: { area: 'recruitment.delete_now', application_id: id } });
    }
  }

  // ── for the module's other services (T6: hired → employee) ─────────────────

  /**
   * Reads, scopes and locks one application for a write (see the class): within reach of `key`,
   * `recruitment.applications.view` and any `extraKeys` (else 404); the job's row locked shared, then
   * the application's for update — before the archived check (EVENTS.md's rule); one's own → 409 `OWN_APPLICATION`; an archived job → 409
   * `JOB_ARCHIVED`; a deleted application → 409 `APPLICATION_DELETED` (unless `rules` allow them).
   */
  async lockForWrite(
    id: string,
    key: PermissionKey,
    rules: WriteRules = {},
    ...extraKeys: PermissionKey[]
  ): Promise<LockedApplication> {
    const scope = await this.access.scopeOfAll(VIEW, key, ...extraKeys);
    const jobId = await this.repository.jobIdOf(id);
    if (!jobId) throw new NotFoundException();
    await this.repository.lockJobShared(jobId);
    await this.repository.lock([id]);
    const row = await this.repository.findById(id);
    if (!row || !jobInScope(scope, row.job.stage)) throw new NotFoundException();
    if (isOwnApplication(await this.access.ownContact(), row)) {
      throw refused(HttpStatus.CONFLICT, ErrorCode.OWN_APPLICATION);
    }
    if (row.job.status === JobStatus.ARCHIVED && !rules.allowArchived) {
      throw refused(HttpStatus.CONFLICT, ErrorCode.JOB_ARCHIVED);
    }
    if (row.deletedAt && !rules.allowDeleted) throw refused(HttpStatus.CONFLICT, ErrorCode.APPLICATION_DELETED);
    return { row, jobStatus: row.job.status };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private pipelineRow(row: ApplicationRow) {
    return { stage: row.stage, decidedFromStage: row.decidedFromStage, hasEmployee: row.employeeId !== null };
  }

  /**
   * True: go ahead. False: a repeat — nothing written, and the entry call writes nothing (equal
   * snapshots) but satisfies `@Audited`. Throws the refusal otherwise; a stale screen names who
   * moved it and when (`params.stage`, `params.by`, `params.at`; the same in `data`).
   */
  private async proceed(row: ApplicationRow, outcome: PipelineOutcome | ReopenOutcome, action: AuditAction): Promise<boolean> {
    if (outcome.kind === 'apply') return true;
    if (outcome.kind === 'noop') {
      await this.record(action, row, { stage: row.stage }, { stage: row.stage });
      return false;
    }
    if (outcome.kind === 'stale') {
      // `by` is null when nobody has moved it yet (only the website's submission): the client words it.
      const by = row.stageChangedBy?.name ?? null;
      const at = (row.stageChangedAt ?? row.appliedAt).toISOString();
      throw CodedException.withData(
        HttpStatus.CONFLICT,
        ErrorCode.APPLICATION_STAGE_CHANGED,
        { stage: row.stage, at, ...(by !== null ? { by } : {}) },
        { stage: row.stage, by, at },
      );
    }
    throw refused(HttpStatus.CONFLICT, outcome.code);
  }

  private stamp(now: Date): Pick<StageData, 'stageChangedById' | 'stageChangedAt'> {
    return { stageChangedById: this.access.actorId(), stageChangedAt: now };
  }

  /** It left New: its "new application" item is done, "Shortlisted by Mona" (§11 N10). */
  private async leftNew(row: Pick<ApplicationRow, 'id' | 'jobId' | 'stage'>): Promise<void> {
    if (row.stage !== ApplicationStage.NEW) return;
    await this.notifications.resolve({
      type: 'recruitment.application.received',
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: row.jobId },
      dedupeKey: notificationDedupeKey('recruitment.application.received', row.id),
      resolution: 'done',
      byUserId: this.access.actorId(),
      now: this.jobs.now(),
    });
  }

  private record(action: AuditAction, row: Pick<ApplicationRow, 'id' | 'reference'>, before: unknown, after: unknown): Promise<void> {
    // The reference only: never the applicant's name or contact (spec → Audit).
    return this.audit.record({
      action,
      entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
      before,
      after,
    });
  }
}
