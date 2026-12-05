import type { EmployeeStatus, WorkSystem } from '../enums';
import type { IsoDate, IsoDateTime, ListPage, NamedRef, Uuid } from '../types/common';
import type {
  ApplicationDeletionReason,
  ApplicationStage,
  InterviewRoundResult,
  JobClosedHow,
  JobQuestionType,
  JobStatus,
  MoveTargetStage,
  RejectionReason,
} from './constants';
import type { JobPublishField } from './schemas';

/*
 * What the ERP's jobs endpoints answer (plan T2, spec → Job post). The careers website has its own
 * contract (`website-api.ts`, T9) and never sees these.
 */

/** A list item a job points at (department, stage, job title): both names, and whether it is hidden now. */
export interface JobListRef {
  id: Uuid;
  nameEn: string;
  nameAr: string;
  /** False once hidden in its list: the job keeps it (G-20), a new choice can't pick it. */
  isActive: boolean;
}

/** One question on a job, in its order. */
export interface JobQuestion {
  id: Uuid;
  labelEn: string;
  labelAr: string;
  type: JobQuestionType;
  required: boolean;
  sortOrder: number;
}

/** How many of the job's applications are in each stage (one's own application left out, G-6). */
export type ApplicationStageCounts = Record<ApplicationStage, number> & {
  total: number;
  /** New through Offer: what blocks archiving and what "Reject the remaining N" offers. */
  inProgress: number;
};

/** Who changed something and when (a stale action's 409 names them too). */
export interface JobChange {
  /** The person's name; null for the system (the deadline close) or a deleted user. */
  by: string | null;
  at: IsoDateTime;
}

/** A job in the jobs list (`GET /recruitment/jobs`). */
export interface JobListItem {
  id: Uuid;
  publicId: string;
  titleEn: string;
  titleAr: string;
  status: JobStatus;
  department: JobListRef | null;
  stage: JobListRef | null;
  /** "Also teaches in" (owner, 2026-12-05): the job's other stages, in stage order (hidden ones kept). */
  otherStages: JobListRef[];
  employmentType: WorkSystem | null;
  openings: number;
  /** The last day applications are accepted (school clock); null = until closed by hand. */
  deadline: IsoDate | null;
  /** Open and accepting right now on the school's clock (an Open job past its deadline is not). */
  accepting: boolean;
  publishedAt: IsoDateTime | null;
  /**
   * When it stopped accepting: by hand, that moment; at the deadline, the deadline day's end
   * (23:59:59.999 Cairo) — already for an Open job past its deadline before the nightly close (G-11).
   */
  closedAt: IsoDateTime | null;
  closedHow: JobClosedHow | null;
  archivedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  applications: ApplicationStageCounts;
  /** Hired applications have reached the openings: the job page suggests closing it (nothing closes by itself). */
  openingsFilled: boolean;
  /** Hired applications with no employee record yet: archiving is refused while any (G-1). */
  hiredWithoutEmployee: number;
  /**
   * A draft that Publish would accept now: nothing in `publishMissing` and a deadline that is empty
   * or today or later (school clock). False for every other status. The screens never offer a
   * Publish that refuses on click.
   */
  publishable: boolean;
  /** A draft's fields publishing still needs (`JOB_PUBLISH_FIELDS` order); empty for other statuses. */
  publishMissing: JobPublishField[];
}

/** One job with everything its page and form show (`GET /recruitment/jobs/:id`). */
export interface Job extends JobListItem {
  jobTitle: JobListRef | null;
  descriptionEn: string | null;
  descriptionAr: string | null;
  requirementsEn: string | null;
  requirementsAr: string | null;
  questions: JobQuestion[];
  /** The job has an application: questions can't be added, removed, retyped or reordered (labels can). */
  questionsLocked: boolean;
  /** The last status change (publish, close, reopen, archive); null for a draft never published. */
  statusChange: JobChange | null;
  createdBy: string | null;
  updatedBy: string | null;
}

/** `GET /recruitment/jobs` — one page of the jobs the caller may see. */
export type JobsPage = ListPage<JobListItem>;

/**
 * The answer to a submission (spec → `POST /jobs/:publicId/applications`): the same for a new
 * application and for a duplicate ("applied again"), so a caller can't tell them apart (G-9).
 */
export interface ApplicationReceived {
  received: true;
}

// ── Applications (plan T5) ──────────────────────────────────────────────────

/** The job an application belongs to, as its lists and page name it. */
export interface ApplicationJobRef {
  id: Uuid;
  publicId: string;
  titleEn: string;
  titleAr: string;
  status: JobStatus;
}

/** The stars on an application: the average (one decimal) and how many people rated. */
export interface ApplicationRatingSummary {
  /** Null when nobody has rated it. */
  average: number | null;
  count: number;
}

/**
 * One row of an applications list (`GET /recruitment/jobs/:id/applications`,
 * `GET /recruitment/applications`). A deleted application keeps its reference, job, stage and dates;
 * its name and contact are null (§12 → Privacy).
 */
export interface ApplicationListItem {
  id: Uuid;
  reference: string;
  job: ApplicationJobRef;
  /** Null once deleted. */
  fullName: string | null;
  email: string | null;
  phone: string | null;
  stage: ApplicationStage;
  /** For Rejected / Withdrawn: the stage it left (Reopen goes back there; "how far it got"). */
  decidedFromStage: ApplicationStage | null;
  appliedAt: IsoDateTime;
  appliedAgainCount: number;
  appliedAgainAt: IsoDateTime | null;
  decidedAt: IsoDateTime | null;
  deletedAt: IsoDateTime | null;
  rating: ApplicationRatingSummary;
  /**
   * The CV's address (the sensitive files route: each opening recorded, saved as `APP-0012.pdf`),
   * shown on the row as on the page; null once deleted.
   */
  cv: { url: string; mimeType: string | null; sizeBytes: number | null } | null;
  /**
   * An Interview application's round line (owner, 2026-12-05): the next round still scheduled, else
   * the last one with its result. Null in every other stage, and with no round.
   */
  round: InterviewRoundSummary | null;
}

/** A round type as a round names it: both names, and whether it is hidden now (it stays on the round). */
export type InterviewTypeRef = JobListRef;

/** "Round 2 of 3 · Technical, Tue 9 Dec 10:00 AM" (the list's line). Cancelled rounds aren't counted. */
export interface InterviewRoundSummary {
  number: number;
  of: number;
  /** Null for a round brought over from the old single interview (shown as "Interview"). */
  type: InterviewTypeRef | null;
  scheduledAt: IsoDateTime | null;
  result: InterviewRoundResult;
}

/** A staff member on a round (HR's employee, read only). */
/**
 * An interviewer as the round shows them. Without `hr.employees.view` the caller gets the display
 * name only: `code` is null (cold review, 2026-12-05). The id stays, so an edit keeps them.
 */
export interface InterviewRoundInterviewer {
  id: Uuid;
  code: string | null;
  nameEn: string;
  nameAr: string;
}

/**
 * One interview round (owner, 2026-12-05). `number` counts the rounds not cancelled, in date order
 * (null on a cancelled one). `version` goes back with every change (two people editing: 409
 * INTERVIEW_ROUND_CHANGED).
 */
export interface InterviewRound {
  id: Uuid;
  number: number | null;
  type: InterviewTypeRef | null;
  /** Null only on a round brought over from an old interview with a place and no date. */
  scheduledAt: IsoDateTime | null;
  place: string | null;
  interviewers: InterviewRoundInterviewer[];
  result: InterviewRoundResult;
  note: string | null;
  /** Set once cancelled: who and when (the round stays, read-only). */
  cancelled: JobChange | null;
  /** Who last changed it and when (null by = the migration or a removed user). */
  updated: JobChange;
  version: number;
}

/**
 * A page of applications with the count in each stage over the whole search (before the stage
 * filter: the stage tabs' numbers). One's own application is left out of both (G-6).
 */
export interface ApplicationsPage extends ListPage<ApplicationListItem> {
  counts: ApplicationStageCounts;
}

/** One answer, with its question as the job has it now. */
export interface ApplicationAnswer {
  questionId: Uuid;
  labelEn: string;
  labelAr: string;
  type: JobQuestionType;
  valueText: string | null;
  valueBool: boolean | null;
}

/** A note (append-only: never edited or deleted). */
export interface ApplicationNote {
  id: Uuid;
  text: string;
  /** The author's name when written. */
  authorName: string;
  createdAt: IsoDateTime;
}

/** One person's stars. */
export interface ApplicationPersonRating {
  userId: Uuid;
  name: string;
  stars: number;
  updatedAt: IsoDateTime;
}

/** Another application by the same email or phone, to a job the reader may see. */
export interface ApplicationOther {
  id: Uuid;
  reference: string;
  job: ApplicationJobRef;
  stage: ApplicationStage;
  appliedAt: IsoDateTime;
}

/**
 * What the pipeline allows from the application's stage now (the stage table, `pipeline.pure.ts`) —
 * whatever the reader's permissions; the screen also checks those. All false / empty on a deleted
 * application or an archived job.
 */
export interface ApplicationActions {
  moves: MoveTargetStage[];
  reject: boolean;
  withdraw: boolean;
  reopen: boolean;
  deleteNow: boolean;
  /**
   * Create employee record (plan T6, G-2): a Hired application with no employee record yet — always,
   * no waiting for a start day. The screen also needs `recruitment.applications.manage` and
   * `hr.employees.create`.
   */
  createEmployee: boolean;
  /**
   * Rounds can be added, edited, given a result or cancelled: only at Interview, not deleted, not on
   * an archived job (owner, 2026-12-05). The screen also needs `recruitment.applications.manage`.
   */
  rounds: boolean;
  /**
   * Why rounds can't be changed now (null when they can, and for a deleted application): the job is
   * archived, or the application isn't at Interview. The screen says that reason.
   */
  roundsBlocked: RoundsBlockedReason | null;
}

export type RoundsBlockedReason = 'JOB_ARCHIVED' | 'NOT_AT_INTERVIEW';

/** One application with everything its page shows (`GET /recruitment/applications/:id`). */
export interface Application extends ApplicationListItem {
  nationalId: string | null;
  note: string | null;
  language: string;
  consentAt: IsoDateTime;
  privacyNoticeVersion: number;
  rejectionReason: RejectionReason | null;
  rejectionNote: string | null;
  employeeId: Uuid | null;
  /**
   * The employee record created from it (plan T6): "Employee record: EMP-0123 · Name", a link for
   * whoever may open the employee. Null until one is created.
   */
  employee: ApplicationEmployee | null;
  /** Who last moved it and when; null while it has never moved. */
  stageChange: JobChange | null;
  deletionReason: ApplicationDeletionReason | null;
  deletionNote: string | null;
  answers: ApplicationAnswer[];
  notes: ApplicationNote[];
  ratings: ApplicationRatingSummary & { mine: number | null; items: ApplicationPersonRating[] };
  otherApplications: ApplicationOther[];
  /** Its interview rounds, in date order (then the order added), cancelled ones included. */
  rounds: InterviewRound[];
  actions: ApplicationActions;
}

/** The employee record created from (or linked to, G-24) a hired application (plan T6). */
export interface ApplicationEmployee {
  id: Uuid;
  code: string;
  nameEn: string;
  nameAr: string;
  /** Inactive: the employee has left since (the screen says so). */
  status: EmployeeStatus;
}

/**
 * `GET /recruitment/applications/:id/employee-draft` (plan T6, spec → Hired → employee) — what the
 * Add employee form opens with for a Hired application that has no employee record yet. The name
 * goes in the field of its script (`applicantNameFields`: Arabic letters → `nameAr`, else `nameEn`;
 * the other empty, for HR to type). From the job: its stage (as the main stage), department and job
 * title — each only while visible (an item hidden since is null, for HR to pick; a job with no job
 * title → null, HR picks it in the form, where it stays required — G-3) — and the work system (its
 * employment type). Everything else is HR's to fill, as for any new employee (§3).
 */
export interface EmployeeDraft {
  applicationId: Uuid;
  reference: string;
  nameEn: string;
  nameAr: string;
  phone: string;
  email: string | null;
  nationalId: string | null;
  stageId: Uuid | null;
  /** The job's other stages still visible, for "Also teaches in" (owner, 2026-12-05); never the main stage. */
  otherStages: NamedRef[];
  departmentId: Uuid | null;
  jobTitleId: Uuid | null;
  workSystem: WorkSystem | null;
}

/** `POST /recruitment/jobs/:id/applications/reject` — how many were rejected and skipped (already rejected). */
export interface BulkRejectResult {
  rejected: number;
  skipped: number;
}

/** One application "Select all N matching" ticks: its id, the stage the list showed, its reference. */
export interface SelectableApplication {
  id: Uuid;
  stage: ApplicationStage;
  reference: string;
}

/**
 * `GET /recruitment/jobs/:id/applications/selectable`: how many in-progress applications match
 * (`total`) and, newest first, at most `bulkRejectMax + 1` of them (`items`).
 */
export interface SelectableApplications {
  total: number;
  items: SelectableApplication[];
}

/** `POST /recruitment/jobs/:id/applications/reject-remaining` — how many were rejected. */
export interface RejectRemainingResult {
  rejected: number;
}

/**
 * `GET` / `PUT /recruitment/settings` (Settings → Recruitment, §7, plan T7): the privacy notice EN / AR
 * as stored (with any `{retentionMonths}` slot) and its version — saving the notice or the retention
 * months makes a new one (G-13) — the careers intro, the retention months, the CAPTCHA switch and the
 * two submission limits (G-22). Read with `recruitment.jobs.view` (every recruitment role); written with
 * `recruitment.settings.edit` (the screen is read-only otherwise, the key from `/auth/me`).
 */
export interface RecruitmentSettings {
  privacyNoticeEn: string;
  privacyNoticeAr: string;
  privacyNoticeVersion: number;
  careersIntroEn: string;
  careersIntroAr: string;
  retentionMonths: number;
  captchaEnabled: boolean;
  perIpPerHour: number;
  perIpEmailPerHour: number;
}
