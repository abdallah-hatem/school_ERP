import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '@prisma/client';
import type { InterviewRoundResult } from '@school-erp/shared';
import type { DbAdapter, DbClient } from '../../../../database/transactions';

/** A round with everything the application page shows. */
export const ROUND_SELECT = {
  id: true,
  applicationId: true,
  scheduledAt: true,
  place: true,
  result: true,
  note: true,
  cancelledAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  type: { select: { id: true, nameEn: true, nameAr: true, isActive: true } },
  cancelledBy: { select: { name: true } },
  updatedBy: { select: { name: true } },
  // HR's employees, read only (reading another module's table is allowed; writing never).
  interviewers: {
    select: { employee: { select: { id: true, code: true, nameEn: true, nameAr: true } } },
    orderBy: [{ sortOrder: 'asc' }, { employeeId: 'asc' }],
  },
} satisfies Prisma.RecruitmentInterviewRoundSelect;

export type RoundRow = Prisma.RecruitmentInterviewRoundGetPayload<{ select: typeof ROUND_SELECT }>;

/** An application's rounds in date order (an undated one, from the old interview, first), then as added. */
const ROUND_ORDER: Prisma.RecruitmentInterviewRoundOrderByWithRelationInput[] = [
  { scheduledAt: { sort: 'asc', nulls: 'first' } },
  { createdAt: 'asc' },
  { id: 'asc' },
];

/** What a new round or an edit writes. */
export interface RoundData {
  typeId: string;
  scheduledAt: Date;
  place: string | null;
  note: string | null;
}

/**
 * Interview rounds (owner, 2026-12-05): an application's rounds in order, one round locked for a
 * write, the writes, and the rounds the applications list's line needs — all in the caller's
 * transaction (`txHost.tx`), so a change and its audit entry commit together.
 */
@Injectable()
export class RoundsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /** One application's rounds, cancelled ones included, in order. */
  ofApplication(applicationId: string): Promise<RoundRow[]> {
    return this.db.recruitmentInterviewRound.findMany({ where: { applicationId }, select: ROUND_SELECT, orderBy: ROUND_ORDER });
  }

  /** The rounds of several applications (the list's line), in order. */
  ofApplications(applicationIds: readonly string[]): Promise<RoundRow[]> {
    if (applicationIds.length === 0) return Promise.resolve([]);
    return this.db.recruitmentInterviewRound.findMany({
      where: { applicationId: { in: [...applicationIds] } },
      select: ROUND_SELECT,
      orderBy: ROUND_ORDER,
    });
  }

  count(applicationId: string): Promise<number> {
    return this.db.recruitmentInterviewRound.count({ where: { applicationId } });
  }

  /**
   * One round of the application, its row locked for the rest of the transaction (the caller holds
   * the application's lock already). Null when it isn't one of the application's rounds.
   */
  async lockOne(applicationId: string, roundId: string): Promise<RoundRow | null> {
    await this.db.$queryRaw`
      SELECT "id" FROM "recruitment_interview_rounds"
      WHERE "id" = ${roundId}::uuid AND "application_id" = ${applicationId}::uuid
      FOR UPDATE`;
    return this.db.recruitmentInterviewRound.findFirst({ where: { id: roundId, applicationId }, select: ROUND_SELECT });
  }

  async create(applicationId: string, data: RoundData, interviewerIds: readonly string[], by: string | null): Promise<RoundRow> {
    const round = await this.db.recruitmentInterviewRound.create({
      data: {
        applicationId,
        ...data,
        createdById: by,
        updatedById: by,
        interviewers: { create: interviewerIds.map((employeeId, sortOrder) => ({ employeeId, sortOrder })) },
      },
      select: { id: true },
    });
    return (await this.db.recruitmentInterviewRound.findUnique({ where: { id: round.id }, select: ROUND_SELECT }))!;
  }

  /** An edit: the fields, the interviewers (replaced when given) and the next version. */
  async update(id: string, data: Partial<RoundData>, interviewerIds: readonly string[] | null, by: string | null): Promise<void> {
    if (interviewerIds) {
      await this.db.recruitmentInterviewRoundInterviewer.deleteMany({ where: { roundId: id } });
      await this.db.recruitmentInterviewRoundInterviewer.createMany({
        data: interviewerIds.map((employeeId, sortOrder) => ({ roundId: id, employeeId, sortOrder })),
      });
    }
    await this.db.recruitmentInterviewRound.update({
      where: { id },
      data: { ...data, updatedById: by, version: { increment: 1 } },
    });
  }

  async setResult(id: string, result: InterviewRoundResult, by: string | null): Promise<void> {
    await this.db.recruitmentInterviewRound.update({ where: { id }, data: { result, updatedById: by, version: { increment: 1 } } });
  }

  async cancel(id: string, at: Date, by: string | null): Promise<void> {
    await this.db.recruitmentInterviewRound.update({
      where: { id },
      data: { cancelledAt: at, cancelledById: by, updatedById: by, version: { increment: 1 } },
    });
  }
}
