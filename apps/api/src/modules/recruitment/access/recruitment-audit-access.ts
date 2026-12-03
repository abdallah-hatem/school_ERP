import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditEntityType } from '@school-erp/shared';
import { AuditRecordAccess, type VisibleRecords } from '../../../core/audit';
import { JobsRepository } from '../jobs/repositories/jobs.repository';
import { RecruitmentAccessService } from './recruitment-access.service';

/**
 * Tells the audit log which recruitment records the viewer may read (§2, §9): a job's entries need
 * `recruitment.jobs.view` covering its stage, so a stage head's Activity and a job's History hold
 * only their stages' jobs (G-21), and a job outside their reach answers 404. Applications join with
 * the pipeline (T5).
 */
@Injectable()
export class RecruitmentAuditAccess implements OnModuleInit {
  constructor(
    private readonly audit: AuditRecordAccess,
    private readonly access: RecruitmentAccessService,
    private readonly jobs: JobsRepository,
  ) {}

  onModuleInit(): void {
    this.audit.register(AuditEntityType.RECRUITMENT_JOB, () => this.visibleJobs());
  }

  private async visibleJobs(): Promise<VisibleRecords> {
    const scope = await this.access.scope('recruitment.jobs.view');
    if (scope.kind === 'all') return 'all';
    if (scope.kind === 'none') return [];
    return this.jobs.idsInScope(scope);
  }
}
