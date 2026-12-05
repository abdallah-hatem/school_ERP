import { z } from 'zod';
import { WORK_SYSTEMS } from '../enums';
import {
  APPLICATION_LANGUAGES,
  APPLICATION_STAGES,
  DELETE_NOW_REASONS,
  MOVE_TARGET_STAGES,
  JOB_QUESTION_TYPES,
  JOB_STATUSES,
  RECRUITMENT_LIMITS as L,
  REJECTION_REASONS,
  ApplicationDeletionReason,
  INTERVIEW_ROUND_RESULTS,
  RejectionReason,
} from './constants';
import { normalizeApplicantPhone } from './contact';

/*
 * The request bodies and list queries of recruitment's endpoints (plan T2–T7) and the application a
 * submission carries (T4, and the website's contract in T9), as zod schemas both apps validate with.
 * A failure answers 400 VALIDATION_FAILED with the failing fields (`params.fields`, their paths).
 * Rules that need the database (a hidden stage, a job's own questions, the notice version in force,
 * the deadline against the school's today) are the services', not these.
 */

const uuid = z.uuid();
/** `YYYY-MM-DD`, a real calendar day. */
const isoDate = z.iso.date();
/** A trimmed text of at most `max` characters; empty → null. */
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );

// ── Jobs (T2) ───────────────────────────────────────────────────────────────

/** One question on a job. `id` names an existing question (an edit), absent for a new one. */
export const jobQuestionInputSchema = z.object({
  id: uuid.optional(),
  labelEn: z.string().trim().min(1).max(L.questionLabelMax),
  labelAr: z.string().trim().min(1).max(L.questionLabelMax),
  type: z.enum(JOB_QUESTION_TYPES),
  required: z.boolean().default(false),
});
export type JobQuestionInput = z.input<typeof jobQuestionInputSchema>;

/**
 * A question in an edit (`PATCH`): `required` must be sent — never defaulted — so an edit that only
 * corrects a label can't turn into a structural change (required → optional) by leaving it out.
 */
export const jobQuestionEditSchema = jobQuestionInputSchema.extend({ required: z.boolean() });

/** A job's fields, each as it is checked (no defaults: create adds them, an edit never does). */
const jobFields = {
  titleEn: z.string().trim().max(L.titleMax),
  titleAr: z.string().trim().max(L.titleMax),
  departmentId: uuid.nullable(),
  stageId: uuid.nullable(),
  /**
   * "Also teaches in" (owner, 2026-12-05): the job's stages besides the main one — never the main
   * stage, each once, a newly picked one shown (the service checks; 400 `INVALID_OTHER_STAGES`).
   */
  otherStageIds: z.array(uuid).max(L.otherStagesMax),
  jobTitleId: uuid.nullable(),
  employmentType: z.enum(WORK_SYSTEMS).nullable(),
  openings: z.number().int().min(L.openingsMin).max(L.openingsMax),
  deadline: isoDate.nullable(),
  descriptionEn: optionalText(L.textMax),
  descriptionAr: optionalText(L.textMax),
  requirementsEn: optionalText(L.textMax),
  requirementsAr: optionalText(L.textMax),
  questions: z.array(jobQuestionInputSchema).max(L.questionsMax),
};

/**
 * Create a job (`POST /recruitment/jobs`). A draft may be saved incomplete — a title, the department
 * or the employment type may be missing — and `jobPublishSchema` checks the rest when it is
 * published. What isn't sent takes its default. Questions: 0–10, in their order.
 */
export const jobInputSchema = z.object({
  ...jobFields,
  titleEn: jobFields.titleEn.default(''),
  titleAr: jobFields.titleAr.default(''),
  departmentId: jobFields.departmentId.default(null),
  stageId: jobFields.stageId.default(null),
  otherStageIds: jobFields.otherStageIds.default([]),
  jobTitleId: jobFields.jobTitleId.default(null),
  employmentType: jobFields.employmentType.default(null),
  openings: jobFields.openings.default(1),
  deadline: jobFields.deadline.default(null),
  questions: jobFields.questions.default([]),
});
export type JobInput = z.input<typeof jobInputSchema>;
export type JobInputParsed = z.output<typeof jobInputSchema>;

/**
 * Edit a job (`PATCH /recruitment/jobs/:id`): only what is sent changes — no defaults, so an edit of
 * the title never clears the department or the questions. `questions`, when sent, is the whole list.
 */
export const jobEditSchema = z
  .object({ ...jobFields, questions: z.array(jobQuestionEditSchema).max(L.questionsMax) })
  .partial();
export type JobEditInput = z.input<typeof jobEditSchema>;
export type JobEditParsed = z.output<typeof jobEditSchema>;

/**
 * What publishing (and an edit of a published job) needs (F1): both titles, the department, the
 * employment type and a description in at least one language. The past-deadline check is the
 * service's (400 JOB_DEADLINE_PASSED on the school's today).
 */
export const jobPublishSchema = z
  .object({
    titleEn: z.string().trim().min(1).max(L.titleMax),
    titleAr: z.string().trim().min(1).max(L.titleMax),
    departmentId: uuid,
    employmentType: z.enum(WORK_SYSTEMS),
    openings: z.number().int().min(L.openingsMin).max(L.openingsMax),
    descriptionEn: z.string().trim().max(L.textMax).nullish(),
    descriptionAr: z.string().trim().max(L.textMax).nullish(),
  })
  .superRefine((job, ctx) => {
    if (!job.descriptionEn && !job.descriptionAr) {
      for (const path of ['descriptionEn', 'descriptionAr']) {
        ctx.addIssue({ code: 'custom', path: [path], message: 'A description in at least one language' });
      }
    }
  });

/** What a draft can be missing before it goes on the website (F1); `description` = in either language. */
export const JOB_PUBLISH_FIELDS = ['titleEn', 'titleAr', 'departmentId', 'employmentType', 'description'] as const;
export type JobPublishField = (typeof JOB_PUBLISH_FIELDS)[number];

/**
 * The fields `jobPublishSchema` would refuse, by name, in `JOB_PUBLISH_FIELDS` order — for the jobs
 * list (Publish disabled with what is missing) and the job form (each gap under its field). The
 * openings are always valid on a saved job (the database's own check); the deadline is apart.
 */
export function jobPublishMissing(job: {
  titleEn: string;
  titleAr: string;
  departmentId: string | null;
  employmentType: string | null;
  hasDescription: boolean;
}): JobPublishField[] {
  const missing: JobPublishField[] = [];
  if (!job.titleEn.trim()) missing.push('titleEn');
  if (!job.titleAr.trim()) missing.push('titleAr');
  if (!job.departmentId) missing.push('departmentId');
  if (!job.employmentType) missing.push('employmentType');
  if (!job.hasDescription) missing.push('description');
  return missing;
}

/** `POST /recruitment/jobs/:id/reopen`: the deadline it reopens with (empty, or today or later). */
export const jobReopenSchema = z.object({ deadline: isoDate.nullable() });
export type JobReopenInput = z.input<typeof jobReopenSchema>;
export type JobReopenParsed = z.output<typeof jobReopenSchema>;

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(200).optional(),
};

/**
 * The jobs list's orders (T2): newest created first (the default), the nearest deadline first (no
 * deadline last), the newest published first (drafts last), or by title (the screen's language).
 */
export const JOB_LIST_SORTS = ['newest', 'deadline', 'published', 'title_en', 'title_ar'] as const;
export type JobListSort = (typeof JOB_LIST_SORTS)[number];

/** `GET /recruitment/jobs?status&stageId&departmentId&search&sort&page&limit` — `stageId` matches the main or an other stage. */
export const jobListQuerySchema = z.object({
  ...pageQuery,
  status: z.enum(JOB_STATUSES).optional(),
  stageId: uuid.optional(),
  departmentId: uuid.optional(),
  sort: z.enum(JOB_LIST_SORTS).default('newest'),
});
export type JobListQueryParsed = z.output<typeof jobListQuerySchema>;
export type JobListQuery = z.input<typeof jobListQuerySchema>;

// ── Applications (T5–T7) ────────────────────────────────────────────────────

/** `GET /recruitment/jobs/:id/applications?stage&search&page&limit`. */
export const applicationListQuerySchema = z.object({
  ...pageQuery,
  stage: z.enum(APPLICATION_STAGES).optional(),
});
export type ApplicationListQuery = z.input<typeof applicationListQuerySchema>;
export type ApplicationListQueryParsed = z.output<typeof applicationListQuerySchema>;

/** `GET /recruitment/applications?jobId&stage&search&page&limit`: every job the reader may see, or one. */
export const allApplicationsQuerySchema = applicationListQuerySchema.extend({ jobId: uuid.optional() });
export type AllApplicationsQuery = z.input<typeof allApplicationsQuerySchema>;
export type AllApplicationsQueryParsed = z.output<typeof allApplicationsQuerySchema>;

/**
 * `POST /recruitment/applications/:id/move`: `fromStage` is the stage the screen showed (a second
 * click and a colleague's move are told apart by it). Only the pipeline's own stages are targets —
 * rejecting and withdrawing have their own endpoints, with the reason. A move to Interview is a plain
 * move: its rounds are added afterwards (owner, 2026-12-05).
 */
export const applicationMoveSchema = z
  .object({
    fromStage: z.enum(APPLICATION_STAGES),
    toStage: z.enum(MOVE_TARGET_STAGES),
  })
  // A screen from before rounds that still sends a date or place gets 400, not a silent drop.
  .strict();
export type ApplicationMoveInput = z.input<typeof applicationMoveSchema>;
export type ApplicationMoveParsed = z.output<typeof applicationMoveSchema>;

/** A rejection's reason and note: the note is required with `OTHER` (G-7). */
const rejectionFields = {
  reason: z.enum(REJECTION_REASONS),
  note: optionalText(L.rejectionNoteMax),
};
function noteRequiredWithOther(value: { reason: string; note?: string | null }, ctx: z.RefinementCtx): void {
  if (value.reason === RejectionReason.OTHER && !value.note) {
    ctx.addIssue({ code: 'custom', path: ['note'], message: 'A note is required with "other"' });
  }
}

/** `POST /recruitment/applications/:id/reject`. */
export const applicationRejectSchema = z
  .object({ fromStage: z.enum(APPLICATION_STAGES), ...rejectionFields })
  .superRefine(noteRequiredWithOther);
export type ApplicationRejectInput = z.input<typeof applicationRejectSchema>;
export type ApplicationRejectParsed = z.output<typeof applicationRejectSchema>;

/** `POST /recruitment/applications/:id/withdraw`. */
export const applicationWithdrawSchema = z.object({ fromStage: z.enum(APPLICATION_STAGES) });
export type ApplicationWithdrawInput = z.input<typeof applicationWithdrawSchema>;

/** `POST /recruitment/applications/:id/reopen`: the stage the screen showed (Rejected or Withdrawn). */
export const applicationReopenSchema = applicationWithdrawSchema;
export type ApplicationReopenInput = z.input<typeof applicationReopenSchema>;

/**
 * `POST /recruitment/jobs/:id/applications/reject` (bulk, G-5). Each row carries the stage the list
 * showed, so the server refuses the whole action (409 APPLICATIONS_NOT_REJECTABLE) when one moved
 * since; a row already Rejected is a no-op. The same id twice counts once (the first is kept). More
 * than `bulkRejectMax` unique rows is the service's 400 SELECTION_TOO_LARGE with the count ("narrow
 * the selection"), so the list is only kept sane here.
 */
export const bulkRejectSchema = z
  .object({
    items: z
      .array(z.object({ id: uuid, fromStage: z.enum(APPLICATION_STAGES) }))
      .min(1)
      .max(10_000)
      .transform((items) => {
        const seen = new Set<string>();
        return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
      }),
    ...rejectionFields,
  })
  .superRefine(noteRequiredWithOther);
export type BulkRejectInput = z.input<typeof bulkRejectSchema>;
export type BulkRejectParsed = z.output<typeof bulkRejectSchema>;

/**
 * `GET /recruitment/jobs/:id/applications/selectable?stage&search` ("Select all N matching", G-5):
 * the applications in progress the list's stage and search match, each with its stage, at most
 * `bulkRejectMax + 1` of them (one more than a bulk reject takes, so the screen can say "over 200"),
 * and how many match in all.
 */
export const selectableApplicationsQuerySchema = z.object({
  stage: z.enum(APPLICATION_STAGES).optional(),
  search: pageQuery.search,
});
export type SelectableApplicationsQuery = z.input<typeof selectableApplicationsQuerySchema>;
export type SelectableApplicationsQueryParsed = z.output<typeof selectableApplicationsQuerySchema>;

/**
 * `POST /recruitment/jobs/:id/applications/reject-remaining` (the archive refusal's "Reject the
 * remaining N"): every application of the job still in progress, with one reason, in one transaction.
 * `expectedCount` is the N the screen showed: another count now is 409
 * `APPLICATIONS_COUNT_CHANGED` with the fresh one, nothing rejected.
 */
export const rejectRemainingSchema = z
  .object({
    expectedCount: z.number().int().min(1),
    ...rejectionFields,
  })
  .superRefine(noteRequiredWithOther);
export type RejectRemainingInput = z.input<typeof rejectRemainingSchema>;
export type RejectRemainingParsed = z.output<typeof rejectRemainingSchema>;

/**
 * `POST /recruitment/applications/:id/employee-link` (G-24): link a Hired application to an
 * employee who is already in HR (a former employee, or one HR added by hand).
 */
export const applicationEmployeeLinkSchema = z.object({ employeeId: z.string().uuid() }).strict();
export type ApplicationEmployeeLinkInput = z.input<typeof applicationEmployeeLinkSchema>;

/** `POST /recruitment/applications/:id/notes` (append-only). */
export const applicationNoteSchema = z.object({ text: z.string().trim().min(1).max(L.noteMax) });
export type ApplicationNoteInput = z.input<typeof applicationNoteSchema>;

/** `PUT /recruitment/applications/:id/rating`: one's own stars, or null to clear them. */
export const applicationRatingSchema = z.object({
  stars: z.number().int().min(L.starsMin).max(L.starsMax).nullable(),
});
export type ApplicationRatingInput = z.input<typeof applicationRatingSchema>;

/** `POST /recruitment/applications/:id/delete-now` (G-23): the note is required with `OTHER`. */
export const applicationDeleteNowSchema = z
  .object({ reason: z.enum(DELETE_NOW_REASONS), note: optionalText(L.deletionNoteMax) })
  .superRefine((value, ctx) => {
    if (value.reason === ApplicationDeletionReason.OTHER && !value.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'A note is required with "other"' });
    }
  });
export type ApplicationDeleteNowInput = z.input<typeof applicationDeleteNowSchema>;
export type ApplicationDeleteNowParsed = z.output<typeof applicationDeleteNowSchema>;

// ── Settings → Recruitment (T7) ─────────────────────────────────────────────

/** `PUT /recruitment/settings`: any of the fields; the ones sent are checked. */
export const recruitmentSettingsSchema = z
  .object({
    privacyNoticeEn: z.string().trim().min(1).max(L.privacyNoticeMax),
    privacyNoticeAr: z.string().trim().min(1).max(L.privacyNoticeMax),
    careersIntroEn: z.string().trim().max(L.careersIntroMax),
    careersIntroAr: z.string().trim().max(L.careersIntroMax),
    retentionMonths: z.number().int().min(L.retentionMonthsMin).max(L.retentionMonthsMax),
    captchaEnabled: z.boolean(),
    perIpPerHour: z.number().int().min(L.perIpPerHourMin).max(L.perIpPerHourMax),
    perIpEmailPerHour: z.number().int().min(L.perIpEmailPerHourMin).max(L.perIpEmailPerHourMax),
  })
  .partial();
export type RecruitmentSettingsInput = z.input<typeof recruitmentSettingsSchema>;
export type RecruitmentSettingsParsed = z.output<typeof recruitmentSettingsSchema>;

// ── A submission (T4; the website's contract, T9) ───────────────────────────

/** One answer: text for a short or long answer, true / false for yes / no (checked against the job). */
export const applicationAnswerSchema = z.object({
  questionId: uuid,
  value: z.union([z.string().trim().max(L.longAnswerMax), z.boolean()]),
});

/**
 * The application's JSON part (spec → `POST /jobs/:publicId/applications`). The job's own rules —
 * its questions, required answers, types and lengths — and the notice version in force are checked
 * by the intake service; `consent` must be exactly `true` (edge case 22).
 */
export const applicationSubmitSchema = z
  .object({
    fullName: z.string().trim().min(L.fullNameMin).max(L.fullNameMax),
    phone: z
      .string()
      .trim()
      .min(1)
      .max(L.phoneMax)
      .refine((v) => normalizeApplicantPhone(v) !== null, 'Not a phone number'),
    email: z.string().trim().max(L.emailMax).pipe(z.email()),
    nationalId: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z
        .string()
        .trim()
        .regex(/^\d{14}$/)
        .nullable()
        .optional(),
    ),
    note: optionalText(L.applicantNoteMax),
    answers: z.array(applicationAnswerSchema).max(L.questionsMax).default([]),
    consent: z.literal(true),
    privacyNoticeVersion: z.number().int().min(1),
    language: z.enum(APPLICATION_LANGUAGES),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.answers.forEach((answer, index) => {
      if (seen.has(answer.questionId)) {
        ctx.addIssue({ code: 'custom', path: ['answers', index, 'questionId'], message: 'Answered twice' });
      }
      seen.add(answer.questionId);
    });
  });
export type ApplicationSubmit = z.input<typeof applicationSubmitSchema>;
export type ApplicationSubmitParsed = z.output<typeof applicationSubmitSchema>;

/** The failing fields of a zod error, as `params.fields` names them (`answers.0.value`). */
export function failingFields(error: { issues: readonly { path: readonly PropertyKey[] }[] }): string[] {
  return [...new Set(error.issues.map((issue) => issue.path.map(String).join('.')))];
}

// ── Interview rounds (owner, 2026-12-05) ────────────────────────────────────

/** Up to `roundInterviewersMax` staff members (employee ids); the same id twice counts once. */
const interviewerIds = z
  .array(uuid)
  .max(L.roundInterviewersMax)
  .default([])
  .transform((ids) => [...new Set(ids)]);

/** A round's fields: its type, when (an instant; the screen picks it on the school's clock), place, interviewers, note. */
const roundFields = {
  typeId: uuid,
  scheduledAt: z.iso.datetime({ offset: true }),
  place: optionalText(L.interviewPlaceMax),
  interviewerIds,
  note: optionalText(L.roundNoteMax),
};

/** `POST /recruitment/applications/:id/rounds` — a new round, Scheduled. */
export const interviewRoundCreateSchema = z.object(roundFields);
export type InterviewRoundCreateInput = z.input<typeof interviewRoundCreateSchema>;
export type InterviewRoundCreateParsed = z.output<typeof interviewRoundCreateSchema>;

/** The round's version the screen showed: a colleague's change since is 409 INTERVIEW_ROUND_CHANGED. */
const version = z.number().int().min(1);

/** `PATCH /recruitment/applications/:id/rounds/:roundId` — the whole round as the form holds it. */
export const interviewRoundUpdateSchema = z.object({ ...roundFields, version });
export type InterviewRoundUpdateInput = z.input<typeof interviewRoundUpdateSchema>;
export type InterviewRoundUpdateParsed = z.output<typeof interviewRoundUpdateSchema>;

/** `PUT /recruitment/applications/:id/rounds/:roundId/result` — Scheduled again undoes a result. */
export const interviewRoundResultSchema = z.object({ result: z.enum(INTERVIEW_ROUND_RESULTS), version });
export type InterviewRoundResultInput = z.input<typeof interviewRoundResultSchema>;
export type InterviewRoundResultParsed = z.output<typeof interviewRoundResultSchema>;

/** `POST /recruitment/applications/:id/rounds/:roundId/cancel` — kept, marked cancelled. */
export const interviewRoundCancelSchema = z.object({ version });
export type InterviewRoundCancelInput = z.input<typeof interviewRoundCancelSchema>;

/** `POST /recruitment/interview-types/:id/move` — one place up or down in the list's order. */
export const interviewTypeMoveSchema = z.object({ direction: z.enum(['up', 'down']) });
export type InterviewTypeMoveInput = z.input<typeof interviewTypeMoveSchema>;
