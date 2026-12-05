import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TransactionHost } from '@nestjs-cls/transactional';
import { JobStatus } from '@school-erp/shared';
import type { DbAdapter, DbClient } from '../../../../database/transactions';

const NAMES = { select: { nameEn: true, nameAr: true } } as const;

/**
 * What the website may ever see of a job — and nothing else is read: no ids but the public one, no
 * notes, no counts, no creator or editor, no job title (spec → Never exposed). Selecting only these
 * columns is the first guard; the contract's strict schemas are the second.
 */
export const WEBSITE_JOB_SELECT = {
  publicId: true,
  titleEn: true,
  titleAr: true,
  employmentType: true,
  openings: true,
  deadline: true,
  publishedAt: true,
  department: NAMES,
  stage: { select: { nameEn: true, nameAr: true, isNoStage: true } },
  // Its other stages (owner, 2026-12-05), by name only, in stage order.
  otherStages: {
    select: { stage: { select: { nameEn: true, nameAr: true, isNoStage: true } } },
    orderBy: [{ stage: { sortOrder: 'asc' } }, { stage: { nameEn: 'asc' } }],
  },
} satisfies Prisma.RecruitmentJobSelect;

/** One job's page: the summary, plus its texts, questions and status. */
export const WEBSITE_JOB_DETAIL_SELECT = {
  ...WEBSITE_JOB_SELECT,
  status: true,
  closedAt: true,
  descriptionEn: true,
  descriptionAr: true,
  requirementsEn: true,
  requirementsAr: true,
  questions: {
    select: { id: true, labelEn: true, labelAr: true, type: true, required: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.RecruitmentJobSelect;

export type WebsiteJobRow = Prisma.RecruitmentJobGetPayload<{ select: typeof WEBSITE_JOB_SELECT }>;
export type WebsiteJobDetailRow = Prisma.RecruitmentJobGetPayload<{ select: typeof WEBSITE_JOB_DETAIL_SELECT }>;

/** A published job always has these; a row without them is never shown (it can't be described). */
const DESCRIBABLE: Prisma.RecruitmentJobWhereInput = {
  departmentId: { not: null },
  employmentType: { not: null },
  publishedAt: { not: null },
};

/** The website API's reads (plan T9). Reads only: the one write, a submission, is intake's. */
@Injectable()
export class WebsiteApiRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /**
   * One page of the jobs open and accepting on `today` (a `@db.Date` value: the school's day at UTC
   * midnight) — no deadline, or one today or later — newest published first.
   */
  async openJobsPage(today: Date, page: number, limit: number): Promise<{ rows: WebsiteJobRow[]; total: number }> {
    const where: Prisma.RecruitmentJobWhereInput = {
      ...DESCRIBABLE,
      status: JobStatus.OPEN,
      OR: [{ deadline: null }, { deadline: { gte: today } }],
    };
    const [rows, total] = await Promise.all([
      this.db.recruitmentJob.findMany({
        where,
        select: WEBSITE_JOB_SELECT,
        orderBy: [{ publishedAt: 'desc' }, { publicId: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.recruitmentJob.count({ where }),
    ]);
    return { rows, total };
  }

  /** The job a public id names, whatever its status (the service decides what the website may see). */
  jobByPublicId(publicId: string): Promise<WebsiteJobDetailRow | null> {
    return this.db.recruitmentJob.findFirst({
      where: { publicId, ...DESCRIBABLE },
      select: WEBSITE_JOB_DETAIL_SELECT,
    });
  }
}
