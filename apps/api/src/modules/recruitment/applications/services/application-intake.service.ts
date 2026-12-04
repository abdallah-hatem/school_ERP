import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AuditEntityType,
  ErrorCode,
  isJobPublicId,
  notificationDedupeKey,
  normalizeApplicantEmail,
  normalizeApplicantPhone,
  type ApplicationReceived,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { toIsoDate } from '../../../../common/utils/dates.util';
import { AuditService, type AuditRecordInput } from '../../../../core/audit';
import { NotificationsService } from '../../../../core/notifications';
import { detectDocumentType, FileStorageService, SettingsService } from '../../../../core/settings';
import { AfterCommit } from '../../../../database/transactions';
import { acceptingOn, jobAuditLabel } from '../../jobs/jobs.pure';
import type { JobRow } from '../../jobs/repositories/jobs.repository';
import { JobsRepository } from '../../jobs/repositories/jobs.repository';
import { JobsService } from '../../jobs/services/jobs.service';
import {
  checkSubmission,
  CV_MIME,
  cvVerdict,
  jobGoneFromWebsite,
  newApplicationGroupKey,
  sameApplicant,
} from '../intake.pure';
import { ApplicationIntakeRepository } from '../repositories/application-intake.repository';

/** Folder under UPLOADS_DIR (and `/files/…`) holding the CVs — a sensitive folder (`RecruitmentFileAccess`). */
export const RECRUITMENT_CV_FOLDER = 'recruitment-cvs';

/** The one answer every accepted submission gets, new or "applied again" (G-9). */
const RECEIVED: ApplicationReceived = Object.freeze({ received: true });

/** A submission as the website's internal API (plan T9) hands it over. */
export interface IntakeSubmission {
  /** The job's public id: its address on the website. */
  publicId: string;
  /** The application's JSON part as received, unchecked: checked here with the shared zod rules. */
  application: unknown;
  /** The CV's bytes as received (the caller caps the stream); absent when no file came. */
  cv: Buffer | null | undefined;
  /**
   * The website's id for this form submission (`Idempotency-Key`, G-26), or null. A submission whose
   * id was already seen — it stored an application, or counted one "applied again" — is a repeat (a
   * retry after a lost answer, a double click): the same 201 and nothing changes. Checked first, and
   * again under the job's lock so two copies at once change things once.
   */
  submissionId?: string | null;
  /**
   * Who the audit entry names. Leave out on the website's service-key request: the entry's actor is
   * then the website (`AuditService`). Null: no actor.
   */
  actor?: AuditRecordInput['actor'];
}

const refused = (status: HttpStatus, code: ErrorCode) => new CodedException(status, code);

/**
 * Application intake (§12, spec → Application, Duplicates, Abuse; plan T4): the one way an application
 * comes in. There is no endpoint here — the website's internal API (T9) calls `submit`.
 *
 * Checked in G-9's order, the first failure answering (the website did the abuse checks before):
 * 1. **the job**: unknown, draft, archived or closed more than 30 days ago → 404 `JOB_NOT_FOUND`;
 *    not accepting now (closed, or past its deadline on the school clock) → 409 `JOB_CLOSED`;
 * 2. **the fields** (shared zod + the job's own questions, every failing field at once) → 400
 *    `VALIDATION_FAILED` with `params.fields`; **the notice version** → 400 `PRIVACY_NOTICE_CHANGED`;
 *    **the CV** by its content → 413 `FILE_TOO_LARGE` / 400 `INVALID_FILE_TYPE`;
 * 3. the CV is stored (private folder, random name) and removed again if the transaction rolls back;
 * 4. under the job's row lock, **accepting is checked again** (a job closed meanwhile → 409
 *    `JOB_CLOSED`), then **duplicates**: the same email or phone on a live application to this job
 *    gives "applied again" on that one (the new CV is deleted after the commit) — else a new
 *    application `APP-nnnn` from the gapless counter, its audit entry (reference only) and the
 *    "new application" notification, all in one transaction.
 * A new application and a duplicate answer exactly the same (`{ received: true }`): a caller can't
 * tell whether an email has applied.
 */
@Injectable()
export class ApplicationIntakeService {
  constructor(
    private readonly jobs: JobsService,
    private readonly jobRows: JobsRepository,
    private readonly repository: ApplicationIntakeRepository,
    private readonly settings: SettingsService,
    private readonly files: FileStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** Takes one application (see the class). Resolves to the same answer for a new one and a duplicate. */
  async submit(input: IntakeSubmission): Promise<ApplicationReceived> {
    return this.afterCommit.inTransaction(async () => {
      // 0. A repeat of a stored submission (G-26): answered as it was, before anything else — even
      // if the job closed since.
      if (input.submissionId && (await this.repeatOf(input.submissionId, input.actor))) return RECEIVED;

      // 1. The job.
      const job = await this.findJob(input.publicId);
      if (!this.jobs.acceptingNow(job)) throw refused(HttpStatus.CONFLICT, ErrorCode.JOB_CLOSED);

      // 2. The fields, the notice version, the CV.
      const check = checkSubmission(input.application, job.questions);
      const cvMissing = !input.cv || input.cv.length === 0;
      if (!check.ok || cvMissing) {
        const fields = [...(check.ok ? [] : check.fields), ...(cvMissing ? ['cv'] : [])];
        throw CodedException.withParams(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, { fields: fields.join(',') });
      }
      const current = (await this.settings.getValues(['recruitment.privacyNotice.version']))[
        'recruitment.privacyNotice.version'
      ];
      if (check.value.privacyNoticeVersion !== current) {
        throw refused(HttpStatus.BAD_REQUEST, ErrorCode.PRIVACY_NOTICE_CHANGED);
      }
      const cv = input.cv!;
      const verdict = cvVerdict(cv.length, detectDocumentType(cv));
      if (!verdict.ok) {
        throw refused(verdict.code === ErrorCode.FILE_TOO_LARGE ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST, verdict.code);
      }

      // 3. The CV, stored privately under a random name; gone again if anything below fails (E20).
      // The removal is queued before the write, so a write that fails half-way is covered too.
      const cvName = `${randomUUID()}.${verdict.type}`;
      const cvUrl = FileStorageService.urlFor(RECRUITMENT_CV_FOLDER, cvName);
      this.afterCommit.onRollback(() => this.files.remove(cvUrl));
      await this.files.save(RECRUITMENT_CV_FOLDER, cvName, cv);

      // 4. Under the job's lock: still accepting (E15, scenario 13), then duplicates (E16, E18).
      await this.jobRows.lock(job.id);
      const locked = await this.jobs.findInScope(job.id);
      const now = this.jobs.now();
      if (!acceptingOn({ status: locked.status, deadline: locked.deadline ? toIsoDate(locked.deadline) : null }, now)) {
        throw refused(HttpStatus.CONFLICT, ErrorCode.JOB_CLOSED);
      }
      // The same submission stored meanwhile (two copies at once: the lock ordered them).
      if (input.submissionId && (await this.repeatOf(input.submissionId, input.actor))) {
        await this.afterCommit.run(() => this.files.remove(cvUrl));
        return RECEIVED;
      }
      const duplicate = await this.repository.findDuplicate(locked.id, check.emailNorm, check.phoneNorm);
      if (duplicate) {
        const after = await this.repository.markAppliedAgain(duplicate.id, now);
        if (input.submissionId) await this.repository.rememberSubmission(input.submissionId, duplicate.id);
        await this.audit.record({
          action: 'recruitment.application.applied_again',
          entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: duplicate.id, label: duplicate.reference },
          before: { appliedAgainCount: duplicate.appliedAgainCount },
          after: { appliedAgainCount: after },
          ...(input.actor !== undefined ? { actor: input.actor } : {}),
        });
        // The first application keeps its own CV: this one isn't needed once the count is saved.
        await this.afterCommit.run(() => this.files.remove(cvUrl));
        return RECEIVED;
      }

      const { value } = check;
      const reference = await this.repository.nextReference();
      const { id } = await this.repository.create(
        reference,
        {
          jobId: locked.id,
          fullName: value.fullName,
          phone: value.phone,
          phoneNorm: check.phoneNorm,
          email: value.email,
          emailNorm: check.emailNorm,
          nationalId: value.nationalId ?? null,
          note: value.note ?? null,
          cvUrl,
          cvMimeType: CV_MIME[verdict.type],
          cvSizeBytes: cv.length,
          language: value.language,
          consentAt: now,
          privacyNoticeVersion: value.privacyNoticeVersion,
          appliedAt: now,
        },
        check.answers,
      );
      if (input.submissionId) await this.repository.rememberSubmission(input.submissionId, id);
      const jobLabel = jobAuditLabel(locked);
      // The reference only: never the applicant's name or contact (spec → Audit).
      await this.audit.record({
        action: 'recruitment.application.submit',
        entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id, label: reference },
        before: undefined,
        // The job by its two names, so the History reads it in the screen's language (T22 dry run).
        after: { job: { nameEn: jobLabel.en, nameAr: jobLabel.ar }, privacyNoticeVersion: value.privacyNoticeVersion },
        ...(input.actor !== undefined ? { actor: input.actor } : {}),
      });
      await this.notifyNew(locked, id, { emailNorm: check.emailNorm, phoneNorm: check.phoneNorm }, now);
      return RECEIVED;
    });
  }

  /**
   * Whether `submissionId` was already seen (G-26). If so the request counts as a `submit` of the
   * application it reached, for `@Audited`, without writing an entry (equal snapshots write
   * nothing): nothing changed.
   */
  private async repeatOf(submissionId: string, actor: IntakeSubmission['actor']): Promise<boolean> {
    const stored = await this.repository.findBySubmissionId(submissionId);
    if (!stored) return false;
    await this.audit.record({
      action: 'recruitment.application.submit',
      entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: stored.id, label: stored.reference },
      before: { submissionId },
      after: { submissionId },
      ...(actor !== undefined ? { actor } : {}),
    });
    return true;
  }

  /** The job a public id names, or 404 `JOB_NOT_FOUND` — the same for every reason (ids can't be probed). */
  private async findJob(publicId: string): Promise<JobRow> {
    const notFound = refused(HttpStatus.NOT_FOUND, ErrorCode.JOB_NOT_FOUND);
    if (!isJobPublicId(publicId)) throw notFound;
    const id = await this.repository.jobIdByPublicId(publicId);
    if (!id) throw notFound;
    const job = await this.jobs.findInScope(id);
    const clock = { status: job.status, deadline: job.deadline ? toIsoDate(job.deadline) : null, closedAt: job.closedAt };
    if (jobGoneFromWebsite(clock, this.jobs.now())) throw notFound;
    return job;
  }

  /**
   * "New application for <job>" (spec → Notifications): to holders of `…applications.manage` covering
   * the job's stage, grouped per job per school day (a read group makes the next one start anew,
   * G-4), never to a user whose linked employee is the applicant (G-6). Params: the job's title and
   * nothing about the applicant.
   */
  private async notifyNew(
    job: JobRow,
    applicationId: string,
    applicant: { emailNorm: string; phoneNorm: string },
    now: Date,
  ): Promise<void> {
    const own = (await this.repository.linkedUserContacts()).filter((c) =>
      sameApplicant(
        {
          emailNorm: c.email ? normalizeApplicantEmail(c.email) || null : null,
          phoneNorm: normalizeApplicantPhone(c.phone),
        },
        applicant,
      ),
    );
    const title = jobAuditLabel(job);
    await this.notifications.notify({
      type: 'recruitment.application.received',
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: job.id },
      params: { job: { en: title.en, ar: title.ar } },
      dedupeKey: notificationDedupeKey('recruitment.application.received', applicationId),
      groupKey: newApplicationGroupKey(job.id, now),
      excludeUserIds: own.map((c) => c.userId),
      now,
    });
  }
}
