import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditEntityType, type NotificationSubject } from '@school-erp/shared';
import { NotificationsService } from '../../../core/notifications';
import type { UserScope } from '../../../core/permissions';
import { jobInScope, toJobScope } from '../jobs/jobs.pure';
import { JobsRepository } from '../jobs/repositories/jobs.repository';

/**
 * Tells core's notifications whether a scoped recipient covers a recruitment subject (§11, N5) —
 * the same rule when sending and when the bell re-checks on read. Subject `recruitment_job`: the
 * job's stage, as everywhere in recruitment (§2) — a stage scope covers the jobs of the user's
 * stages ("also teaches in" included, G-21) and never a job with no stage; a team or self scope
 * reaches no job. Core never asks for `all`, which covers every job.
 */
@Injectable()
export class RecruitmentNotificationScopes implements OnModuleInit {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly jobs: JobsRepository,
  ) {}

  onModuleInit(): void {
    this.notifications.registerScopeResolver(AuditEntityType.RECRUITMENT_JOB, (scope, subjects) =>
      this.coverJobs(scope, subjects),
    );
  }

  /** Each subject's job by its stage now; an unknown (deleted draft) job is covered by nobody. */
  async coverJobs(scope: UserScope, subjects: readonly NotificationSubject[]): Promise<boolean[]> {
    const jobScope = toJobScope(scope);
    if (jobScope.kind === 'none') return subjects.map(() => false);
    const stages = await this.jobs.stagesOf(subjects.map((s) => s.entityId));
    return subjects.map((s) => {
      const stage = stages.get(s.entityId);
      return stage !== undefined && jobInScope(jobScope, stage);
    });
  }
}
