import { Module } from '@nestjs/common';
import { AuditModule } from '../../core/audit';
import { NotificationsModule } from '../../core/notifications';
import { PermissionsModule } from '../../core/permissions';
import { SettingsModule } from '../../core/settings';
import { RecruitmentAccessService } from './access/recruitment-access.service';
import { RecruitmentAuditAccess } from './access/recruitment-audit-access';
import { RecruitmentContactRepository } from './access/recruitment-contact.repository';
import { RecruitmentFileAccess } from './access/recruitment-file-access';
import { RecruitmentNotificationScopes } from './access/recruitment-notification-scopes';
import { ApplicationIntakeRepository } from './applications/repositories/application-intake.repository';
import { ApplicationRecordsRepository } from './applications/repositories/application-records.repository';
import { ApplicationsController } from './applications/controllers/applications.controller';
import { ApplicationsRepository } from './applications/repositories/applications.repository';
import { ApplicationCvService } from './applications/services/application-cv.service';
import { ApplicationsService } from './applications/services/applications.service';
import { PipelineService } from './applications/services/pipeline.service';
import { ApplicationIntakeService } from './applications/services/application-intake.service';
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
 * T1 (foundation) is the data model, keys, settings and words; T2 the job posts; T4 intake (no
 * endpoint: the website's internal API, T9, calls `ApplicationIntakeService.submit`). The rest join
 * task by task (T3 the deadline close, T5 the pipeline (`ApplicationsService` reads, `PipelineService` writes — T6 locks through
 * `PipelineService.lockForWrite`), T6 hired → employee, T7 retention and
 * settings, T9 the website's API).
 */
@Module({
  imports: [PermissionsModule, AuditModule, SettingsModule, NotificationsModule],
  controllers: [
    // job posts (T2)
    JobsController,
    // applications and their pipeline (T5)
    ApplicationsController,
  ],
  providers: [
    // who sees which jobs (§2): the job's stage; one's own application (G-6)
    RecruitmentAccessService,
    RecruitmentContactRepository,
    // which recruitment records' audit entries the viewer may read
    RecruitmentAuditAccess,
    // job posts (T2)
    JobsRepository,
    JobsService,
    // intake (T4): the one way an application comes in; its CV's sensitive folder; the job scope of
    // the "new application" notifications
    ApplicationIntakeRepository,
    ApplicationRecordsRepository,
    ApplicationIntakeService,
    ApplicationCvService,
    RecruitmentFileAccess,
    RecruitmentNotificationScopes,
    // the pipeline (T5): lists, one application, moves, bulk reject, notes, ratings, Delete now
    ApplicationsRepository,
    ApplicationsService,
    PipelineService,
    // the nightly deadline close, 00:05 (T3)
    JobsCloseDueJob,
  ],
})
export class RecruitmentModule {}
