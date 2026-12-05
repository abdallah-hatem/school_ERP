import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionHost } from '@nestjs-cls/transactional';
import {
  APPLICATION_STAGES,
  IN_PROGRESS_STAGES,
  normalizeApplicantPhone,
  type ApplicationDeletionReason,
  type ApplicationStage,
  type ApplicationStageCounts,
  type RejectionReason,
  type WorkSystem,
} from '@school-erp/shared';
import { searchWhere } from '../../../../common/repositories/search';
import type { DbAdapter, DbClient } from '../../../../database/transactions';
import type { OwnContact } from '../../access/recruitment-access.service';
import type { JobScope } from '../../jobs/jobs.pure';
import { emptyCounts, JOB_STAGES_SCOPE_SELECT, jobScopeWhere } from '../../jobs/repositories/jobs.repository';

const JOB_REF_SELECT = {
  id: true,
  publicId: true,
  titleEn: true,
  titleAr: true,
  status: true,
  // The job's main and other stages: who in a stage sees it (owner, 2026-12-05).
  ...JOB_STAGES_SCOPE_SELECT,
} as const;

/** An application row as the lists show it. */
export const APPLICATION_LIST_SELECT = {
  id: true,
  reference: true,
  jobId: true,
  fullName: true,
  email: true,
  phone: true,
  emailNorm: true,
  phoneNorm: true,
  stage: true,
  decidedFromStage: true,
  appliedAt: true,
  appliedAgainCount: true,
  appliedAgainAt: true,
  decidedAt: true,
  deletedAt: true,
  employeeId: true,
  // The CV on the list's rows too (attachments show on rows).
  cvUrl: true,
  cvMimeType: true,
  cvSizeBytes: true,
  job: { select: JOB_REF_SELECT },
} satisfies Prisma.RecruitmentApplicationSelect;

export type ApplicationListRow = Prisma.RecruitmentApplicationGetPayload<{ select: typeof APPLICATION_LIST_SELECT }>;

/** One application with everything its page shows. */
export const APPLICATION_SELECT = {
  ...APPLICATION_LIST_SELECT,
  nationalId: true,
  note: true,
  language: true,
  consentAt: true,
  privacyNoticeVersion: true,
  stageChangedAt: true,
  rejectionReason: true,
  rejectionNote: true,
  interviewAt: true,
  interviewPlace: true,
  deletionReason: true,
  deletionNote: true,
  stageChangedBy: { select: { name: true } },
  // The employee created from it (plan T6) — HR's table, read only.
  employee: { select: { id: true, code: true, nameEn: true, nameAr: true, status: true } },
  answers: {
    select: {
      questionId: true,
      valueText: true,
      valueBool: true,
      question: { select: { labelEn: true, labelAr: true, type: true, sortOrder: true, createdAt: true } },
    },
  },
  notes: {
    select: { id: true, text: true, authorName: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  ratings: {
    select: { userId: true, stars: true, updatedAt: true, user: { select: { name: true } } },
    orderBy: [{ updatedAt: 'asc' }, { userId: 'asc' }],
  },
} satisfies Prisma.RecruitmentApplicationSelect;

export type ApplicationRow = Prisma.RecruitmentApplicationGetPayload<{ select: typeof APPLICATION_SELECT }>;

/** A job's fields the employee pre-fill reads (plan T6). */
export interface JobForEmployeeDraft {
  employmentType: WorkSystem | null;
  stage: { id: string; isActive: boolean } | null;
  /** Its other stages (owner, 2026-12-05), in stage order, each with whether it is still visible. */
  otherStages: { stage: { id: string; nameEn: string; nameAr: string; isActive: boolean } }[];
  department: { id: string; isActive: boolean } | null;
  jobTitle: { id: string; isActive: boolean } | null;
}

/** The fields a pipeline action writes (never the applicant's own, never the search columns). */
export interface StageData {
  stage?: ApplicationStage;
  decidedFromStage?: ApplicationStage | null;
  decidedAt?: Date | null;
  rejectionReason?: RejectionReason | null;
  rejectionNote?: string | null;
  interviewAt?: Date | null;
  interviewPlace?: string | null;
  stageChangedById?: string | null;
  stageChangedAt?: Date;
}

export interface ApplicationListFilter {
  jobId?: string;
  stage?: ApplicationStage;
  search?: string;
}

/**
 * Leaves the reader's own application out (G-6), keeping every row whose email or phone is NULL — a
 * deleted application has both NULL, and a plain `<>` (`NOT (email_norm = …)`) would drop it from
 * everyone's lists (T1 review). Each column: NULL, or different.
 */
export function notOwnWhere(own: OwnContact | null): Prisma.RecruitmentApplicationWhereInput {
  const and: Prisma.RecruitmentApplicationWhereInput[] = [];
  if (own?.emailNorm) and.push({ OR: [{ emailNorm: null }, { emailNorm: { not: own.emailNorm } }] });
  if (own?.phoneNorm) and.push({ OR: [{ phoneNorm: null }, { phoneNorm: { not: own.phoneNorm } }] });
  return and.length > 0 ? { AND: and } : {};
}

/**
 * The typed search over reference, name, email and phone (the generated search columns; a deleted
 * application has only its reference there), plus the phone's matching form: `+20 100 123 4567`
 * finds an application typed as `01001234567` (G-10).
 */
export function applicationSearchWhere(search: string | undefined): Prisma.RecruitmentApplicationWhereInput {
  const text = searchWhere(search);
  if (!text) return {};
  const phoneNorm = search ? normalizeApplicantPhone(search) : null;
  return phoneNorm ? { OR: [text, { phoneNorm }] } : text;
}

/**
 * The pipeline's reads and writes (plan T5): the lists with their stage counts, one application with
 * its answers, notes and ratings, the row locks, the stage writes, notes, ratings and Delete now's
 * clearing. All in the caller's transaction (`txHost.tx`), so a change and its audit entry commit
 * together.
 */
@Injectable()
export class ApplicationsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  findById(id: string): Promise<ApplicationRow | null> {
    return this.db.recruitmentApplication.findUnique({ where: { id }, select: APPLICATION_SELECT });
  }

  /** The job an application belongs to (to lock it first: the job, then the application). */
  async jobIdOf(id: string): Promise<string | null> {
    const row = await this.db.recruitmentApplication.findUnique({ where: { id }, select: { jobId: true } });
    return row?.jobId ?? null;
  }

  /**
   * A shared lock on the job's row: writes on its applications run side by side, but an archive (which
   * locks the job for update) waits for them — and they for it, then see it archived (G-1).
   */
  async lockJobShared(jobId: string): Promise<void> {
    await this.db.$queryRaw`SELECT "id" FROM "recruitment_jobs" WHERE "id" = ${jobId}::uuid FOR SHARE`;
  }

  /**
   * The job's row locked for update (Reject the remaining): no other write on its applications runs
   * until this transaction ends, so the count checked is the count rejected.
   */
  async lockJobForUpdate(jobId: string): Promise<void> {
    await this.db.$queryRaw`SELECT "id" FROM "recruitment_jobs" WHERE "id" = ${jobId}::uuid FOR UPDATE`;
  }

  /**
   * Locks the applications' rows for the rest of the transaction, in id order (two bulk actions never
   * deadlock) — only those of `jobId` when given (bulk reject never locks another job's rows).
   */
  async lock(ids: readonly string[], jobId?: string): Promise<void> {
    if (ids.length === 0) return;
    const ofJob = jobId ? Prisma.sql`AND "job_id" = ${jobId}::uuid` : Prisma.empty;
    await this.db.$queryRaw`
      SELECT "id" FROM "recruitment_applications"
      WHERE "id" = ANY(${[...ids]}::uuid[]) ${ofJob}
      ORDER BY "id"
      FOR UPDATE`;
  }

  /** One page of applications, newest first, with the count per stage over the search (before the stage filter). */
  async listPage(
    filter: ApplicationListFilter,
    scope: JobScope,
    own: OwnContact | null,
    page: number,
    limit: number,
  ): Promise<{ rows: ApplicationListRow[]; total: number; counts: ApplicationStageCounts }> {
    const base: Prisma.RecruitmentApplicationWhereInput = {
      AND: [
        { job: jobScopeWhere(scope) },
        filter.jobId ? { jobId: filter.jobId } : {},
        notOwnWhere(own),
        applicationSearchWhere(filter.search),
      ],
    };
    const where: Prisma.RecruitmentApplicationWhereInput = filter.stage ? { AND: [base, { stage: filter.stage }] } : base;
    const [rows, total, grouped] = await Promise.all([
      this.db.recruitmentApplication.findMany({
        where,
        select: APPLICATION_LIST_SELECT,
        orderBy: [{ appliedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.recruitmentApplication.count({ where }),
      this.db.recruitmentApplication.groupBy({ by: ['stage'], where: base, _count: { _all: true } }),
    ]);
    const counts = emptyCounts();
    for (const g of grouped) {
      if (!APPLICATION_STAGES.includes(g.stage)) continue;
      counts[g.stage] = g._count._all;
      counts.total += g._count._all;
      if (IN_PROGRESS_STAGES.includes(g.stage)) counts.inProgress += g._count._all;
    }
    return { rows, total, counts };
  }

  /**
   * "Select all N matching" (G-5): one job's applications in progress that the list's stage and
   * search match, without the reader's own, newest first as the list orders them — at most `take` —
   * and how many match in all.
   */
  async selectable(
    filter: { jobId: string; stage?: ApplicationStage; search?: string },
    own: OwnContact | null,
    take: number,
  ): Promise<{ rows: { id: string; stage: ApplicationStage; reference: string }[]; total: number }> {
    const stages = IN_PROGRESS_STAGES.filter((stage) => !filter.stage || stage === filter.stage);
    const where: Prisma.RecruitmentApplicationWhereInput = {
      AND: [{ jobId: filter.jobId }, { stage: { in: [...stages] } }, notOwnWhere(own), applicationSearchWhere(filter.search)],
    };
    const [rows, total] = await Promise.all([
      this.db.recruitmentApplication.findMany({
        where,
        select: { id: true, stage: true, reference: true },
        orderBy: [{ appliedAt: 'desc' }, { id: 'asc' }],
        take,
      }),
      this.db.recruitmentApplication.count({ where }),
    ]);
    return { rows, total };
  }

  /** Every application of the job still in progress (the reader's own too), for Reject the remaining. */
  inProgressOf(jobId: string): Promise<ApplicationListRow[]> {
    return this.db.recruitmentApplication.findMany({
      where: { jobId, stage: { in: [...IN_PROGRESS_STAGES] } },
      select: APPLICATION_LIST_SELECT,
      orderBy: { id: 'asc' },
    });
  }

  /** Ids of the applications to the jobs in `scope`, without the reader's own (the audit log's access check). */
  async idsVisible(scope: JobScope, own: OwnContact | null): Promise<string[]> {
    const rows = await this.db.recruitmentApplication.findMany({
      where: { AND: [{ job: jobScopeWhere(scope) }, notOwnWhere(own)] },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /**
   * Ids of the viewer's own applications (G-6): their linked employee's email or phone. Equality
   * never matches NULL, so a deleted application (email and phone NULL) is nobody's.
   */
  async ownIds(own: OwnContact): Promise<string[]> {
    const or: Prisma.RecruitmentApplicationWhereInput[] = [];
    if (own.emailNorm) or.push({ emailNorm: own.emailNorm });
    if (own.phoneNorm) or.push({ phoneNorm: own.phoneNorm });
    if (or.length === 0) return [];
    const rows = await this.db.recruitmentApplication.findMany({ where: { OR: or }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Activity's search: the applications `q` finds (reference; name, email, phone while not deleted). */
  async idsMatching(q: string): Promise<string[]> {
    const where = applicationSearchWhere(q);
    if (Object.keys(where).length === 0) return [];
    const rows = await this.db.recruitmentApplication.findMany({ where, select: { id: true }, take: 1000 });
    return rows.map((r) => r.id);
  }

  /** Each application's stars (for the list's average). */
  async starsOf(ids: readonly string[]): Promise<Map<string, number[]>> {
    const out = new Map<string, number[]>(ids.map((id) => [id, []]));
    if (ids.length === 0) return out;
    const rows = await this.db.recruitmentApplicationRating.findMany({
      where: { applicationId: { in: [...ids] } },
      select: { applicationId: true, stars: true },
    });
    for (const r of rows) out.get(r.applicationId)?.push(r.stars);
    return out;
  }

  /**
   * The same applicant's other live applications (same email or phone), to the jobs in `scope`,
   * newest first; never this one, never the reader's own (G-6).
   */
  others(
    self: { id: string; emailNorm: string | null; phoneNorm: string | null },
    scope: JobScope,
    own: OwnContact | null,
  ): Promise<ApplicationListRow[]> {
    const contact: Prisma.RecruitmentApplicationWhereInput[] = [];
    if (self.emailNorm) contact.push({ emailNorm: self.emailNorm });
    if (self.phoneNorm) contact.push({ phoneNorm: self.phoneNorm });
    if (contact.length === 0) return Promise.resolve([]);
    return this.db.recruitmentApplication.findMany({
      where: {
        AND: [{ id: { not: self.id } }, { deletedAt: null }, { OR: contact }, { job: jobScopeWhere(scope) }, notOwnWhere(own)],
      },
      select: APPLICATION_LIST_SELECT,
      orderBy: [{ appliedAt: 'desc' }, { id: 'asc' }],
      take: 50,
    });
  }

  /** The selected rows of one job, for bulk reject (the caller has locked them). */
  findForBulk(jobId: string, ids: readonly string[]): Promise<ApplicationListRow[]> {
    return this.db.recruitmentApplication.findMany({
      where: { jobId, id: { in: [...ids] } },
      select: APPLICATION_LIST_SELECT,
    });
  }

  /**
   * What the employee pre-fill takes from the job (plan T6): its stage, department and job title with
   * whether each is still visible (core's and HR's lists, read only), and its employment type.
   */
  jobForEmployeeDraft(jobId: string): Promise<JobForEmployeeDraft | null> {
    return this.db.recruitmentJob.findUnique({
      where: { id: jobId },
      select: {
        employmentType: true,
        stage: { select: { id: true, isActive: true } },
        otherStages: {
          select: { stage: { select: { id: true, nameEn: true, nameAr: true, isActive: true } } },
          orderBy: [{ stage: { sortOrder: 'asc' } }, { stage: { nameEn: 'asc' } }],
        },
        department: { select: { id: true, isActive: true } },
        jobTitle: { select: { id: true, isActive: true } },
      },
    });
  }

  /**
   * Links the employee to the application (plan T6; G-24). The caller holds the application's row
   * lock and has checked it isn't linked yet. False when another application holds the employee —
   * the unique index on `employee_id`, which also settles two links of one employee at once (the
   * second waits for the first's commit, then fails here).
   */
  async linkEmployee(id: string, employeeId: string): Promise<boolean> {
    try {
      await this.db.recruitmentApplication.update({ where: { id }, data: { employeeId } });
      return true;
    } catch (e) {
      // not reported: a duplicate (P2002) means another application holds the employee — the answer; anything else is re-thrown.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    }
  }

  /** Whether another application is already linked to the employee (G-24; one application per employee). */
  async isEmployeeLinked(employeeId: string): Promise<boolean> {
    const row = await this.db.recruitmentApplication.findUnique({ where: { employeeId }, select: { id: true } });
    return row !== null;
  }

  updateStage(id: string, data: StageData): Promise<ApplicationRow> {
    return this.db.recruitmentApplication.update({ where: { id }, data, select: APPLICATION_SELECT });
  }

  /** Rejecting many: each keeps the stage it left (Reopen's target) — one statement. */
  async rejectMany(
    ids: readonly string[],
    data: { rejectionReason: RejectionReason; rejectionNote: string | null; by: string | null; at: Date },
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.db.$executeRaw`
      UPDATE "recruitment_applications"
      SET "decided_from_stage" = "stage",
          "stage" = 'REJECTED',
          "decided_at" = ${data.at},
          "rejection_reason" = ${data.rejectionReason}::"RecruitmentRejectionReason",
          "rejection_note" = ${data.rejectionNote},
          "stage_changed_by_id" = ${data.by}::uuid,
          "stage_changed_at" = ${data.at},
          "updated_at" = ${data.at}
      WHERE "id" = ANY(${[...ids]}::uuid[])`;
  }

  /** Appends a note (there is no edit or delete). Returns how many notes it now has. */
  async addNote(applicationId: string, text: string, author: { id: string | null; name: string }): Promise<number> {
    await this.db.recruitmentApplicationNote.create({
      data: { applicationId, text, authorId: author.id, authorName: author.name },
    });
    return this.db.recruitmentApplicationNote.count({ where: { applicationId } });
  }

  async notesCount(applicationId: string): Promise<number> {
    return this.db.recruitmentApplicationNote.count({ where: { applicationId } });
  }

  /** One person's stars on one application, or null. */
  async starsBy(applicationId: string, userId: string): Promise<number | null> {
    const row = await this.db.recruitmentApplicationRating.findUnique({
      where: { applicationId_userId: { applicationId, userId } },
      select: { stars: true },
    });
    return row?.stars ?? null;
  }

  /** Sets (or, with null, clears) one person's rating: one row per person per application. */
  async setStars(applicationId: string, userId: string, stars: number | null): Promise<void> {
    if (stars === null) {
      await this.db.recruitmentApplicationRating.deleteMany({ where: { applicationId, userId } });
      return;
    }
    await this.db.recruitmentApplicationRating.upsert({
      where: { applicationId_userId: { applicationId, userId } },
      create: { applicationId, userId, stars },
      update: { stars },
    });
  }

  /** A user's name as it is now (a note keeps it as written). */
  async userName(userId: string): Promise<string | null> {
    const row = await this.db.user.findUnique({ where: { id: userId }, select: { name: true } });
    return row?.name ?? null;
  }

  /**
   * Deletes an application's personal data (spec → Retention; Delete now, G-23): its answers, notes
   * and ratings go; name, phone, email, national ID, note and rejection note are cleared; deleted at
   * and the reason are set. The CV's link stays, marked to delete, until the file is really gone
   * (`clearCv`) — a deleted application's CV opens for nobody meanwhile. The bare line remains.
   */
  async purge(
    id: string,
    data: { at: Date; reason: ApplicationDeletionReason; note: string | null; hasCv: boolean },
  ): Promise<void> {
    await this.db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: id } });
    await this.db.recruitmentApplicationNote.deleteMany({ where: { applicationId: id } });
    await this.db.recruitmentApplicationRating.deleteMany({ where: { applicationId: id } });
    await this.db.recruitmentApplication.update({
      where: { id },
      data: {
        fullName: null,
        phone: null,
        phoneNorm: null,
        email: null,
        emailNorm: null,
        nationalId: null,
        note: null,
        rejectionNote: null,
        deletedAt: data.at,
        deletionReason: data.reason,
        deletionNote: data.note,
        cvPendingDelete: data.hasCv,
      },
    });
  }

  /** The CV file is gone: the link and its details are cleared. */
  async clearCv(id: string): Promise<void> {
    await this.db.recruitmentApplication.update({
      where: { id },
      data: { cvUrl: null, cvMimeType: null, cvSizeBytes: null, cvPendingDelete: false },
    });
  }
}
