import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditEntityType, type PermissionKey } from '@school-erp/shared';
import { AuditRecordAccess, type VisibleRecords } from '../../../core/audit';
import { ApplicationsRepository } from '../applications/repositories/applications.repository';
import type { JobScope } from '../jobs/jobs.pure';
import { JobsRepository } from '../jobs/repositories/jobs.repository';
import { RecruitmentAccessService } from './recruitment-access.service';

/**
 * Tells the audit log which recruitment records the viewer may read (§2, §9): a job's entries need
 * `recruitment.jobs.view` covering its stage, so a stage head's Activity and a job's History hold
 * only their stages' jobs (G-21), and a job outside their reach answers 404. An application's
 * entries (received, moves, notes, CV opened …) need `recruitment.applications.view` covering its
 * job's stage — and never the viewer's own application (G-6, matched with explicit NULL handling, so
 * a deleted application stays visible). Activity's search finds an application by its reference,
 * and by the applicant's name, email or phone while it isn't deleted (the generated search columns
 * hold only the reference after the deletion).
 */
@Injectable()
export class RecruitmentAuditAccess implements OnModuleInit {
  constructor(
    private readonly audit: AuditRecordAccess,
    private readonly access: RecruitmentAccessService,
    private readonly jobs: JobsRepository,
    private readonly applications: ApplicationsRepository,
  ) {}

  onModuleInit(): void {
    this.audit.register(AuditEntityType.RECRUITMENT_JOB, () =>
      this.visible('recruitment.jobs.view', (scope) => this.jobs.idsInScope(scope)),
    );
    this.audit.register(AuditEntityType.RECRUITMENT_APPLICATION, () => this.visibleApplications());
    this.audit.registerSearch(AuditEntityType.RECRUITMENT_APPLICATION, (q) => this.applications.idsMatching(q));
  }

  private async visibleApplications(): Promise<VisibleRecords> {
    const scope = await this.access.scope('recruitment.applications.view');
    if (scope.kind === 'none') return [];
    const own = await this.access.ownContact();
    // Whole school: every application but the viewer's own — a short "except" list, never every id.
    if (scope.kind === 'all') return own ? { except: await this.applications.ownIds(own) } : 'all';
    return this.applications.idsVisible(scope, own);
  }

  private async visible(key: PermissionKey, ids: (scope: JobScope) => Promise<string[]>): Promise<VisibleRecords> {
    const scope = await this.access.scope(key);
    if (scope.kind === 'all') return 'all';
    if (scope.kind === 'none') return [];
    return ids(scope);
  }
}
