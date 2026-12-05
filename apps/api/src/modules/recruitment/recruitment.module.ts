import { Module } from '@nestjs/common';
import { WEBSITE_LIMIT_SETTINGS, WebsiteRateLimitModule } from '../../common/rate-limit';
import { AuditModule } from '../../core/audit';
import { NotificationsModule } from '../../core/notifications';
import { PermissionsModule } from '../../core/permissions';
import { SettingsModule } from '../../core/settings';
import { HrModule } from '../hr';
import { RecruitmentAccessService } from './access/recruitment-access.service';
import { RecruitmentAuditAccess } from './access/recruitment-audit-access';
import { RecruitmentContactRepository } from './access/recruitment-contact.repository';
import { RecruitmentFileAccess } from './access/recruitment-file-access';
import { RecruitmentNotificationScopes } from './access/recruitment-notification-scopes';
import { ApplicationIntakeRepository } from './applications/repositories/application-intake.repository';
import { ApplicationRecordsRepository } from './applications/repositories/application-records.repository';
import { ApplicationsPurgeJob } from './applications/applications-purge.job';
import { ApplicationsController } from './applications/controllers/applications.controller';
import { ApplicationsRepository } from './applications/repositories/applications.repository';
import { RetentionRepository } from './applications/repositories/retention.repository';
import { ApplicationCvService } from './applications/services/application-cv.service';
import { CvFileRemover } from './applications/services/cv-file-remover';
import { ApplicationsService } from './applications/services/applications.service';
import { HireService } from './applications/services/hire.service';
import { PipelineService } from './applications/services/pipeline.service';
import { ApplicationIntakeService } from './applications/services/application-intake.service';
import { InterviewTypesController } from './interviews/controllers/interview-types.controller';
import { RoundsController } from './interviews/controllers/rounds.controller';
import { InterviewTypesRepository } from './interviews/repositories/interview-types.repository';
import { RoundsRepository } from './interviews/repositories/rounds.repository';
import { InterviewTypesService } from './interviews/services/interview-types.service';
import { RoundsService } from './interviews/services/rounds.service';
import { JobsController } from './jobs/controllers/jobs.controller';
import { JobsCloseDueJob } from './jobs/jobs-close-due.job';
import { JobsRepository } from './jobs/repositories/jobs.repository';
import { JobsService } from './jobs/services/jobs.service';
import { RecruitmentSettingsController } from './settings/recruitment-settings.controller';
import { RecruitmentSettingsRepository } from './settings/recruitment-settings.repository';
import { RecruitmentSettingsService } from './settings/recruitment-settings.service';
import { ApplicationUploadGuard } from './website-api/application-upload.guard';
import { WebsiteApiController } from './website-api/controllers/website-api.controller';
import { WebsiteApiRepository } from './website-api/repositories/website-api.repository';
import { WebsiteApiService } from './website-api/services/website-api.service';
import { WebsiteLimitSettingsSource } from './website-api/website-limit-settings';

/**
 * Recruitment (§12, spec docs/specs/2026-12-03-recruitment.md, plan
 * docs/plans/2026-12-03-recruitment-plan.md) — job posts and their applications, and the careers
 * website's internal API. Above `hr` in the module order: it reads HR through HR's front door and
 * calls `EmployeesService` to create a hired applicant's record; nothing below depends on it
 * (`.dependency-cruiser.cjs`). Accounting stays the top.
 *
 * T1 (foundation) is the data model, keys, settings and words; T2 the job posts; T4 intake (no
 * endpoint of its own: the website's internal API calls `ApplicationIntakeService.submit`); T5 the
 * pipeline (`ApplicationsService` reads, `PipelineService` writes); T6 hired → employee
 * (`HireService`: HR's `EmployeesService.create` under `PipelineService.lockForWrite`); T9 the
 * careers website's internal API (`website-api/`: `@ServiceKey` routes on the internal listener); T3
 * the deadline close; T7 the nightly retention purge and Settings → Recruitment.
 */
@Module({
  imports: [PermissionsModule, AuditModule, SettingsModule, NotificationsModule, WebsiteRateLimitModule, HrModule],
  controllers: [
    // job posts (T2)
    JobsController,
    // applications and their pipeline (T5)
    ApplicationsController,
    // interview rounds and their types (owner, 2026-12-05)
    RoundsController,
    InterviewTypesController,
    // the careers website's internal API (T9)
    WebsiteApiController,
    // Settings → Recruitment (T7)
    RecruitmentSettingsController,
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
    // hired → employee (T6): HR's exported EmployeesService, in the request's transaction
    HireService,
    // interview rounds and the school's round types (owner, 2026-12-05)
    InterviewTypesRepository,
    InterviewTypesService,
    RoundsRepository,
    RoundsService,
    // deletes a deleted application's CV file, then its link (Delete now and the purge, T7)
    CvFileRemover,
    // the nightly deadline close, 00:05 (T3)
    JobsCloseDueJob,
    // the nightly retention purge, 03:15, and its orphan-CV sweep (T7)
    RetentionRepository,
    ApplicationsPurgeJob,
    // Settings → Recruitment (T7)
    RecruitmentSettingsRepository,
    RecruitmentSettingsService,
    // the careers website's internal API (T9); the G-22 limits its rate-limit bucket reads
    WebsiteApiRepository,
    WebsiteApiService,
    ApplicationUploadGuard,
    WebsiteLimitSettingsSource,
    { provide: WEBSITE_LIMIT_SETTINGS, useExisting: WebsiteLimitSettingsSource },
  ],
  // For the global RateLimitGuard (AppModule): Settings → Recruitment's submission limits.
  exports: [WEBSITE_LIMIT_SETTINGS],
})
export class RecruitmentModule {}
