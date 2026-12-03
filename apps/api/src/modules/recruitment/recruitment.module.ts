import { Module } from '@nestjs/common';
import { AuditModule } from '../../core/audit';
import { NotificationsModule } from '../../core/notifications';
import { PermissionsModule } from '../../core/permissions';
import { RecruitmentAccessService } from './access/recruitment-access.service';
import { RecruitmentAuditAccess } from './access/recruitment-audit-access';
import { RecruitmentContactRepository } from './access/recruitment-contact.repository';
import { RecruitmentNotificationScopes } from './access/recruitment-notification-scopes';
import { JobsController } from './jobs/controllers/jobs.controller';
import { JobsCloseDueJob } from './jobs/jobs-close-due.job';
import { JobsRepository } from './jobs/repositories/jobs.repository';
import { JobsService } from './jobs/services/jobs.service';

/**
 * Recruitment (§12, spec docs/specs/2026-12-03-recruitment.md, plan
 * docs/plans/2026-12-03-recruitment-plan.md) — job posts and their applications, and the careers
 * website's internal API. Above `hr` in the module order: it reads HR through HR's front door and
 * calls `EmployeesService` to create a hired applicant's record; nothing below depends on it
 * (`.dependency-cruiser.cjs`). Accounting stays the top.
 *
 * T1 (foundation) is the data model, keys, settings and words; T2 the job posts. The rest join task
 * by task (T3 the deadline close, T4 intake, T5 the pipeline, T6 hired → employee, T7 retention and
 * settings, T9 the website's API).
 */
@Module({
  imports: [PermissionsModule, AuditModule, NotificationsModule],
  controllers: [
    // job posts (T2)
    JobsController,
  ],
  providers: [
    // who sees which jobs (§2): the job's stage; one's own application (G-6)
    RecruitmentAccessService,
    RecruitmentContactRepository,
    // which recruitment records' audit entries the viewer may read
    RecruitmentAuditAccess,
    // which jobs a scoped recipient's notifications cover: the job's stage (§11, N5)
    RecruitmentNotificationScopes,
    // job posts (T2)
    JobsRepository,
    JobsService,
    // the nightly deadline close, 00:05 (T3)
    JobsCloseDueJob,
  ],
})
export class RecruitmentModule {}
