/*
 * Recruitment (§12, spec docs/specs/2026-12-03-recruitment.md): the statuses, stages, reasons and
 * limits both apps (and the careers website) read. Values match the Prisma enums one to one.
 */

const values = <T extends Record<string, string>>(o: T) => Object.values(o) as T[keyof T][];

/** Draft → Open → Closed → Archived (spec → Status). */
export const JobStatus = {
  DRAFT: 'DRAFT',
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];
export const JOB_STATUSES = values(JobStatus);

/** By hand (closed at = that moment) or at the deadline (the deadline day's end, G-11). */
export const JobClosedHow = {
  BY_HAND: 'BY_HAND',
  DEADLINE: 'DEADLINE',
} as const;
export type JobClosedHow = (typeof JobClosedHow)[keyof typeof JobClosedHow];
export const JOB_CLOSED_HOWS = values(JobClosedHow);

/** Short answer (≤ 200), long answer (≤ 2,000), yes / no. */
export const JobQuestionType = {
  SHORT_TEXT: 'SHORT_TEXT',
  LONG_TEXT: 'LONG_TEXT',
  YES_NO: 'YES_NO',
} as const;
export type JobQuestionType = (typeof JobQuestionType)[keyof typeof JobQuestionType];
export const JOB_QUESTION_TYPES = values(JobQuestionType);

/** The pipeline (spec → Stages and actions). */
export const ApplicationStage = {
  NEW: 'NEW',
  SHORTLISTED: 'SHORTLISTED',
  INTERVIEW: 'INTERVIEW',
  OFFER: 'OFFER',
  HIRED: 'HIRED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type ApplicationStage = (typeof ApplicationStage)[keyof typeof ApplicationStage];
export const APPLICATION_STAGES = values(ApplicationStage);

/**
 * Still in progress: what blocks archiving the job (JOB_HAS_OPEN_APPLICATIONS) and what the
 * closed-at-deadline notification counts (G-16). Never deleted by the retention job.
 */
export const IN_PROGRESS_STAGES: readonly ApplicationStage[] = [
  ApplicationStage.NEW,
  ApplicationStage.SHORTLISTED,
  ApplicationStage.INTERVIEW,
  ApplicationStage.OFFER,
];

/** The decisions: reaching one sets "decided at"; leaving one clears it (G-8). */
export const DECISION_STAGES: readonly ApplicationStage[] = [
  ApplicationStage.HIRED,
  ApplicationStage.REJECTED,
  ApplicationStage.WITHDRAWN,
];

/** Where a move goes (`move`): the pipeline's own stages. Rejecting and withdrawing have their own actions. */
export const MOVE_TARGET_STAGES = [
  ApplicationStage.NEW,
  ApplicationStage.SHORTLISTED,
  ApplicationStage.INTERVIEW,
  ApplicationStage.OFFER,
  ApplicationStage.HIRED,
] as const;
export type MoveTargetStage = (typeof MOVE_TARGET_STAGES)[number];

/** What the retention job deletes once due (never Hired, never in progress). */
export const PURGEABLE_STAGES: readonly ApplicationStage[] = [ApplicationStage.REJECTED, ApplicationStage.WITHDRAWN];

/** Required when rejecting; never shown to the applicant. `OTHER` needs a note (G-7). */
export const RejectionReason = {
  NOT_A_FIT: 'NOT_A_FIT',
  POSITION_FILLED: 'POSITION_FILLED',
  NO_SHOW_INTERVIEW: 'NO_SHOW_INTERVIEW',
  DECLINED_AFTER_OFFER: 'DECLINED_AFTER_OFFER',
  OTHER: 'OTHER',
} as const;
export type RejectionReason = (typeof RejectionReason)[keyof typeof RejectionReason];
export const REJECTION_REASONS = values(RejectionReason);

/** Why an application was deleted: the retention rule, or Delete now's reason (G-23). */
export const ApplicationDeletionReason = {
  RETENTION_RULE: 'RETENTION_RULE',
  APPLICANT_REQUEST: 'APPLICANT_REQUEST',
  ENTERED_BY_MISTAKE: 'ENTERED_BY_MISTAKE',
  OTHER: 'OTHER',
} as const;
export type ApplicationDeletionReason = (typeof ApplicationDeletionReason)[keyof typeof ApplicationDeletionReason];
export const APPLICATION_DELETION_REASONS = values(ApplicationDeletionReason);

/** The reasons a person picks for Delete now; `OTHER` needs a note (G-23). */
export const DELETE_NOW_REASONS = [
  ApplicationDeletionReason.APPLICANT_REQUEST,
  ApplicationDeletionReason.ENTERED_BY_MISTAKE,
  ApplicationDeletionReason.OTHER,
] as const;
export type DeleteNowReason = (typeof DELETE_NOW_REASONS)[number];

/**
 * An interview round's result (owner, 2026-12-05): still scheduled, or what happened. Values match
 * the Prisma enum `RecruitmentInterviewResult`.
 */
export const InterviewRoundResult = {
  SCHEDULED: 'SCHEDULED',
  PASSED: 'PASSED',
  NOT_PASSED: 'NOT_PASSED',
  NO_SHOW: 'NO_SHOW',
} as const;
export type InterviewRoundResult = (typeof InterviewRoundResult)[keyof typeof InterviewRoundResult];
export const INTERVIEW_ROUND_RESULTS = values(InterviewRoundResult);

/**
 * The round types every school starts with (the migration inserts them with these fixed ids; the
 * school renames, hides and reorders them in Settings → Recruitment). Rules never go by a code.
 */
export const SEEDED_INTERVIEW_TYPES = [
  { id: '5eed0000-0000-4000-8000-0000000001a1', code: 'HR', nameEn: 'HR', nameAr: 'الموارد البشرية' },
  { id: '5eed0000-0000-4000-8000-0000000001a2', code: 'TECHNICAL', nameEn: 'Technical', nameAr: 'فنية' },
  { id: '5eed0000-0000-4000-8000-0000000001a3', code: 'DEMO_LESSON', nameEn: 'Demo lesson', nameAr: 'حصة تجريبية' },
  { id: '5eed0000-0000-4000-8000-0000000001a4', code: 'PRINCIPAL', nameEn: 'Principal', nameAr: 'مدير المدرسة' },
] as const;

/** The careers website's languages; an application records the one it was sent in. */
export const APPLICATION_LANGUAGES = ['en', 'ar'] as const;
export type ApplicationLanguage = (typeof APPLICATION_LANGUAGES)[number];

/** Field and list limits (spec → Entities, Settings, Bulk reject). */
export const RECRUITMENT_LIMITS = {
  titleMax: 150,
  /** Descriptions and requirements, each language. */
  textMax: 5000,
  questionsMax: 10,
  /** A job's other stages ("Also teaches in"), as for an employee (§3). */
  otherStagesMax: 20,
  questionLabelMax: 200,
  shortAnswerMax: 200,
  longAnswerMax: 2000,
  openingsMin: 1,
  openingsMax: 50,
  fullNameMin: 2,
  fullNameMax: 200,
  emailMax: 254,
  /** The employee phone rule (§3): up to 30 characters as typed. */
  phoneMax: 30,
  applicantNoteMax: 1000,
  rejectionNoteMax: 500,
  deletionNoteMax: 500,
  noteMax: 2000,
  interviewPlaceMax: 200,
  /** Interview rounds (owner, 2026-12-05): per application, interviewers per round, the note. */
  roundsMax: 20,
  roundInterviewersMax: 5,
  roundNoteMax: 1000,
  /** A round type's name, each language (the named-list rule, §3). */
  interviewTypeNameMax: 100,
  starsMin: 1,
  starsMax: 5,
  /** More is refused before anything is sent: 400 SELECTION_TOO_LARGE (G-5). */
  bulkRejectMax: 200,
  privacyNoticeMax: 5000,
  careersIntroMax: 1000,
  retentionMonthsMin: 1,
  retentionMonthsMax: 36,
  perIpPerHourMin: 10,
  perIpPerHourMax: 1000,
  perIpEmailPerHourMin: 1,
  perIpEmailPerHourMax: 20,
} as const;

/**
 * The CV (spec → Abuse): one PDF or Word (.docx) file, checked by its content, at most
 * 5 × 1024 × 1024 = 5,242,880 bytes — that size accepted, one byte more refused (G-12).
 */
export const CV_UPLOAD = {
  maxBytes: 5 * 1024 * 1024,
  mimeTypes: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
} as const;

/**
 * Application references: APP-0001, in order, gapless, never reused — like employee codes, from the
 * `counters` row below, bumped with one upsert in the submission's transaction.
 */
export const APPLICATION_REFERENCE_COUNTER = 'recruitment_application_reference';
export const APPLICATION_REFERENCE_PREFIX = 'APP-';
export const APPLICATION_REFERENCE_DIGITS = 4;

/** `APP-0001` from the counter's value; past 9999 it grows (`APP-10000`). */
export function applicationReference(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`not a reference number: ${n}`);
  return `${APPLICATION_REFERENCE_PREFIX}${String(n).padStart(APPLICATION_REFERENCE_DIGITS, '0')}`;
}

/** A job's public id: 8 random lower-case letters and digits (the website's address). */
export const JOB_PUBLIC_ID = { length: 8, alphabet: 'abcdefghijklmnopqrstuvwxyz0123456789' } as const;

export function isJobPublicId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{8}$/.test(value);
}
