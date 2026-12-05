import {
  ErrorCode,
  JOB_QUESTION_TYPES,
  jobPublishMissing,
  JobQuestionType,
  RECRUITMENT_LIMITS as L,
  WORK_SYSTEMS,
  type IsoDate,
  type Job,
  type JobEditInput,
  type JobInput,
  type WorkSystem,
} from '@school-erp/shared';
import { z } from 'zod';
import { localName, type Locale } from '@/shared/lib/i18n';
import { daysUntil } from './job-text';

/*
 * The job form's rules (spec → Job post; F1), its values and how they become requests. Error
 * messages are translation keys, so one schema serves both languages. Saving a draft checks only
 * the lengths and the questions (a draft may be incomplete, as the API allows); publishing — and
 * saving a job that is already published — also checks what the website needs (`publishIssues`),
 * the same rules as the API's `jobPublishSchema`, so they show under their fields before any request.
 */

/** The stage and job-title pickers' "none" item (Radix Select items can't have an empty value). */
export const NONE = '__none__';

const REQUIRED = 'ui.form.required';
const TOO_LONG = 'recruitment.jobs.form.errors.tooLong';
const OPENINGS = 'recruitment.jobs.form.errors.openings';
export const OTHER_STAGE_IS_MAIN = 'recruitment.jobs.form.errors.otherStageIsMain';
export const INVALID_OTHER_STAGES = 'recruitment.jobs.form.errors.invalidOtherStages';
export const DESCRIPTION = 'recruitment.jobs.form.errors.description';
export const DEADLINE_PASSED = 'recruitment.jobs.form.errors.deadlinePassed';

const text = (max: number) => z.string().max(max, TOO_LONG);

const questionSchema = z.object({
  id: z.string().optional(),
  labelEn: z.string().trim().min(1, REQUIRED).max(L.questionLabelMax, TOO_LONG),
  labelAr: z.string().trim().min(1, REQUIRED).max(L.questionLabelMax, TOO_LONG),
  type: z.enum(JOB_QUESTION_TYPES),
  required: z.boolean(),
});

export const jobFormSchema = z
  .object({
  titleEn: z.string().trim().max(L.titleMax, TOO_LONG),
  titleAr: z.string().trim().max(L.titleMax, TOO_LONG),
  departmentId: z.string(),
  stageId: z.string(),
  /** "Also teaches in" (owner, 2026-12-05): the job's other stages, by id and shown name. */
  otherStages: z.array(z.object({ id: z.string(), label: z.string() })).max(L.otherStagesMax),
  jobTitleId: z.string(),
  employmentType: z.string(),
  openings: z
    .number({ error: OPENINGS })
    .nullable()
    .refine((v) => v !== null && Number.isInteger(v) && v >= L.openingsMin && v <= L.openingsMax, OPENINGS),
  deadline: z.string().nullable(),
  descriptionEn: text(L.textMax),
  descriptionAr: text(L.textMax),
  requirementsEn: text(L.textMax),
  requirementsAr: text(L.textMax),
  questions: z.array(questionSchema).max(L.questionsMax),
  })
  .superRefine((v, ctx) => {
    // The picker drops the main stage from the list as it is picked; this only guards the rule.
    if (v.stageId && v.stageId !== NONE && v.otherStages.some((s) => s.id === v.stageId)) {
      ctx.addIssue({ code: 'custom', path: ['otherStages'], message: OTHER_STAGE_IS_MAIN });
    }
  });

export type JobFormValues = z.input<typeof jobFormSchema>;
export type JobQuestionValues = JobFormValues['questions'][number];
export type JobFormField = keyof JobFormValues;

/** A new question: a short answer, optional. */
export function emptyQuestion(): JobQuestionValues {
  return { labelEn: '', labelAr: '', type: JobQuestionType.SHORT_TEXT, required: false };
}

/** A new job: one opening, the whole school, no job title, no deadline. */
export function emptyJobForm(): JobFormValues {
  return {
    titleEn: '',
    titleAr: '',
    departmentId: '',
    stageId: NONE,
    otherStages: [],
    jobTitleId: NONE,
    employmentType: '',
    openings: 1,
    deadline: null,
    descriptionEn: '',
    descriptionAr: '',
    requirementsEn: '',
    requirementsAr: '',
    questions: [],
  };
}

/** A saved job as the form's values (its questions in their order; its other stages named in `locale`). */
export function jobToForm(job: Job, locale: Locale = 'en'): JobFormValues {
  return {
    titleEn: job.titleEn,
    titleAr: job.titleAr,
    departmentId: job.department?.id ?? '',
    stageId: job.stage?.id ?? NONE,
    otherStages: job.otherStages.map((s) => ({ id: s.id, label: localName(s, locale) })),
    jobTitleId: job.jobTitle?.id ?? NONE,
    employmentType: job.employmentType ?? '',
    openings: job.openings,
    deadline: job.deadline,
    descriptionEn: job.descriptionEn ?? '',
    descriptionAr: job.descriptionAr ?? '',
    requirementsEn: job.requirementsEn ?? '',
    requirementsAr: job.requirementsAr ?? '',
    questions: job.questions.map((q) => ({ id: q.id, labelEn: q.labelEn, labelAr: q.labelAr, type: q.type, required: q.required })),
  };
}

const idOrNull = (v: string) => (v && v !== NONE ? v : null);
const textOrNull = (v: string) => v.trim() || null;

/** The form's values as the create request (every field; the API trims). */
export function formToRequest(values: JobFormValues): JobInput {
  return {
    titleEn: values.titleEn.trim(),
    titleAr: values.titleAr.trim(),
    departmentId: idOrNull(values.departmentId),
    stageId: idOrNull(values.stageId),
    otherStageIds: values.otherStages.map((s) => s.id),
    jobTitleId: idOrNull(values.jobTitleId),
    employmentType: (WORK_SYSTEMS as readonly string[]).includes(values.employmentType) ? (values.employmentType as WorkSystem) : null,
    openings: values.openings ?? 1,
    deadline: values.deadline || null,
    descriptionEn: textOrNull(values.descriptionEn),
    descriptionAr: textOrNull(values.descriptionAr),
    requirementsEn: textOrNull(values.requirementsEn),
    requirementsAr: textOrNull(values.requirementsAr),
    questions: values.questions.map((q) => ({
      ...(q.id ? { id: q.id } : {}),
      labelEn: q.labelEn.trim(),
      labelAr: q.labelAr.trim(),
      type: q.type,
      required: q.required,
    })),
  };
}

/**
 * The edit request: only what differs from the saved job (an untouched past deadline on an Open job
 * isn't sent, so it can't refuse an edit of the title). `questions`, when changed, is the whole list.
 */
export function formToEdit(values: JobFormValues, saved: JobFormValues): JobEditInput {
  const next = formToRequest(values);
  const before = formToRequest(saved);
  const edit: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof JobInput)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) edit[key] = next[key];
  }
  return edit as JobEditInput;
}

/** A field and the message key to show under it. */
export interface FieldIssue {
  field: string;
  message: string;
}

/**
 * What the website needs before the job can be on it (F1): both titles, the department, the
 * employment type, a description in at least one language, and a deadline that is empty or today
 * or later on the school's clock — `checkDeadline` false when the deadline wasn't changed on a job
 * that is already published (the API checks it only when sent).
 */
export function publishIssues(values: JobFormValues, today: IsoDate, { checkDeadline = true } = {}): FieldIssue[] {
  // The same rule the API's list uses for its `publishMissing` (one definition, in shared).
  const missing = jobPublishMissing({
    titleEn: values.titleEn,
    titleAr: values.titleAr,
    departmentId: values.departmentId || null,
    employmentType: values.employmentType || null,
    hasDescription: Boolean(values.descriptionEn.trim() || values.descriptionAr.trim()),
  });
  const issues: FieldIssue[] = missing.flatMap((field) =>
    field === 'description'
      ? [
          { field: 'descriptionEn', message: DESCRIPTION },
          { field: 'descriptionAr', message: DESCRIPTION },
        ]
      : [{ field, message: REQUIRED }],
  );
  if (checkDeadline && values.deadline && daysUntil(values.deadline, today) < 0) {
    issues.push({ field: 'deadline', message: DEADLINE_PASSED });
  }
  return issues;
}

/** The fields of the form a server's `field: why` line may name. */
const FORM_FIELDS = new Set<string>([
  'titleEn',
  'titleAr',
  'departmentId',
  'stageId',
  'jobTitleId',
  'employmentType',
  'openings',
  'deadline',
  'descriptionEn',
  'descriptionAr',
  'requirementsEn',
  'requirementsAr',
]);

/**
 * A refused save or publish, as field issues where the API named the field: a 400
 * `VALIDATION_FAILED`'s `details` lines (`titleAr: …`, `questions.2.labelEn: …`) and a past
 * deadline (`JOB_DEADLINE_PASSED`). Empty: the refusal belongs to the whole form.
 */
export function serverFieldIssues(res: { error?: unknown; details?: unknown }): FieldIssue[] {
  if (res.error === ErrorCode.JOB_DEADLINE_PASSED) return [{ field: 'deadline', message: DEADLINE_PASSED }];
  if (res.error === ErrorCode.INVALID_OTHER_STAGES) return [{ field: 'otherStages', message: INVALID_OTHER_STAGES }];
  if (res.error !== ErrorCode.VALIDATION_FAILED || !Array.isArray(res.details)) return [];
  const issues: FieldIssue[] = [];
  for (const line of res.details) {
    if (typeof line !== 'string') continue;
    const field = line.split(':')[0]?.trim() ?? '';
    if (FORM_FIELDS.has(field)) {
      const message = field.startsWith('description') ? DESCRIPTION : field === 'openings' ? OPENINGS : REQUIRED;
      issues.push({ field, message });
    } else if (/^questions\.\d+\.(labelEn|labelAr)$/.test(field)) {
      issues.push({ field, message: REQUIRED });
    }
  }
  return issues;
}
