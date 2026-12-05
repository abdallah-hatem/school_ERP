import { ForbiddenException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditEntityType,
  ErrorCode,
  RECRUITMENT_LIMITS,
  type Application,
  type AuditAction,
  type AuditChange,
  type AuditLabel,
  type InterviewRoundCreateParsed,
  type InterviewRoundResult,
  type InterviewRoundUpdateParsed,
  type InterviewTypeRef,
  type PermissionKey,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { AuditService } from '../../../../core/audit';
import { AfterCommit } from '../../../../database/transactions';
import { EmployeesService } from '../../../hr';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import type { ApplicationRow } from '../../applications/repositories/applications.repository';
import { ApplicationsService } from '../../applications/services/applications.service';
import { PipelineService } from '../../applications/services/pipeline.service';
import { JobsService } from '../../jobs/services/jobs.service';
import { RoundsRepository, type RoundData, type RoundRow } from '../repositories/rounds.repository';
import { addRoundOutcome, roundWriteOutcome, sameIds, type RoundOutcome } from '../rounds.pure';
import { InterviewTypesService } from './interview-types.service';

const MANAGE: PermissionKey = 'recruitment.applications.manage';

/** A round with no type (brought over from the old single interview) is "Interview" in the log. */
const UNTYPED: AuditLabel = { en: 'Interview', ar: 'مقابلة' };

const typeNames = (type: Pick<InterviewTypeRef, 'nameEn' | 'nameAr'> | null) => (type ? { nameEn: type.nameEn, nameAr: type.nameAr } : null);
const subjectOf = (type: Pick<InterviewTypeRef, 'nameEn' | 'nameAr'> | null): AuditLabel => (type ? { en: type.nameEn, ar: type.nameAr } : UNTYPED);
/** A text the log never keeps: "set" when there is one. */
const mark = (text: string | null) => (text ? 'set' : null);

/**
 * Interview rounds (owner, 2026-12-05; plan docs/plans/2026-12-05-interview-rounds.md): add, edit,
 * record a result, cancel. Every write, in the request's transaction:
 * - finds and locks the application as every pipeline write does (`PipelineService.lockForWrite`:
 *   `recruitment.applications.manage` and `…view` covering the job's stage, else 404; one's own →
 *   409 `OWN_APPLICATION`; an archived job → 409 `JOB_ARCHIVED`; a deleted one → 409
 *   `APPLICATION_DELETED`), then the round's row;
 * - decides with `rounds.pure.ts`: only at Interview; a cancelled round is kept as it is; the same
 *   values again are a no-op; a stale version is 409 `INTERVIEW_ROUND_CHANGED` naming who changed it;
 * - writes one entry on the application (reference only): the round's type as the line's subject,
 *   its time and result as values, its place and note only as "set" / "changed", interviewers as a
 *   count — never a name or the text.
 * Interviewers are HR's employees, each read through HR's front door (`EmployeesService.get`: 404
 * outside the caller's `hr.employees.view` scope).
 */
@Injectable()
export class RoundsService {
  constructor(
    private readonly repository: RoundsRepository,
    private readonly pipeline: PipelineService,
    private readonly applications: ApplicationsService,
    private readonly types: InterviewTypesService,
    private readonly employees: EmployeesService,
    private readonly jobs: JobsService,
    private readonly access: RecruitmentAccessService,
    private readonly audit: AuditService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** `POST /recruitment/applications/:id/rounds` — a new round, Scheduled. */
  async add(applicationId: string, input: InterviewRoundCreateParsed): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.pipeline.lockForWrite(applicationId, MANAGE);
      this.refuse(addRoundOutcome(row.stage, await this.repository.count(applicationId), RECRUITMENT_LIMITS.roundsMax));
      const type = await this.types.selectable(input.typeId);
      await this.checkInterviewers(input.interviewerIds);
      const data: RoundData = {
        typeId: type.id,
        scheduledAt: new Date(input.scheduledAt),
        place: input.place ?? null,
        note: input.note ?? null,
      };
      await this.repository.create(applicationId, data, input.interviewerIds, this.access.actorId());
      const subject = subjectOf(type);
      await this.record('recruitment.application.round_add', row, [
        { field: 'roundType', before: null, after: typeNames(type), subject },
        { field: 'roundAt', before: null, after: data.scheduledAt.toISOString(), subject },
        { field: 'roundPlace', before: null, after: mark(data.place), subject },
        { field: 'interviewers', before: null, after: input.interviewerIds.length || null, subject },
        { field: 'roundNote', before: null, after: data.note ? 'added' : null, subject },
      ]);
      return this.applications.get(applicationId);
    });
  }

  /** `PATCH …/rounds/:roundId` — the whole round as the form holds it; only what changed is written. */
  async update(applicationId: string, roundId: string, input: InterviewRoundUpdateParsed): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row, round } = await this.lockRound(applicationId, roundId);
      const at = new Date(input.scheduledAt);
      const place = input.place ?? null;
      const note = input.note ?? null;
      const currentIds = round.interviewers.map((i) => i.employee.id);
      const typeChanged = round.type?.id !== input.typeId;
      const atChanged = round.scheduledAt?.getTime() !== at.getTime();
      const peopleChanged = !sameIds(currentIds, input.interviewerIds);
      const same = !typeChanged && !atChanged && place === round.place && note === round.note && !peopleChanged;
      const outcome = roundWriteOutcome({
        stage: row.stage,
        cancelled: round.cancelledAt !== null,
        action: 'edit',
        same,
        version: round.version,
        sentVersion: input.version,
      });
      if (!this.proceed(outcome, round)) {
        await this.record('recruitment.application.round_update', row, []);
        return this.applications.get(applicationId);
      }
      // The round keeps a type hidden since; a change to another type must pick a shown one.
      const type = typeChanged ? await this.types.selectable(input.typeId) : round.type;
      const newIds = input.interviewerIds.filter((id) => !currentIds.includes(id));
      await this.checkInterviewers(newIds);
      await this.repository.update(
        round.id,
        { typeId: input.typeId, scheduledAt: at, place, note },
        peopleChanged ? input.interviewerIds : null,
        this.access.actorId(),
      );
      const subject = subjectOf(type);
      const changes: AuditChange[] = [];
      if (typeChanged) changes.push({ field: 'roundType', before: typeNames(round.type), after: typeNames(type), subject });
      if (atChanged) changes.push({ field: 'roundAt', before: round.scheduledAt?.toISOString() ?? null, after: at.toISOString(), subject });
      if (place !== round.place) changes.push({ field: 'roundPlace', before: mark(round.place), after: place ? 'changed' : null, subject });
      if (peopleChanged) changes.push({ field: 'interviewers', before: currentIds.length, after: input.interviewerIds.length, subject });
      if (note !== round.note) changes.push({ field: 'roundNote', before: mark(round.note), after: note ? 'changed' : null, subject });
      await this.record('recruitment.application.round_update', row, changes);
      return this.applications.get(applicationId);
    });
  }

  /** `PUT …/rounds/:roundId/result` — Passed, Didn't pass, Didn't attend, or Scheduled again. */
  async setResult(applicationId: string, roundId: string, result: InterviewRoundResult, version: number): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row, round } = await this.lockRound(applicationId, roundId);
      const outcome = roundWriteOutcome({
        stage: row.stage,
        cancelled: round.cancelledAt !== null,
        action: 'result',
        same: round.result === result,
        version: round.version,
        sentVersion: version,
      });
      if (!this.proceed(outcome, round)) {
        await this.record('recruitment.application.round_result', row, []);
        return this.applications.get(applicationId);
      }
      await this.repository.setResult(round.id, result, this.access.actorId());
      await this.record('recruitment.application.round_result', row, [
        { field: 'roundResult', before: round.result, after: result, subject: subjectOf(round.type) },
      ]);
      return this.applications.get(applicationId);
    });
  }

  /** `POST …/rounds/:roundId/cancel` — kept, marked cancelled; a second click is a no-op. */
  async cancel(applicationId: string, roundId: string, version: number): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row, round } = await this.lockRound(applicationId, roundId);
      const outcome = roundWriteOutcome({
        stage: row.stage,
        cancelled: round.cancelledAt !== null,
        action: 'cancel',
        same: false,
        version: round.version,
        sentVersion: version,
      });
      if (!this.proceed(outcome, round)) {
        await this.record('recruitment.application.round_cancel', row, []);
        return this.applications.get(applicationId);
      }
      await this.repository.cancel(round.id, this.jobs.now(), this.access.actorId());
      await this.record('recruitment.application.round_cancel', row, [
        { field: 'roundCancelled', before: false, after: true, subject: subjectOf(round.type) },
      ]);
      return this.applications.get(applicationId);
    });
  }

  /** The application locked for a write (see the class), then its round — 404 when not one of its rounds. */
  private async lockRound(applicationId: string, roundId: string): Promise<{ row: ApplicationRow; round: RoundRow }> {
    const { row } = await this.pipeline.lockForWrite(applicationId, MANAGE);
    const round = await this.repository.lockOne(applicationId, roundId);
    if (!round) throw new NotFoundException();
    return { row, round };
  }

  /**
   * Each interviewer through HR's front door. Unknown or outside the caller's `hr.employees.view`
   * scope → 400 `INTERVIEWER_NOT_AVAILABLE` (HR's bare 404 would read as "application not found").
   */
  private async checkInterviewers(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      try {
        await this.employees.get(id);
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof ForbiddenException) {
          throw CodedException.withData(HttpStatus.BAD_REQUEST, ErrorCode.INTERVIEWER_NOT_AVAILABLE, {}, { employeeId: id });
        }
        throw error;
      }
    }
  }

  /** Throws a refusal; nothing to do for `apply`. */
  private refuse(outcome: RoundOutcome): void {
    if (outcome.kind !== 'refuse') return;
    if (outcome.code === ErrorCode.INTERVIEW_ROUNDS_FULL) {
      throw CodedException.withParams(HttpStatus.CONFLICT, outcome.code, { max: RECRUITMENT_LIMITS.roundsMax });
    }
    throw new CodedException(HttpStatus.CONFLICT, outcome.code);
  }

  /**
   * True: go ahead. False: a repeat — nothing written (the caller's empty entry call satisfies
   * `@Audited`). A stale screen → 409 `INTERVIEW_ROUND_CHANGED` with who last changed it and when.
   */
  private proceed(outcome: RoundOutcome, round: RoundRow): boolean {
    if (outcome.kind === 'apply') return true;
    if (outcome.kind === 'noop') return false;
    if (outcome.kind === 'stale') {
      const by = round.updatedBy?.name ?? '';
      const at = round.updatedAt.toISOString();
      throw CodedException.withData(HttpStatus.CONFLICT, ErrorCode.INTERVIEW_ROUND_CHANGED, { by, at }, { by: by || null, at, version: round.version });
    }
    this.refuse(outcome);
    return false;
  }

  /** One entry on the application, by reference (an empty list writes nothing but satisfies `@Audited`). */
  private record(action: AuditAction, row: Pick<ApplicationRow, 'id' | 'reference'>, changes: AuditChange[]): Promise<void> {
    return this.audit.record({
      action,
      entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
      changes,
    });
  }
}
