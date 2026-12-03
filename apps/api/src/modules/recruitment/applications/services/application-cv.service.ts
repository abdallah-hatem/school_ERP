import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditEntityType, type AuthUser, type PermissionKey } from '@school-erp/shared';
import { AuditService } from '../../../../core/audit';
import { AfterCommit } from '../../../../database/transactions';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import { jobInScope } from '../../jobs/jobs.pure';
import { sameApplicant } from '../intake.pure';
import { ApplicationRecordsRepository } from '../repositories/application-records.repository';

const VIEW: PermissionKey = 'recruitment.applications.view';

/**
 * Who may open an application's CV (spec → Who can open CVs; plan T4): `recruitment.applications.view`
 * covering the application's job's stage — never one's own application (G-6), never a deleted one.
 * Anything else is 404, the answer the application itself gives. Each opening is an audit entry
 * `recruitment.application.cv_open` (a sensitive folder, like a contract document).
 */
@Injectable()
export class ApplicationCvService {
  constructor(
    private readonly records: ApplicationRecordsRepository,
    private readonly access: RecruitmentAccessService,
    private readonly audit: AuditService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** Whether `user` may open the CV at `url` (found through the stored link, never the name). */
  async canOpen(user: Pick<AuthUser, 'id'>, url: string): Promise<boolean> {
    const row = await this.records.findByCvUrl(url);
    if (!row || row.deletedAt) return false;
    const stages = await this.records.jobStages([row.jobId]);
    if (!stages.has(row.jobId)) return false;
    if (!jobInScope(await this.access.scopeOf(user, VIEW), stages.get(row.jobId) ?? null)) return false;
    const own = await this.access.ownContactOf(user);
    // A live application always has both; '' matches no contact (theirs are null when missing).
    return !(own && sameApplicant(own, { emailNorm: row.emailNorm ?? '', phoneNorm: row.phoneNorm ?? '' }));
  }

  /** The name the CV at `url` is saved as: its application's reference and its type (`APP-0012.docx`). */
  async downloadName(url: string): Promise<string | null> {
    const row = await this.records.findByCvUrl(url);
    const ext = /\.(pdf|docx)$/.exec(url)?.[1];
    return row && ext ? `${row.reference}.${ext}` : null;
  }

  /** Records one opening of the CV at `url`, in a transaction of its own (the GET has none). */
  async recordOpened(url: string): Promise<void> {
    await this.afterCommit.inTransaction(async () => {
      const row = await this.records.findByCvUrl(url);
      if (!row) throw new NotFoundException();
      await this.audit.record({
        action: 'recruitment.application.cv_open',
        entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
      });
    });
  }
}
