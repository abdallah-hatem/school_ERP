import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { PURGEABLE_STAGES, type ApplicationStage } from '@school-erp/shared';
import type { DbAdapter, DbClient } from '../../../../database/transactions';

/** One application the purge looks at, read under its row lock. */
export interface RetentionCandidate {
  id: string;
  reference: string;
  jobId: string;
  stage: ApplicationStage;
  decidedAt: Date | null;
  deletedAt: Date | null;
  cvUrl: string | null;
}

/**
 * The retention purge's reads (plan T7): which applications may be due, the CVs still marked to
 * delete, and every CV link in use (the orphan sweep). The clearing itself is
 * `ApplicationsRepository.purge` / `clearCv` — the same as Delete now's.
 */
@Injectable()
export class RetentionRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /**
   * Ids of the Rejected or Withdrawn applications, not deleted, whose latest decision was before
   * `decidedBefore` (the first instant after the cutoff day), oldest decision first. The job
   * re-checks each under its row lock.
   */
  async dueIds(decidedBefore: Date): Promise<string[]> {
    const rows = await this.db.recruitmentApplication.findMany({
      where: { stage: { in: [...PURGEABLE_STAGES] }, deletedAt: null, decidedAt: { lt: decidedBefore } },
      select: { id: true },
      orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => r.id);
  }

  /** One application as the purge decides on it (after `ApplicationsRepository.lock`). */
  candidate(id: string): Promise<RetentionCandidate | null> {
    return this.db.recruitmentApplication.findUnique({
      where: { id },
      select: { id: true, reference: true, jobId: true, stage: true, decidedAt: true, deletedAt: true, cvUrl: true },
    });
  }

  /** The deleted applications whose CV file couldn't be deleted yet (`cv_pending_delete`). */
  pendingCvDeletes(): Promise<{ id: string; cvUrl: string }[]> {
    return this.db.recruitmentApplication
      .findMany({
        where: { cvPendingDelete: true, cvUrl: { not: null } },
        select: { id: true, cvUrl: true },
        orderBy: { id: 'asc' },
      })
      .then((rows) => rows.flatMap((r) => (r.cvUrl ? [{ id: r.id, cvUrl: r.cvUrl }] : [])));
  }

  /** Every CV link an application row points at — live, deleted with the file still marked, any job. */
  async cvUrlsInUse(): Promise<Set<string>> {
    const rows = await this.db.recruitmentApplication.findMany({
      where: { cvUrl: { not: null } },
      select: { cvUrl: true },
    });
    return new Set(rows.flatMap((r) => (r.cvUrl ? [r.cvUrl] : [])));
  }
}
