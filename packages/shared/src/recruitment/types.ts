import type { WorkSystem } from '../enums';
import type { IsoDate, IsoDateTime, ListPage, Uuid } from '../types/common';
import type { ApplicationStage, JobClosedHow, JobQuestionType, JobStatus } from './constants';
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
