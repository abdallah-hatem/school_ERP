import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditEntityType, type PermissionKey } from '@school-erp/shared';
import { AuditRecordAccess, type VisibleRecords } from '../../../core/audit';
import { ApplicationRecordsRepository } from '../applications/repositories/application-records.repository';
import type { JobScope } from '../jobs/jobs.pure';
import { JobsRepository } from '../jobs/repositories/jobs.repository';
import { RecruitmentAccessService } from './recruitment-access.service';

/**
 * Tells the audit log which recruitment records the viewer may read (§2, §9): a job's entries need
 * `recruitment.jobs.view` covering its stage, so a stage head's Activity and a job's History hold
 * only their stages' jobs (G-21), and a job outside their reach answers 404. An application's
 * entries (received, applied again, CV opened — plan T4) need `recruitment.applications.view`
 * covering its job's stage. Hiding one's own application's entries joins with the pipeline (T5).
 */
@Injectable()
export class RecruitmentAuditAccess implements OnModuleInit {
  constructor(
    private readonly audit: AuditRecordAccess,
    private readonly access: RecruitmentAccessService,
    private readonly jobs: JobsRepository,
    private readonly applications: ApplicationRecordsRepository,
  ) {}

  onModuleInit(): void {
    this.audit.register(AuditEntityType.RECRUITMENT_JOB, () =>
      this.visible('recruitment.jobs.view', (scope) => this.jobs.idsInScope(scope)),
    );
    this.audit.register(AuditEntityType.RECRUITMENT_APPLICATION, () =>
      this.visible('recruitment.applications.view', (scope) => this.applications.idsInScope(scope)),
    );
  }

  private async visible(key: PermissionKey, ids: (scope: JobScope) => Promise<string[]>): Promise<VisibleRecords> {
    const scope = await this.access.scope(key);
    if (scope.kind === 'all') return 'all';
    if (scope.kind === 'none') return [];
    return ids(scope);
  }
}
