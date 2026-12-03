import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { DbAdapter, DbClient } from '../../../../database/transactions';
import type { JobScope } from '../../jobs/jobs.pure';
import { jobScopeWhere } from '../../jobs/repositories/jobs.repository';

/** An application's CV link and what deciding who may open it needs. */
export interface CvOwnerRow {
  id: string;
  reference: string;
  jobId: string;
  emailNorm: string | null;
  phoneNorm: string | null;
  deletedAt: Date | null;
}

/**
 * The lookups that tell who may see an application's things (plan T4): a CV by its stored link (files
 * follow their record), the applications in a job scope (the audit log), and each job's stage (a
 * notification's scope check).
 */
@Injectable()
export class ApplicationRecordsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /** The application whose stored CV link is `url` — never a name taken apart. */
  findByCvUrl(url: string): Promise<CvOwnerRow | null> {
    return this.db.recruitmentApplication.findUnique({
      where: { cvUrl: url },
      select: { id: true, reference: true, jobId: true, emailNorm: true, phoneNorm: true, deletedAt: true },
    });
  }

  /** Ids of the applications to the jobs in `scope`. */
  async idsInScope(scope: JobScope): Promise<string[]> {
    const rows = await this.db.recruitmentApplication.findMany({
      where: { job: jobScopeWhere(scope) },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /** The stage of each job, by id (absent: no such job; null: no stage). */
  async jobStages(ids: readonly string[]): Promise<Map<string, { id: string; isNoStage: boolean } | null>> {
    const rows = await this.db.recruitmentJob.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, stage: { select: { id: true, isNoStage: true } } },
    });
    return new Map(rows.map((r) => [r.id, r.stage]));
  }
}
