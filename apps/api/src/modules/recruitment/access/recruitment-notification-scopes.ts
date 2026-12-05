import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditEntityType, type NotificationSubject } from '@school-erp/shared';
import { NotificationsService } from '../../../core/notifications';
import type { UserScope } from '../../../core/permissions';
import { ApplicationRecordsRepository } from '../applications/repositories/application-records.repository';
import { jobInScope, toJobScope } from '../jobs/jobs.pure';

/**
 * Tells core's notifications whether a scoped recipient covers a recruitment subject (§11, N5, N11)
 * — the same rule when sending and when the bell re-checks on read. Recruitment's notifications are
 * about a job (`recruitment_job`: "new application for …", "closed at its deadline"): a stage scope
 * covers the jobs whose main or other stage is one of its stages (owner, 2026-12-05; never a job with
 * no stage); `own_team` and `self` reach no job.
 * An unknown job is covered by nobody.
 */
@Injectable()
export class RecruitmentNotificationScopes implements OnModuleInit {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly records: ApplicationRecordsRepository,
  ) {}

  onModuleInit(): void {
    this.notifications.registerScopeResolver(AuditEntityType.RECRUITMENT_JOB, (scope, subjects) =>
      this.coverJobs(scope, subjects),
    );
  }

  private async coverJobs(scope: UserScope, subjects: readonly NotificationSubject[]): Promise<boolean[]> {
    const jobScope = toJobScope(scope);
    const stages = await this.records.jobStages(subjects.map((s) => s.entityId));
    return subjects.map((s) => {
      const job = stages.get(s.entityId);
      return job !== undefined && jobInScope(jobScope, job);
    });
  }
}
