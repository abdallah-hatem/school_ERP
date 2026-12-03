import {
  applicationSubmitSchema,
  CV_UPLOAD,
  ErrorCode,
  failingFields,
  JobQuestionType,
  JobStatus,
  normalizeApplicantEmail,
  normalizeApplicantPhone,
  RECRUITMENT_LIMITS,
  schoolDayOf,
  type ApplicationSubmitParsed,
  type IsoDate,
} from '@school-erp/shared';
import type { DocumentType } from '../../../core/settings';
import { effectiveClosedAt, type JobClock } from '../jobs/jobs.pure';

/*
 * Application intake's rules (§12, spec → Application, Duplicates, Abuse → CV checks; plan T4). Pure:
 * no database, no clock of its own — "now" is passed in.
 */

// ── The job, as a submission sees it ────────────────────────────────────────

/** A closed job is still answered (409, not 404) for this many calendar days from its closing (G-11). */
export const CLOSED_JOB_ANSWERED_DAYS = 30;

/** `day` plus `n` calendar days (no time zone involved). */
export function addDays(day: IsoDate, n: number): IsoDate {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * Whether the website may not even name this job (404 `JOB_NOT_FOUND`, the same answer as an unknown
 * id): a draft, an archived job, or one closed more than 30 calendar days ago (Cairo) — closed on
 * 1 Jul, answered through 31 Jul, gone from 1 Aug (G-11). An Open job past its deadline counts as
 * closed at its deadline day's end.
 */
export function jobGoneFromWebsite(job: JobClock, now: Date): boolean {
  if (job.status === JobStatus.DRAFT || job.status === JobStatus.ARCHIVED) return true;
  const closedAt = effectiveClosedAt(job, now);
  if (!closedAt) return false;
  return schoolDayOf(now) > addDays(schoolDayOf(closedAt), CLOSED_JOB_ANSWERED_DAYS);
}

// ── Fields and answers ──────────────────────────────────────────────────────

/** A job's question, as the answers are checked against it. */
export interface IntakeQuestion {
  id: string;
  type: JobQuestionType;
  required: boolean;
}

/** One answer to store: text for a short or long answer, true / false for yes / no. */
export interface AnswerValue {
  questionId: string;
  valueText: string | null;
  valueBool: boolean | null;
}

/** The submission, checked: what to store, or the failing fields (`params.fields`). */
export type SubmissionCheck =
  | { ok: true; value: ApplicationSubmitParsed; answers: AnswerValue[]; emailNorm: string; phoneNorm: string }
  | { ok: false; fields: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The field name of an answer's failure: `answers.<questionId>` when the answer names a question (the
 * website shows it under that question), else its place in the list (`answers.2`).
 */
function answerField(raw: unknown, index: number): string {
  const item = Array.isArray(raw) ? raw[index] : undefined;
  return isRecord(item) && typeof item.questionId === 'string' ? `answers.${item.questionId}` : `answers.${index}`;
}

/** zod's failing paths, with an answer's index turned into its question (`answers.<questionId>`). */
function schemaFields(issues: readonly { path: readonly PropertyKey[] }[], rawAnswers: unknown): string[] {
  return failingFields({
    issues: issues.map((issue) => {
      const [head, index] = issue.path;
      if (head !== 'answers' || typeof index !== 'number') return issue;
      return { path: answerField(rawAnswers, index).split('.') };
    }),
  });
}

/**
 * The answers against the job's own questions (E21): an answer to a question not on the job, a
 * yes / no answered with text (or a text answered with true / false), a text longer than its type
 * allows, and every required question left unanswered — each named `answers.<questionId>`. Checked
 * on the raw list, so these are reported together with every other failing field (scenario 10 a).
 * An empty text is no answer.
 */
export function answerProblems(questions: readonly IntakeQuestion[], rawAnswers: unknown): string[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const fields: string[] = [];
  const answered = new Set<string>();
  const list = Array.isArray(rawAnswers) ? rawAnswers : [];
  list.forEach((item, index) => {
    if (!isRecord(item) || typeof item.questionId !== 'string') return; // the schema names it
    const question = byId.get(item.questionId);
    const field = answerField(list, index);
    if (!question) {
      fields.push(field);
      return;
    }
    const value = item.value;
    if (question.type === JobQuestionType.YES_NO) {
      if (typeof value !== 'boolean') fields.push(field);
      else answered.add(question.id);
      return;
    }
    if (typeof value !== 'string') {
      fields.push(field);
      return;
    }
    const max = question.type === JobQuestionType.SHORT_TEXT ? RECRUITMENT_LIMITS.shortAnswerMax : RECRUITMENT_LIMITS.longAnswerMax;
    if (value.trim().length > max) fields.push(field);
    else if (value.trim() !== '') answered.add(question.id);
  });
  for (const q of questions) {
    if (q.required && !answered.has(q.id)) fields.push(`answers.${q.id}`);
  }
  return [...new Set(fields)];
}

/** The answers to store, in the job's question order: only the ones given (an empty text is none). */
function answersToStore(questions: readonly IntakeQuestion[], answers: ApplicationSubmitParsed['answers']): AnswerValue[] {
  const byQuestion = new Map(answers.map((a) => [a.questionId, a.value]));
  return questions.flatMap((q): AnswerValue[] => {
    const value = byQuestion.get(q.id);
    if (value === undefined) return [];
    if (typeof value === 'boolean') return [{ questionId: q.id, valueText: null, valueBool: value }];
    const text = value.trim();
    return text ? [{ questionId: q.id, valueText: text, valueBool: null }] : [];
  });
}

/**
 * Checks the application's JSON part with the shared zod rules and the job's questions, together:
 * every failing field at once (`VALIDATION_FAILED`, scenario 10 a). On success, the parsed values,
 * the answers to store and the matching forms of the email and phone (G-10).
 */
export function checkSubmission(raw: unknown, questions: readonly IntakeQuestion[]): SubmissionCheck {
  const parsed = applicationSubmitSchema.safeParse(raw);
  const rawAnswers = isRecord(raw) ? raw.answers : undefined;
  const fields = [
    ...(parsed.success ? [] : schemaFields(parsed.error.issues, rawAnswers)),
    ...answerProblems(questions, rawAnswers),
  ];
  if (!parsed.success || fields.length > 0) return { ok: false, fields: [...new Set(fields)] };
  const phoneNorm = normalizeApplicantPhone(parsed.data.phone);
  // The schema already refused a phone with no matching form; this keeps the type honest.
  if (!phoneNorm) return { ok: false, fields: ['phone'] };
  return {
    ok: true,
    value: parsed.data,
    answers: answersToStore(questions, parsed.data.answers),
    emailNorm: normalizeApplicantEmail(parsed.data.email),
    phoneNorm,
  };
}

// ── The CV ──────────────────────────────────────────────────────────────────

/** The CV types we keep, by what their bytes are (never the name or the browser's claim). */
export const CV_TYPES = ['pdf', 'docx'] as const;
export type CvType = (typeof CV_TYPES)[number];

export const CV_MIME: Record<CvType, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * The CV's verdict (E19, E23b, G-12): more than 5,242,880 bytes → 413 `FILE_TOO_LARGE` (exactly that
 * size is fine); anything but a PDF or a Word .docx by its content → 400 `INVALID_FILE_TYPE` (a
 * renamed program, a .docm, an old .doc, a ZIP bomb, an image); none at all → `VALIDATION_FAILED` on `cv`.
 */
export function cvVerdict(
  size: number | null,
  detected: DocumentType | null,
): { ok: true; type: CvType } | { ok: false; code: ErrorCode } {
  if (size === null || size === 0) return { ok: false, code: ErrorCode.VALIDATION_FAILED };
  if (size > CV_UPLOAD.maxBytes) return { ok: false, code: ErrorCode.FILE_TOO_LARGE };
  if (detected !== 'pdf' && detected !== 'docx') return { ok: false, code: ErrorCode.INVALID_FILE_TYPE };
  return { ok: true, type: detected };
}

// ── Duplicates, notifications ───────────────────────────────────────────────

/**
 * The "new application" notifications' group (§11 N17, spec → Notifications, G-4): one per job per
 * school day — and core starts a new one once the reader has read it.
 */
export function newApplicationGroupKey(jobId: string, now: Date): string {
  return `${jobId}:${schoolDayOf(now)}`;
}

/** A contact (an employee's, in matching form) that is this applicant's: same email or same phone (G-3). */
export function sameApplicant(
  contact: { emailNorm: string | null; phoneNorm: string | null },
  applicant: { emailNorm: string; phoneNorm: string },
): boolean {
  return (
    (contact.emailNorm !== null && contact.emailNorm === applicant.emailNorm) ||
    (contact.phoneNorm !== null && contact.phoneNorm === applicant.phoneNorm)
  );
}
