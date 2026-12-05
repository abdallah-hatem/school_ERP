import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionHost } from '@nestjs-cls/transactional';
import {
  APPLICATION_STAGES,
  ApplicationStage,
  IN_PROGRESS_STAGES,
  JobStatus,
  type ApplicationStageCounts,
  type IsoDate,
  type JobListSort,
} from '@school-erp/shared';
import { searchWhere } from '../../../../common/repositories/search';
import { fromIsoDate } from '../../../../common/utils/dates.util';
import type { DbAdapter, DbClient } from '../../../../database/transactions';
import type { OwnContact } from '../../access/recruitment-access.service';
import type { JobScope } from '../jobs.pure';

const REF_SELECT = { id: true, nameEn: true, nameAr: true, isActive: true } as const;

/** "Also teaches in" (owner, 2026-12-05): the job's other stages, in stage order, hidden ones too. */
export const JOB_OTHER_STAGES_SELECT = {
  select: { stage: { select: { ...REF_SELECT, isNoStage: true } } },
  orderBy: [{ stage: { sortOrder: 'asc' } }, { stage: { nameEn: 'asc' } }],
} as const satisfies Prisma.RecruitmentJob$otherStagesArgs;

/** What the scope checks read of a job's stages (`JobStageRefs`): the main one and the others. */
export const JOB_STAGES_SCOPE_SELECT = {
  stage: { select: { id: true, isNoStage: true } },
  otherStages: { select: { stage: { select: { id: true, isNoStage: true } } } },
} as const satisfies Prisma.RecruitmentJobSelect;

/** A job with what its page shows: its list items (hidden or not), questions and who changed it. */
export const JOB_SELECT = {
  id: true,
  publicId: true,
  titleEn: true,
  titleAr: true,
  departmentId: true,
  stageId: true,
  jobTitleId: true,
  employmentType: true,
  openings: true,
  deadline: true,
  descriptionEn: true,
  descriptionAr: true,
  requirementsEn: true,
  requirementsAr: true,
  status: true,
  publishedAt: true,
  closedAt: true,
  closedHow: true,
  archivedAt: true,
  statusChangedAt: true,
  createdAt: true,
  updatedAt: true,
  department: { select: REF_SELECT },
  stage: { select: { ...REF_SELECT, isNoStage: true } },
  otherStages: JOB_OTHER_STAGES_SELECT,
  jobTitle: { select: REF_SELECT },
  questions: {
    select: { id: true, labelEn: true, labelAr: true, type: true, required: true, sortOrder: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  },
  createdBy: { select: { name: true } },
  updatedBy: { select: { name: true } },
  statusChangedBy: { select: { name: true } },
} satisfies Prisma.RecruitmentJobSelect;

export type JobRow = Prisma.RecruitmentJobGetPayload<{ select: typeof JOB_SELECT }>;

/** What a row of the jobs list shows: no texts, questions or people (a lighter read per page). */
export const JOB_LIST_SELECT = {
  id: true,
  publicId: true,
  titleEn: true,
  titleAr: true,
  employmentType: true,
  openings: true,
  deadline: true,
  status: true,
  publishedAt: true,
  closedAt: true,
  closedHow: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  department: { select: REF_SELECT },
  stage: { select: { ...REF_SELECT, isNoStage: true } },
  otherStages: JOB_OTHER_STAGES_SELECT,
} satisfies Prisma.RecruitmentJobSelect;

export type JobListRow = Prisma.RecruitmentJobGetPayload<{ select: typeof JOB_LIST_SELECT }>;

/** A job's own columns, as the service writes them (never the search columns, never the status dates by hand). */
export type JobData = Partial<
  Pick<
    Prisma.RecruitmentJobUncheckedCreateInput,
    | 'titleEn'
    | 'titleAr'
    | 'departmentId'
    | 'stageId'
    | 'jobTitleId'
    | 'employmentType'
    | 'openings'
    | 'deadline'
    | 'descriptionEn'
    | 'descriptionAr'
    | 'requirementsEn'
    | 'requirementsAr'
    | 'status'
    | 'publishedAt'
    | 'closedAt'
    | 'closedHow'
    | 'archivedAt'
    | 'statusChangedById'
    | 'statusChangedAt'
    | 'createdById'
    | 'updatedById'
  >
>;

/** A question to store, in its order; `id` keeps an existing one. */
export interface QuestionData {
  id?: string;
  labelEn: string;
  labelAr: string;
  type: Prisma.RecruitmentJobQuestionCreateWithoutJobInput['type'];
  required: boolean;
}

export interface JobListFilter {
  status?: JobStatus;
  stageId?: string;
  departmentId?: string;
  search?: string;
  sort: JobListSort;
}

/** A list item a job may point at: whether it exists and is visible (G-20). */
export interface ListItemState {
  exists: boolean;
  isActive: boolean;
}

/**
 * The rows a job scope covers, as a Prisma filter: a stage scope covers a job whose main stage **or**
 * any other stage is one of its stages (owner, 2026-12-05) — never through the "no stage" entry.
 */
export function jobScopeWhere(scope: JobScope): Prisma.RecruitmentJobWhereInput {
  switch (scope.kind) {
    case 'all':
      return {};
    case 'none':
      return { id: { in: [] } };
    case 'stages': {
      const ids = [...scope.stageIds];
      return {
        OR: [
          { stageId: { in: ids }, stage: { isNoStage: false } },
          { otherStages: { some: { stageId: { in: ids }, stage: { isNoStage: false } } } },
        ],
      };
    }
  }
}

/** The jobs list's stage filter: the main stage or one of the other stages (owner, 2026-12-05). */
export function jobStageFilterWhere(stageId: string): Prisma.RecruitmentJobWhereInput {
  return { OR: [{ stageId }, { otherStages: { some: { stageId } } }] };
}

const ORDER: Record<JobListSort, Prisma.RecruitmentJobOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { id: 'asc' }],
  deadline: [{ deadline: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }],
  published: [
    { publishedAt: { sort: 'desc', nulls: 'last' } },
    { createdAt: 'desc' },
    { id: 'asc' },
  ],
  title_en: [{ titleEn: 'asc' }, { id: 'asc' }],
  title_ar: [{ titleAr: 'asc' }, { id: 'asc' }],
};

/** Zero in every stage. */
export function emptyCounts(): ApplicationStageCounts {
  const counts = Object.fromEntries(
    APPLICATION_STAGES.map((s) => [s, 0]),
  ) as ApplicationStageCounts;
  counts.total = 0;
  counts.inProgress = 0;
  return counts;
}

/**
 * Job posts (`recruitment_jobs`, `recruitment_job_questions`) and the counts read from their
 * applications. Runs in the caller's transaction when one is open (`txHost.tx`), so a change and
 * its audit entry commit together.
 */
@Injectable()
export class JobsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  findById(id: string): Promise<JobRow | null> {
    return this.db.recruitmentJob.findUnique({ where: { id }, select: JOB_SELECT });
  }

  /** Locks the job's row for the rest of the transaction (two people acting at once); false when it doesn't exist. */
  async lock(id: string): Promise<boolean> {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "recruitment_jobs" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows.length > 0;
  }

  /** One page of the jobs in `scope`, searched (both titles), filtered and ordered in SQL. */
  async listPage(
    filter: JobListFilter,
    scope: JobScope,
    page: number,
    limit: number,
  ): Promise<{ rows: JobListRow[]; total: number }> {
    const where: Prisma.RecruitmentJobWhereInput = {
      AND: [
        jobScopeWhere(scope),
        filter.status ? { status: filter.status } : {},
        filter.stageId ? jobStageFilterWhere(filter.stageId) : {},
        filter.departmentId ? { departmentId: filter.departmentId } : {},
        searchWhere(filter.search) ?? {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.db.recruitmentJob.findMany({
        where,
        select: JOB_LIST_SELECT,
        orderBy: ORDER[filter.sort],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.recruitmentJob.count({ where }),
    ]);
    return { rows, total };
  }

  /**
   * Each job's applications per stage. `own`: the reader's own applicant contact — their application
   * is left out of what they see (G-6), compared with `IS DISTINCT FROM`, so an application whose
   * email or phone is NULL (deleted) still counts (T1 review). Deleted applications count: their
   * bare line keeps the job's figures right (§12 → Privacy).
   */
  async applicationCounts(
    jobIds: readonly string[],
    own: OwnContact | null,
  ): Promise<Map<string, ApplicationStageCounts>> {
    const out = new Map<string, ApplicationStageCounts>(jobIds.map((id) => [id, emptyCounts()]));
    if (jobIds.length === 0) return out;
    const notOwnEmail = own?.emailNorm
      ? Prisma.sql`AND "email_norm" IS DISTINCT FROM ${own.emailNorm}`
      : Prisma.empty;
    const notOwnPhone = own?.phoneNorm
      ? Prisma.sql`AND "phone_norm" IS DISTINCT FROM ${own.phoneNorm}`
      : Prisma.empty;
    const rows = await this.db.$queryRaw<{ job_id: string; stage: ApplicationStage; n: number }[]>`
      SELECT "job_id", "stage"::text AS "stage", COUNT(*)::int AS "n"
      FROM "recruitment_applications"
      WHERE "job_id" = ANY(${[...jobIds]}::uuid[]) ${notOwnEmail} ${notOwnPhone}
      GROUP BY "job_id", "stage"`;
    for (const row of rows) {
      const counts = out.get(row.job_id);
      if (!counts) continue;
      counts[row.stage] = row.n;
      counts.total += row.n;
      if (IN_PROGRESS_STAGES.includes(row.stage)) counts.inProgress += row.n;
    }
    return out;
  }

  /**
   * What each row of the jobs list needs besides its columns, read without loading the texts: whether
   * it has a description in either language (Publish's check), and how many hired applications have
   * no employee record yet (Archive's), over every application, as `archiveCounts`.
   */
  async listFacts(
    jobIds: readonly string[],
  ): Promise<Map<string, { hasDescription: boolean; hiredWithoutEmployee: number }>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db.$queryRaw<
      { id: string; has_description: boolean; hired_without_employee: number }[]
    >`
      SELECT j."id",
        (COALESCE(BTRIM(j."description_en"), '') <> '' OR COALESCE(BTRIM(j."description_ar"), '') <> '')
          AS "has_description",
        (SELECT COUNT(*)::int FROM "recruitment_applications" a
          WHERE a."job_id" = j."id" AND a."stage" = 'HIRED' AND a."employee_id" IS NULL)
          AS "hired_without_employee"
      FROM "recruitment_jobs" j
      WHERE j."id" = ANY(${[...jobIds]}::uuid[])`;
    return new Map(
      rows.map((r) => [
        r.id,
        { hasDescription: r.has_description, hiredWithoutEmployee: r.hired_without_employee },
      ]),
    );
  }

  /**
   * What archiving checks and the job page shows, over every application (the reader's own too: it
   * is a fact about the job): still in progress, and hired without an employee record (G-1).
   */
  async archiveCounts(
    jobId: string,
  ): Promise<{ inProgress: number; hiredWithoutEmployee: number }> {
    const [inProgress, hiredWithoutEmployee] = await Promise.all([
      this.db.recruitmentApplication.count({
        where: { jobId, stage: { in: [...IN_PROGRESS_STAGES] } },
      }),
      this.db.recruitmentApplication.count({
        where: { jobId, stage: ApplicationStage.HIRED, employeeId: null },
      }),
    ]);
    return { inProgress, hiredWithoutEmployee };
  }

  /** Whether the job has had any application (deleted ones too): its questions are locked (E9). */
  async hasApplications(jobId: string): Promise<boolean> {
    return (await this.db.recruitmentApplication.count({ where: { jobId }, take: 1 })) > 0;
  }

  /** Whether each chosen list item exists and is visible now. */
  async listItems(ids: {
    departmentId?: string | null;
    stageId?: string | null;
    jobTitleId?: string | null;
  }): Promise<{ department?: ListItemState; stage?: ListItemState; jobTitle?: ListItemState }> {
    const state = (row: { isActive: boolean } | null): ListItemState => ({
      exists: !!row,
      isActive: !!row?.isActive,
    });
    const [department, stage, jobTitle] = await Promise.all([
      ids.departmentId
        ? this.db.department.findUnique({
            where: { id: ids.departmentId },
            select: { isActive: true },
          })
        : undefined,
      ids.stageId
        ? this.db.stage.findUnique({ where: { id: ids.stageId }, select: { isActive: true } })
        : undefined,
      ids.jobTitleId
        ? this.db.jobTitle.findUnique({ where: { id: ids.jobTitleId }, select: { isActive: true } })
        : undefined,
    ]);
    return {
      ...(department !== undefined ? { department: state(department) } : {}),
      ...(stage !== undefined ? { stage: state(stage) } : {}),
      ...(jobTitle !== undefined ? { jobTitle: state(jobTitle) } : {}),
    };
  }

  /** Whether each stage exists (absent = unknown) and is visible now: a job's other stages (owner, 2026-12-05). */
  async stageStates(ids: readonly string[]): Promise<Map<string, { isActive: boolean; isNoStage: boolean }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.stage.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, isActive: true, isNoStage: true },
    });
    return new Map(rows.map((r) => [r.id, { isActive: r.isActive, isNoStage: r.isNoStage }]));
  }

  /** Whether a public id is already taken (the service draws another; checked first, so the transaction never fails on it). */
  async publicIdTaken(publicId: string): Promise<boolean> {
    return (await this.db.recruitmentJob.count({ where: { publicId } })) > 0;
  }

  /** A new job with its questions and its other stages. */
  create(
    publicId: string,
    data: JobData,
    questions: readonly QuestionData[],
    otherStageIds: readonly string[] = [],
  ): Promise<JobRow> {
    return this.db.recruitmentJob.create({
      data: {
        ...data,
        publicId,
        questions: { create: questions.map((q, i) => ({ ...question(q), sortOrder: i })) },
        otherStages: { create: otherStageIds.map((stageId) => ({ stageId })) },
      },
      select: JOB_SELECT,
    });
  }

  /** Makes the job's other stages exactly `stageIds` (owner, 2026-12-05), in the write's transaction. */
  async replaceOtherStages(jobId: string, stageIds: readonly string[]): Promise<void> {
    await this.db.recruitmentJobStage.deleteMany({ where: { jobId, stageId: { notIn: [...stageIds] } } });
    if (stageIds.length > 0) {
      await this.db.recruitmentJobStage.createMany({
        data: stageIds.map((stageId) => ({ jobId, stageId })),
        skipDuplicates: true,
      });
    }
  }

  update(id: string, data: JobData): Promise<JobRow> {
    return this.db.recruitmentJob.update({ where: { id }, data, select: JOB_SELECT });
  }

  /**
   * Makes the job's questions exactly `questions`, in that order: the ones not named are deleted, the
   * named ones updated, the rest created. Ids are kept, so an answer never loses its question.
   */
  async replaceQuestions(jobId: string, questions: readonly QuestionData[]): Promise<void> {
    const keep = questions.flatMap((q) => (q.id ? [q.id] : []));
    await this.db.recruitmentJobQuestion.deleteMany({ where: { jobId, id: { notIn: keep } } });
    for (const [i, q] of questions.entries()) {
      if (q.id) {
        await this.db.recruitmentJobQuestion.update({
          where: { id: q.id },
          data: { ...question(q), sortOrder: i },
        });
      } else {
        await this.db.recruitmentJobQuestion.create({
          data: { ...question(q), jobId, sortOrder: i },
        });
      }
    }
  }

  /** Deletes a draft (its questions go with it: Cascade). */
  async delete(id: string): Promise<void> {
    await this.db.recruitmentJob.delete({ where: { id } });
  }

  /**
   * The nightly close's candidates (T3): Open jobs whose deadline was before `today` — yesterday
   * **or earlier**, so a run after the server was down catches up (E13). Oldest deadline first.
   */
  async dueForDeadlineClose(today: IsoDate): Promise<string[]> {
    const rows = await this.db.recruitmentJob.findMany({
      where: { status: JobStatus.OPEN, deadline: { lt: fromIsoDate(today) } },
      select: { id: true },
      orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => r.id);
  }

  /** Ids of the jobs in `scope` (the audit log's access check). */
  async idsInScope(scope: JobScope): Promise<string[]> {
    const rows = await this.db.recruitmentJob.findMany({
      where: jobScopeWhere(scope),
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }
}

function question(q: QuestionData) {
  return { labelEn: q.labelEn, labelAr: q.labelAr, type: q.type, required: q.required };
}
