import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationStage,
  JobStatus,
  RECRUITMENT_LIMITS,
  type AllApplicationsQueryParsed,
  type Application,
  type ApplicationJobRef,
  type ApplicationListItem,
  type ApplicationListQueryParsed,
  type ApplicationsPage,
  type InterviewRoundSummary,
  type PermissionKey,
  type SelectableApplications,
  type SelectableApplicationsQueryParsed,
} from '@school-erp/shared';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import { jobInScope } from '../../jobs/jobs.pure';
import { JobsService } from '../../jobs/services/jobs.service';
import { RoundsRepository, type RoundRow } from '../../interviews/repositories/rounds.repository';
import { presentRounds, roundSummary } from '../../interviews/rounds.pure';
import { availableActions, averageStars, isOwnApplication } from '../pipeline.pure';
import {
  ApplicationsRepository,
  type ApplicationListRow,
  type ApplicationRow,
} from '../repositories/applications.repository';

const VIEW: PermissionKey = 'recruitment.applications.view';
const MANAGE: PermissionKey = 'recruitment.applications.manage';

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function jobRef(job: ApplicationListRow['job']): ApplicationJobRef {
  return { id: job.id, publicId: job.publicId, titleEn: job.titleEn, titleAr: job.titleAr, status: job.status };
}

/** The list's interview line: only while at Interview (rounds stay on the page after, read only). */
function roundLine(row: Pick<ApplicationListRow, 'stage'>, rounds: readonly RoundRow[]): InterviewRoundSummary | null {
  return row.stage === ApplicationStage.INTERVIEW ? roundSummary(rounds) : null;
}

function listItem(row: ApplicationListRow, stars: readonly number[], rounds: readonly RoundRow[]): ApplicationListItem {
  return {
    id: row.id,
    reference: row.reference,
    job: jobRef(row.job),
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    stage: row.stage,
    decidedFromStage: row.decidedFromStage,
    appliedAt: row.appliedAt.toISOString(),
    appliedAgainCount: row.appliedAgainCount,
    appliedAgainAt: iso(row.appliedAgainAt),
    decidedAt: iso(row.decidedAt),
    deletedAt: iso(row.deletedAt),
    rating: { average: averageStars(stars), count: stars.length },
    round: roundLine(row, rounds),
    // A deleted application's CV opens for nobody, even while its file waits to be removed.
    cv: row.cvUrl && !row.deletedAt ? { url: row.cvUrl, mimeType: row.cvMimeType, sizeBytes: row.cvSizeBytes } : null,
  };
}

/**
 * Reading applications (§12, spec → F3; plan T5): a job's applications and the overall list —
 * server-paged, searched (reference, name, email, phone and its matching form), filtered by stage,
 * with the count per stage — and one application with its answers, notes, ratings and the same
 * applicant's other applications.
 *
 * Who sees what (§2, G-6, G-21): `recruitment.applications.view` covering the job's stage (a stage
 * head's stages, "also teaches in" included; a job with no stage only with `all`); never the reader's
 * own application — absent from lists, counts and searches, and 404 when opened, like any record
 * they can't see.
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly repository: ApplicationsRepository,
    private readonly jobs: JobsService,
    private readonly access: RecruitmentAccessService,
    private readonly rounds: RoundsRepository,
  ) {}

  /** `GET /recruitment/jobs/:id/applications`: the job must be in reach (else 404 `JOB_NOT_FOUND`). */
  async listForJob(jobId: string, query: ApplicationListQueryParsed): Promise<ApplicationsPage> {
    await this.jobs.findInScope(jobId, VIEW);
    return this.page({ ...query, jobId });
  }

  /**
   * `GET /recruitment/jobs/:id/applications/selectable` ("Select all N matching", G-5): the job in
   * reach of both keys (else 404); its in-progress applications the stage and search match, without
   * the reader's own, at most one more than a bulk reject takes, and how many match in all. An
   * archived job has nothing to select.
   */
  async selectableForJob(jobId: string, query: SelectableApplicationsQueryParsed): Promise<SelectableApplications> {
    const job = await this.jobs.findInScope(jobId, VIEW, MANAGE);
    if (job.status === JobStatus.ARCHIVED) return { total: 0, items: [] };
    const own = await this.access.ownContact();
    const { rows, total } = await this.repository.selectable(
      { jobId: job.id, stage: query.stage, search: query.search },
      own,
      RECRUITMENT_LIMITS.bulkRejectMax + 1,
    );
    return { total, items: rows.map((r) => ({ id: r.id, stage: r.stage, reference: r.reference })) };
  }

  /** `GET /recruitment/applications`: every job the reader may see, or one (`jobId`). */
  async list(query: AllApplicationsQueryParsed): Promise<ApplicationsPage> {
    return this.page(query);
  }

  /** One application. 404 when unknown, outside the reader's reach, or their own (G-6). */
  async get(id: string): Promise<Application> {
    const row = await this.repository.findById(id);
    const scope = await this.access.scope(VIEW);
    if (!row || !jobInScope(scope, row.job.stage)) throw new NotFoundException();
    const own = await this.access.ownContact();
    if (isOwnApplication(own, row)) throw new NotFoundException();
    const others = row.deletedAt ? [] : await this.repository.others(row, scope, own);
    const seesEmployees = await this.access.holds('hr.employees.view');
    return this.present(row, others, await this.rounds.ofApplication(row.id), seesEmployees);
  }

  private async page(query: AllApplicationsQueryParsed): Promise<ApplicationsPage> {
    const scope = await this.access.scope(VIEW);
    const own = await this.access.ownContact();
    const { rows, total, counts } = await this.repository.listPage(
      { jobId: query.jobId, stage: query.stage, search: query.search },
      scope,
      own,
      query.page,
      query.limit,
    );
    const stars = await this.repository.starsOf(rows.map((r) => r.id));
    const interviewing = rows.filter((r) => r.stage === ApplicationStage.INTERVIEW).map((r) => r.id);
    const rounds = new Map<string, RoundRow[]>();
    for (const round of await this.rounds.ofApplications(interviewing)) {
      const list = rounds.get(round.applicationId);
      if (list) list.push(round);
      else rounds.set(round.applicationId, [round]);
    }
    return {
      items: rows.map((r) => listItem(r, stars.get(r.id) ?? [], rounds.get(r.id) ?? [])),
      total,
      page: query.page,
      limit: query.limit,
      counts,
    };
  }

  private present(row: ApplicationRow, others: readonly ApplicationListRow[], rounds: readonly RoundRow[], seesEmployees: boolean): Application {
    const stars = row.ratings.map((r) => r.stars);
    const me = this.access.actorId();
    const answers = [...row.answers].sort(
      (a, b) =>
        a.question.sortOrder - b.question.sortOrder || a.question.createdAt.getTime() - b.question.createdAt.getTime(),
    );
    return {
      ...listItem(row, stars, rounds),
      nationalId: row.nationalId,
      note: row.note,
      language: row.language,
      consentAt: row.consentAt.toISOString(),
      privacyNoticeVersion: row.privacyNoticeVersion,
      rejectionReason: row.rejectionReason,
      rejectionNote: row.rejectionNote,
      rounds: presentRounds(rounds, seesEmployees),
      employeeId: row.employeeId,
      employee: row.employee
        ? {
            id: row.employee.id,
            code: row.employee.code,
            nameEn: row.employee.nameEn,
            nameAr: row.employee.nameAr,
            status: row.employee.status,
          }
        : null,
      stageChange: row.stageChangedAt
        ? { by: row.stageChangedBy?.name ?? null, at: row.stageChangedAt.toISOString() }
        : null,
      deletionReason: row.deletionReason,
      deletionNote: row.deletionNote,
      answers: answers.map((a) => ({
        questionId: a.questionId,
        labelEn: a.question.labelEn,
        labelAr: a.question.labelAr,
        type: a.question.type,
        valueText: a.valueText,
        valueBool: a.valueBool,
      })),
      notes: row.notes.map((n) => ({ id: n.id, text: n.text, authorName: n.authorName, createdAt: n.createdAt.toISOString() })),
      ratings: {
        average: averageStars(stars),
        count: stars.length,
        mine: row.ratings.find((r) => r.userId === me)?.stars ?? null,
        items: row.ratings.map((r) => ({
          userId: r.userId,
          name: r.user.name,
          stars: r.stars,
          updatedAt: r.updatedAt.toISOString(),
        })),
      },
      otherApplications: others.map((o) => ({
        id: o.id,
        reference: o.reference,
        job: jobRef(o.job),
        stage: o.stage,
        appliedAt: o.appliedAt.toISOString(),
      })),
      actions: availableActions({
        stage: row.stage,
        decidedFromStage: row.decidedFromStage,
        hasEmployee: row.employeeId !== null,
        deleted: row.deletedAt !== null,
        jobArchived: row.job.status === JobStatus.ARCHIVED,
      }),
    };
  }
}
