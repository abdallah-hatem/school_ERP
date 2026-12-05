import { randomInt } from 'node:crypto';
import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AuditEntityType,
  ErrorCode,
  JOB_PUBLIC_ID,
  JobClosedHow,
  JobStatus,
  jobPublishMissing,
  schoolDayOf,
  type AuditAction,
  type ApplicationStageCounts,
  type IsoDate,
  type Job,
  type JobEditParsed,
  type JobInputParsed,
  type JobListItem,
  type JobListQueryParsed,
  type JobListRef,
  type JobReopenParsed,
  type JobsPage,
  type PermissionKey,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { fromIsoDate, toIsoDate } from '../../../../common/utils/dates.util';
import { AuditService } from '../../../../core/audit';
import { NotificationsService } from '../../../../core/notifications';
import { AfterCommit } from '../../../../database/transactions';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import {
  acceptingOn,
  closedAtDeadlineNotice,
  JOB_CLOSED_AT_DEADLINE,
  archiveRefusal,
  deadlinePassed,
  deadlineRefusal,
  effectiveClosedAt,
  jobActionOutcome,
  jobAuditLabel,
  jobInScope,
  openingsFilled,
  publishProblems,
  questionsChange,
  refusalStatus,
  resolveOtherStages,
  sameIds,
  textMark,
  type JobAction,
  type JobScope,
} from '../jobs.pure';
import {
  emptyCounts,
  JobsRepository,
  type JobData,
  type JobListRow,
  type JobRow,
  type QuestionData,
} from '../repositories/jobs.repository';

const VIEW: PermissionKey = 'recruitment.jobs.view';
const MANAGE: PermissionKey = 'recruitment.jobs.manage';

/** Public ids drawn before giving up. */
const PUBLIC_ID_ATTEMPTS = 5;

/** A refusal with its code's status. */
function refused(code: ErrorCode, params?: Record<string, string | number>): CodedException {
  return params
    ? CodedException.withParams(refusalStatus(code), code, params)
    : new CodedException(refusalStatus(code), code);
}

/** 400 `VALIDATION_FAILED` with one `field: why` line per failing field (the shape every DTO failure has). */
function validationFailed(lines: string[]): BadRequestException {
  return new BadRequestException({ message: lines });
}

function randomPublicId(): string {
  let id = '';
  for (let i = 0; i < JOB_PUBLIC_ID.length; i++)
    id += JOB_PUBLIC_ID.alphabet[randomInt(JOB_PUBLIC_ID.alphabet.length)];
  return id;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const isoDay = (d: Date | null): IsoDate | null => (d ? toIsoDate(d) : null);
const ref = (
  r: { id: string; nameEn: string; nameAr: string; isActive: boolean } | null,
): JobListRef | null =>
  r ? { id: r.id, nameEn: r.nameEn, nameAr: r.nameAr, isActive: r.isActive } : null;

/** A list item as the History shows it: its two names, never its id (as on an employee's entries). */
const names = (item: { nameEn: string; nameAr: string } | null) =>
  item ? { nameEn: item.nameEn, nameAr: item.nameAr } : null;

/** What the audit log keeps of a job: its fields, long texts as fingerprints (spec → Audit). */
function snapshot(row: JobRow) {
  return {
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    // The department, stage and job title by their two names under their id fields (T22 dry run:
    // the job's History showed raw ids).
    departmentId: names(row.department),
    stageId: names(row.stage),
    // "Also teaches in" (owner, 2026-12-05), by name like the main stage.
    otherStageIds: row.otherStages.map((s) => names(s.stage)),
    jobTitleId: names(row.jobTitle),
    employmentType: row.employmentType,
    openings: row.openings,
    deadline: isoDay(row.deadline),
    descriptionEn: textMark(row.descriptionEn),
    descriptionAr: textMark(row.descriptionAr),
    requirementsEn: textMark(row.requirementsEn),
    requirementsAr: textMark(row.requirementsAr),
    questions: row.questions.map((q) => ({
      labelEn: q.labelEn,
      labelAr: q.labelAr,
      type: q.type,
      required: q.required,
    })),
  };
}

/**
 * Job posts (§12, spec → Job post; plan T2): create, edit, publish, close, reopen, archive, delete a
 * draft, copy; the list and one job. Every write:
 * - runs in the request's transaction after **locking the job's row**, so two people acting at once
 *   are serialised and the second sees the first's result;
 * - is refused outside the caller's reach — `recruitment.jobs.manage` **and** `recruitment.jobs.view`
 *   covering the job's stage — with the same 404 `JOB_NOT_FOUND` as an unknown id (never 403);
 * - follows the allowed transitions (`jobActionOutcome`): a repeat is a 200 no-op with no entry
 *   (E3); a stale action is 409 `JOB_STATUS_CHANGED` naming who changed the status and when;
 *   anything on an archived job is 409 `JOB_ARCHIVED`;
 * - is one audit entry on the job (§9).
 * Dates are the school's (Cairo): `now()` and `today()` are the only clock, fixed by tests.
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly repository: JobsRepository,
    private readonly access: RecruitmentAccessService,
    private readonly audit: AuditService,
    private readonly afterCommit: AfterCommit,
    private readonly notifications: NotificationsService,
  ) {}

  /** The current instant. A test fixes it. */
  now(): Date {
    return new Date();
  }

  /** The school's today (Cairo). */
  today(): IsoDate {
    return schoolDayOf(this.now());
  }

  // ── reads ──────────────────────────────────────────────────────────────────

  /** One page of the jobs the caller may see (search, filters and order in SQL), with their application counts. */
  async list(query: JobListQueryParsed): Promise<JobsPage> {
    const scope = await this.access.scope(VIEW);
    const { rows, total } = await this.repository.listPage(
      {
        status: query.status,
        stageId: query.stageId,
        departmentId: query.departmentId,
        search: query.search,
        sort: query.sort,
      },
      scope,
      query.page,
      query.limit,
    );
    const ids = rows.map((r) => r.id);
    const [counts, facts] = await Promise.all([
      this.repository.applicationCounts(ids, await this.access.ownContact()),
      this.repository.listFacts(ids),
    ]);
    const now = this.now();
    return {
      items: rows.map((row) =>
        this.toListItem(
          row,
          counts.get(row.id) ?? emptyCounts(),
          facts.get(row.id) ?? { hasDescription: false, hiredWithoutEmployee: 0 },
          now,
        ),
      ),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  /** One job. 404 `JOB_NOT_FOUND` when unknown or outside the caller's `recruitment.jobs.view` scope. */
  async get(id: string): Promise<Job> {
    const row = await this.repository.findById(id);
    if (!row || !jobInScope(await this.access.scope(VIEW), row))
      throw refused(ErrorCode.JOB_NOT_FOUND);
    return this.present(row);
  }

  /**
   * For the modules' other services (applications, intake, the nightly jobs): the job's row when
   * `keys` all cover it — 404 `JOB_NOT_FOUND` otherwise. Outside a request every job is covered.
   */
  async findInScope(id: string, ...keys: PermissionKey[]): Promise<JobRow> {
    const row = await this.repository.findById(id);
    if (!row || !jobInScope(await this.access.scopeOfAll(...keys), row))
      throw refused(ErrorCode.JOB_NOT_FOUND);
    return row;
  }

  /** Every write on an archived job, or on its applications, is refused (G-1): 409 `JOB_ARCHIVED`. */
  assertNotArchived(job: Pick<JobRow, 'status'>): void {
    if (job.status === JobStatus.ARCHIVED) throw refused(ErrorCode.JOB_ARCHIVED);
  }

  /** Whether the job takes an application right now (F5, E15): Open and on or before its deadline day. */
  acceptingNow(job: Pick<JobRow, 'status' | 'deadline'>): boolean {
    return acceptingOn({ status: job.status, deadline: isoDay(job.deadline) }, this.now());
  }

  // ── writes ─────────────────────────────────────────────────────────────────

  /** A new draft (F1). Incomplete is fine; the chosen list items must exist and be visible (G-20). */
  async create(input: JobInputParsed): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const scope = await this.access.scopeOfAll(VIEW, MANAGE);
      await this.assertPickable({ departmentId: input.departmentId, stageId: input.stageId, jobTitleId: input.jobTitleId });
      const otherStageIds = await this.otherStages(input.stageId, input.otherStageIds, []);
      await this.assertReach(scope, input.stageId, otherStageIds);
      const actorId = this.access.actorId();
      const row = await this.insert(
        {
          titleEn: input.titleEn,
          titleAr: input.titleAr,
          departmentId: input.departmentId,
          stageId: input.stageId,
          jobTitleId: input.jobTitleId,
          employmentType: input.employmentType,
          openings: input.openings,
          deadline: input.deadline ? fromIsoDate(input.deadline) : null,
          descriptionEn: input.descriptionEn ?? null,
          descriptionAr: input.descriptionAr ?? null,
          requirementsEn: input.requirementsEn ?? null,
          requirementsAr: input.requirementsAr ?? null,
          createdById: actorId,
          updatedById: actorId,
        },
        input.questions.map((q) => ({
          labelEn: q.labelEn,
          labelAr: q.labelAr,
          type: q.type,
          required: q.required,
        })),
        otherStageIds,
      );
      await this.record('recruitment.job.create', row, undefined, snapshot(row));
      return this.present(row);
    });
  }

  /**
   * Edits what is sent (`jobEditSchema`: no defaults), in Draft, Open and Closed; Archived is 409
   * `JOB_ARCHIVED` (E7). Once the job has an application its questions can't be added, removed,
   * reordered, retyped or made required / optional — 409 `JOB_QUESTIONS_LOCKED` — but their labels
   * can be corrected (E9). A published job keeps what publishing needs; an Open job's deadline can't
   * move into the past (400 `JOB_DEADLINE_PASSED`). A hidden list item stays when it isn't changed
   * (G-20). Saving with nothing changed writes nothing and no entry.
   */
  async update(id: string, input: JobEditParsed): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const { row, scope } = await this.loadForWrite(id);
      this.assertAction(row, 'edit');

      const data: JobData = {};
      const set = <K extends keyof JobData>(
        key: K,
        value: JobData[K] | undefined,
        current: unknown,
      ) => {
        if (value !== undefined && value !== current) data[key] = value;
      };
      set('titleEn', input.titleEn, row.titleEn);
      set('titleAr', input.titleAr, row.titleAr);
      set('departmentId', input.departmentId, row.departmentId);
      set('stageId', input.stageId, row.stageId);
      set('jobTitleId', input.jobTitleId, row.jobTitleId);
      set('employmentType', input.employmentType, row.employmentType);
      set('openings', input.openings, row.openings);
      set('descriptionEn', input.descriptionEn, row.descriptionEn);
      set('descriptionAr', input.descriptionAr, row.descriptionAr);
      set('requirementsEn', input.requirementsEn, row.requirementsEn);
      set('requirementsAr', input.requirementsAr, row.requirementsAr);
      if (input.deadline !== undefined && input.deadline !== isoDay(row.deadline)) {
        data.deadline = input.deadline ? fromIsoDate(input.deadline) : null;
      }

      // A changed list item is a new choice: it must exist, be visible and stay within reach.
      await this.assertPickable({ departmentId: data.departmentId, stageId: data.stageId, jobTitleId: data.jobTitleId });
      const mainStageId = data.stageId !== undefined ? data.stageId : row.stageId;
      const currentOthers = row.otherStages.map((s) => s.stage.id);
      const otherStageIds = await this.otherStages(mainStageId ?? null, input.otherStageIds, currentOthers);
      const othersChanged = !sameIds(otherStageIds, currentOthers);
      if (data.stageId !== undefined || othersChanged) await this.assertReach(scope, mainStageId ?? null, otherStageIds);

      let questions: QuestionData[] | undefined;
      if (input.questions !== undefined) {
        const change = questionsChange(row.questions, input.questions);
        if (change === 'unknown')
          throw validationFailed(['questions: a question that isn’t this job’s']);
        if (change === 'structure' && (await this.repository.hasApplications(id))) {
          throw refused(ErrorCode.JOB_QUESTIONS_LOCKED);
        }
        if (change !== 'none') {
          questions = input.questions.map((q) => ({
            id: q.id,
            labelEn: q.labelEn,
            labelAr: q.labelAr,
            type: q.type,
            required: q.required,
          }));
        }
      }

      if (row.status !== JobStatus.DRAFT) {
        const problems = publishProblems({
          titleEn: data.titleEn ?? row.titleEn,
          titleAr: data.titleAr ?? row.titleAr,
          departmentId: data.departmentId !== undefined ? data.departmentId : row.departmentId,
          employmentType:
            data.employmentType !== undefined ? data.employmentType : row.employmentType,
          openings: data.openings ?? row.openings,
          descriptionEn: data.descriptionEn !== undefined ? data.descriptionEn : row.descriptionEn,
          descriptionAr: data.descriptionAr !== undefined ? data.descriptionAr : row.descriptionAr,
        });
        if (problems.length > 0) throw validationFailed(problems);
      }
      if (row.status === JobStatus.OPEN && data.deadline !== undefined) {
        const code = deadlineRefusal(isoDay(data.deadline as Date | null), this.today());
        if (code) throw refused(code);
      }

      if (Object.keys(data).length === 0 && !questions && !othersChanged) {
        await this.record('recruitment.job.update', row, snapshot(row), snapshot(row));
        return this.present(row);
      }
      if (questions) await this.repository.replaceQuestions(id, questions);
      if (othersChanged) await this.repository.replaceOtherStages(id, otherStageIds);
      const after = await this.repository.update(id, {
        ...data,
        updatedById: this.access.actorId(),
      });
      await this.record('recruitment.job.update', after, snapshot(row), snapshot(after));
      return this.present(after);
    });
  }

  /**
   * Draft → Open (F1): the fields first (400 `VALIDATION_FAILED`, E2), then the deadline (400
   * `JOB_DEADLINE_PASSED`, E1). Published at = now. Already Open: 200 no-op (E3).
   */
  async publish(id: string): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.loadForWrite(id);
      if (!this.assertAction(row, 'publish')) return this.noop('recruitment.job.publish', row);
      const problems = publishProblems(row);
      if (problems.length > 0) throw validationFailed(problems);
      const code = deadlineRefusal(isoDay(row.deadline), this.today());
      if (code) throw refused(code);
      const now = this.now();
      const after = await this.repository.update(id, {
        status: JobStatus.OPEN,
        publishedAt: now,
        ...this.statusChange(now),
      });
      await this.record(
        'recruitment.job.publish',
        after,
        { status: row.status },
        { status: after.status },
      );
      return this.present(after);
    });
  }

  /**
   * Open → Closed by hand: closed at = now. An Open job already past its deadline (the nightly
   * close hasn't run yet) stopped accepting at the deadline day's end and the website already says
   * so (G-11): it keeps that `closedAt`, closed at the deadline (`closedHow = DEADLINE`). The
   * "closed at its deadline" notification for that case is T3's: it is sent for every close with
   * `closedHow = DEADLINE`, the nightly one or this one. Already Closed: 200 no-op (E3).
   */
  async close(id: string): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.loadForWrite(id);
      if (!this.assertAction(row, 'close')) return this.noop('recruitment.job.close', row);
      const now = this.now();
      const atDeadline = effectiveClosedAt(
        { status: row.status, deadline: isoDay(row.deadline), closedAt: row.closedAt },
        now,
      );
      const after = await this.repository.update(id, {
        status: JobStatus.CLOSED,
        closedAt: atDeadline ?? now,
        closedHow: atDeadline ? JobClosedHow.DEADLINE : JobClosedHow.BY_HAND,
        ...this.statusChange(now),
      });
      await this.record(
        'recruitment.job.close',
        after,
        { status: row.status, closedHow: null },
        { status: after.status, closedHow: after.closedHow },
      );
      // Past its deadline it closed at the deadline (G-11): the other managers are told as by the
      // nightly run, with the same dedupe key (lead, 2026-12-03); the one who closed it isn't.
      if (atDeadline) {
        const { inProgress } = await this.repository.archiveCounts(id);
        await this.notifications.notify({
          ...closedAtDeadlineNotice({ id, label: jobAuditLabel(after) }, atDeadline, inProgress),
          actorId: this.access.actorId(),
          now,
        });
      }
      return this.present(after);
    });
  }

  /**
   * Closed → Open (S3, E4): with the deadline it is reopened with — empty, or today or later; an
   * earlier one (the old, passed deadline kept) is 400 `JOB_DEADLINE_PASSED`. Closed at and how are
   * cleared (the website's 30 closed days end, G-11). Already Open: 200 no-op (E3).
   */
  async reopen(id: string, input: JobReopenParsed): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.loadForWrite(id);
      if (!this.assertAction(row, 'reopen')) return this.noop('recruitment.job.reopen', row);
      const code = deadlineRefusal(input.deadline, this.today());
      if (code) throw refused(code);
      const now = this.now();
      const after = await this.repository.update(id, {
        status: JobStatus.OPEN,
        deadline: input.deadline ? fromIsoDate(input.deadline) : null,
        closedAt: null,
        closedHow: null,
        ...this.statusChange(now),
      });
      await this.record(
        'recruitment.job.reopen',
        after,
        { status: row.status, deadline: isoDay(row.deadline) },
        { status: after.status, deadline: isoDay(after.deadline) },
      );
      await this.resolveClosedAtDeadline(id, now);
      return this.present(after);
    });
  }

  /**
   * Closed → Archived (S4, G-1): refused while any application is in progress (409
   * `JOB_HAS_OPEN_APPLICATIONS`, `params.count`, E5), then while any hired application has no
   * employee record (409 `JOB_HAS_HIRES_WITHOUT_EMPLOYEE`, `params.count`, E6). Then fully read-only.
   * An Open job past its deadline (the nightly close hasn't run) is 409 `JOB_CLOSE_FIRST`. Already
   * Archived: 200 no-op.
   *
   * The job's row is locked (`FOR UPDATE`) before the applications are counted; every application
   * write takes the same row `FOR SHARE` before `assertNotArchived` (docs/EVENTS.md → Transactions
   * map), so an application can't move back into progress between the count and the archive.
   */
  async archive(id: string): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.loadForWrite(id);
      if (row.status === JobStatus.OPEN && deadlinePassed(isoDay(row.deadline), this.today())) {
        throw refused(ErrorCode.JOB_CLOSE_FIRST);
      }
      if (!this.assertAction(row, 'archive')) return this.noop('recruitment.job.archive', row);
      const refusal = archiveRefusal(await this.repository.archiveCounts(id));
      if (refusal) throw refused(refusal.code, { count: refusal.count });
      const now = this.now();
      const after = await this.repository.update(id, {
        status: JobStatus.ARCHIVED,
        archivedAt: now,
        ...this.statusChange(now),
      });
      await this.record(
        'recruitment.job.archive',
        after,
        { status: row.status },
        { status: after.status },
      );
      await this.resolveClosedAtDeadline(id, now);
      return this.present(after);
    });
  }

  /** Deletes a draft (it never had an application); anything else is 409 `JOB_NOT_DRAFT` (E8). */
  async remove(id: string): Promise<void> {
    await this.afterCommit.inTransaction(async () => {
      const { row } = await this.loadForWrite(id);
      this.assertAction(row, 'delete');
      await this.repository.delete(id);
      await this.record('recruitment.job.delete', row, snapshot(row), undefined);
    });
  }

  /**
   * Copy as new draft (G-17): any job, whatever its status — a Draft with a new public id and
   * everything the job has except the deadline (cleared), the applications (never copied) and the
   * status dates. A stage, department or job title hidden since is left empty on the copy (lead,
   * 2026-12-03, G-17 / G-20): a draft may be incomplete, and the form makes HR choose again; an
   * other stage hidden since is left out, the visible ones copied (owner, 2026-12-05). The
   * source is only read (no lock: nothing on it changes). The entry is on the new draft, naming the
   * job it came from.
   */
  async copy(id: string): Promise<Job> {
    return this.afterCommit.inTransaction(async () => {
      const source = await this.findInScope(id, VIEW, MANAGE);
      const visible = (ref: { id: string; isActive: boolean } | null) =>
        ref?.isActive ? ref.id : null;
      const actorId = this.access.actorId();
      const row = await this.insert(
        {
          titleEn: source.titleEn,
          titleAr: source.titleAr,
          departmentId: visible(source.department),
          stageId: visible(source.stage),
          jobTitleId: visible(source.jobTitle),
          employmentType: source.employmentType,
          openings: source.openings,
          deadline: null,
          descriptionEn: source.descriptionEn,
          descriptionAr: source.descriptionAr,
          requirementsEn: source.requirementsEn,
          requirementsAr: source.requirementsAr,
          createdById: actorId,
          updatedById: actorId,
        },
        source.questions.map((q) => ({
          labelEn: q.labelEn,
          labelAr: q.labelAr,
          type: q.type,
          required: q.required,
        })),
        source.otherStages.flatMap((s) => (s.stage.isActive ? [s.stage.id] : [])),
      );
      await this.record('recruitment.job.copy', row, undefined, {
        ...snapshot(row),
        copiedFrom: { nameEn: jobAuditLabel(source).en, nameAr: jobAuditLabel(source).ar },
      });
      return this.present(row);
    });
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  /**
   * Locks the job's row, then reads it: 404 `JOB_NOT_FOUND` when unknown or outside the reach of
   * both `recruitment.jobs.view` and `recruitment.jobs.manage` (spec → New permissions).
   */
  private async loadForWrite(id: string): Promise<{ row: JobRow; scope: JobScope }> {
    const scope = await this.access.scopeOfAll(VIEW, MANAGE);
    if (!(await this.repository.lock(id))) throw refused(ErrorCode.JOB_NOT_FOUND);
    const row = await this.repository.findById(id);
    if (!row || !jobInScope(scope, row)) throw refused(ErrorCode.JOB_NOT_FOUND);
    return { row, scope };
  }

  /**
   * True: do it. False: a repeat, nothing to do. Throws the refusal otherwise; a stale action names
   * who last changed the status and when (`params.status`, `params.by`, `params.at`).
   */
  private assertAction(row: JobRow, action: JobAction): boolean {
    const outcome = jobActionOutcome(row.status, action);
    if (outcome.kind === 'apply') return true;
    if (outcome.kind === 'noop') return false;
    if (outcome.code === ErrorCode.JOB_STATUS_CHANGED) {
      throw CodedException.withData(
        HttpStatus.CONFLICT,
        ErrorCode.JOB_STATUS_CHANGED,
        {
          status: row.status,
          // The person's name; the system (the deadline close) or a deleted user reads "System".
          by: row.statusChangedBy?.name ?? 'System',
          byKind: row.statusChangedBy ? 'person' : 'system',
          at: (row.statusChangedAt ?? row.createdAt).toISOString(),
        },
        { status: row.status },
      );
    }
    throw refused(outcome.code);
  }

  /** A repeat: the entry call writes nothing (equal snapshots) but satisfies `@Audited`. */
  private async noop(action: AuditAction, row: JobRow): Promise<Job> {
    await this.record(action, row, { status: row.status }, { status: row.status });
    return this.present(row);
  }

  private statusChange(
    now: Date,
  ): Pick<JobData, 'statusChangedById' | 'statusChangedAt' | 'updatedById'> {
    const actorId = this.access.actorId();
    return { statusChangedById: actorId, statusChangedAt: now, updatedById: actorId };
  }

  /**
   * A new choice of department, stage or job title (G-20): it must exist (400
   * `FOREIGN_KEY_VIOLATION`) and be visible (400 `LIST_ITEM_HIDDEN`). `undefined` means "not
   * changed" and isn't checked.
   */
  private async assertPickable(ids: {
    departmentId?: string | null;
    stageId?: string | null;
    jobTitleId?: string | null;
  }): Promise<void> {
    const states = await this.repository.listItems(ids);
    for (const state of [states.department, states.stage, states.jobTitle]) {
      if (!state) continue;
      if (!state.exists) throw refused(ErrorCode.FOREIGN_KEY_VIOLATION);
      if (!state.isActive) throw refused(ErrorCode.LIST_ITEM_HIDDEN);
    }
  }

  /**
   * The job's other stages after this write (`resolveOtherStages`, owner 2026-12-05): 400
   * `INVALID_OTHER_STAGES` for the main stage among them, one twice, an unknown one or a newly picked
   * hidden one. `requested` undefined = not sent.
   */
  private async otherStages(
    mainStageId: string | null,
    requested: readonly string[] | undefined,
    current: readonly string[],
  ): Promise<string[]> {
    const stages = requested?.length ? await this.repository.stageStates(requested) : new Map<string, { isActive: boolean; isNoStage: boolean }>();
    const outcome = resolveOtherStages({ mainStageId, requested, current, stages });
    if (!outcome.ok) throw refused(outcome.code);
    return outcome.ids;
  }

  /**
   * A job's stages must stay within the caller's reach (a stage-scoped manager can't put a job where
   * they couldn't see it: 404): its main stage **or** one of its other stages is theirs.
   */
  private async assertReach(scope: JobScope, mainStageId: string | null, otherStageIds: readonly string[]): Promise<void> {
    if (scope.kind === 'all') return;
    const ids = [...(mainStageId ? [mainStageId] : []), ...otherStageIds];
    // The "no stage" entry gives nobody reach — as in `jobInScope` (E9).
    const states = scope.kind === 'stages' ? await this.repository.stageStates(ids) : new Map<string, { isNoStage: boolean }>();
    const reachable = scope.kind === 'stages' && ids.some((id) => scope.stageIds.includes(id) && states.get(id)?.isNoStage === false);
    if (!reachable) throw refused(ErrorCode.JOB_NOT_FOUND);
  }

  /**
   * The "closed at its deadline" notification (T3) is done once the job is reopened or archived
   * (§11): every open item about the job, for every recipient, in this transaction. Nothing open → 0.
   */
  private async resolveClosedAtDeadline(id: string, now: Date): Promise<void> {
    await this.notifications.resolve({
      type: JOB_CLOSED_AT_DEADLINE,
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: id },
      resolution: 'done',
      byUserId: this.access.actorId(),
      now,
    });
  }

  /** Inserts with a fresh public id (36^8 of them: a second draw is already unheard of). */
  private async insert(data: JobData, questions: QuestionData[], otherStageIds: readonly string[]): Promise<JobRow> {
    for (let attempt = 1; ; attempt++) {
      const publicId = randomPublicId();
      if (!(await this.repository.publicIdTaken(publicId))) {
        return this.repository.create(publicId, data, questions, otherStageIds);
      }
      if (attempt >= PUBLIC_ID_ATTEMPTS)
        throw new Error('No free job public id after several draws');
    }
  }

  private record(action: AuditAction, row: JobRow, before: unknown, after: unknown): Promise<void> {
    return this.audit.record({
      action,
      entity: { type: AuditEntityType.RECRUITMENT_JOB, id: row.id, label: jobAuditLabel(row) },
      before,
      after,
    });
  }

  /**
   * A job as the list shows it. `facts`: whether it has a description and how many hires lack an
   * employee record — so the screens offer Publish and Archive only when they would go through.
   */
  private toListItem(
    row: JobListRow,
    counts: ApplicationStageCounts,
    facts: { hasDescription: boolean; hiredWithoutEmployee: number },
    now: Date,
  ): JobListItem {
    const deadline = isoDay(row.deadline);
    const draft = row.status === JobStatus.DRAFT;
    const publishMissing = draft
      ? jobPublishMissing({
          titleEn: row.titleEn,
          titleAr: row.titleAr,
          departmentId: row.department?.id ?? null,
          employmentType: row.employmentType,
          hasDescription: facts.hasDescription,
        })
      : [];
    return {
      hiredWithoutEmployee: facts.hiredWithoutEmployee,
      publishable:
        draft && publishMissing.length === 0 && !deadlinePassed(deadline, schoolDayOf(now)),
      publishMissing,
      id: row.id,
      publicId: row.publicId,
      titleEn: row.titleEn,
      titleAr: row.titleAr,
      status: row.status,
      department: ref(row.department),
      stage: ref(row.stage),
      // The "no stage" entry isn't a place the job is: not listed (as on the website).
      otherStages: row.otherStages.flatMap((s) => {
        const r = s.stage.isNoStage ? null : ref(s.stage);
        return r ? [r] : [];
      }),
      employmentType: row.employmentType,
      openings: row.openings,
      deadline,
      accepting: acceptingOn({ status: row.status, deadline }, now),
      publishedAt: iso(row.publishedAt),
      closedAt: iso(
        effectiveClosedAt({ status: row.status, deadline, closedAt: row.closedAt }, now),
      ),
      closedHow: row.closedHow,
      archivedAt: iso(row.archivedAt),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      applications: counts,
      openingsFilled: openingsFilled(counts.HIRED, row.openings),
    };
  }

  private async present(row: JobRow): Promise<Job> {
    const [counts, archive, locked] = await Promise.all([
      this.repository.applicationCounts([row.id], await this.access.ownContact()),
      this.repository.archiveCounts(row.id),
      this.repository.hasApplications(row.id),
    ]);
    return {
      ...this.toListItem(
        row,
        counts.get(row.id) ?? emptyCounts(),
        {
          hasDescription: Boolean(row.descriptionEn?.trim() || row.descriptionAr?.trim()),
          hiredWithoutEmployee: archive.hiredWithoutEmployee,
        },
        this.now(),
      ),
      jobTitle: ref(row.jobTitle),
      descriptionEn: row.descriptionEn,
      descriptionAr: row.descriptionAr,
      requirementsEn: row.requirementsEn,
      requirementsAr: row.requirementsAr,
      questions: row.questions.map((q) => ({
        id: q.id,
        labelEn: q.labelEn,
        labelAr: q.labelAr,
        type: q.type,
        required: q.required,
        sortOrder: q.sortOrder,
      })),
      questionsLocked: locked,
      statusChange: row.statusChangedAt
        ? { by: row.statusChangedBy?.name ?? null, at: row.statusChangedAt.toISOString() }
        : null,
      createdBy: row.createdBy?.name ?? null,
      updatedBy: row.updatedBy?.name ?? null,
    };
  }
}
