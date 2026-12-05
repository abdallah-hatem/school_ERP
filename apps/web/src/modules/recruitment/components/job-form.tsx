'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ErrorCode, JobStatus, RECRUITMENT_LIMITS as L, WORK_SYSTEMS, type IsoDate, type Job } from '@school-erp/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type BaseSyntheticEvent, type ReactNode } from 'react';
import { useForm, useWatch, type FieldPath } from 'react-hook-form';
import { callApi } from '@/lib/callApi';
import { OtherStagesPicker } from '@/modules/hr';
import type { ApiResult } from '@/lib/types';
import { DateField, NumberField, SelectField, TextareaField, TextField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { FormActionBar } from '@/shared/components/form/form-action-bar';
import { PageHeader } from '@/shared/components/layout/page-header';
import { Button } from '@/shared/components/ui/button';
import type { ServerOptions } from '@/shared/components/ui/combobox';
import { ErrorIcon, InfoIcon, LockedIcon, ShowIcon, HideIcon } from '@/shared/components/ui/icons';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { CREATE_JOB, GET_DEPARTMENTS, GET_JOB_TITLES, GET_STAGES, PUBLISH_JOB, UPDATE_JOB } from '../apis';
import {
  emptyJobForm,
  emptyQuestion,
  formToEdit,
  formToRequest,
  jobFormSchema,
  jobToForm,
  NONE,
  publishIssues,
  serverFieldIssues,
  type FieldIssue,
  type JobFormValues,
} from '../lib/job-form';
import { isStale, jobErrorText, jobTitle } from '../lib/job-text';
import { useListItemOptions } from '../lib/list-item-options';
import { JobStatusPill, JobTextPreview, StaleNotice } from './job-bits';
import { JobQuestionsField } from './job-questions-field';
import type { EditedJobShape } from './job-status-context';

type Intent = 'draft' | 'publish' | 'save';

export interface JobFormProps {
  /** `/en/recruitment/jobs`. */
  basePath: string;
  /** The job being edited; omit for a new one. */
  job?: Job;
  /** The school's today (`YYYY-MM-DD`, Cairo): a deadline can't be before it. */
  today: IsoDate;
  /** Replaces the page header: the skeleton draws one without the job's title. */
  header?: ReactNode;
  /**
   * The edit page's skeleton (no job yet): the job's shape, read by the route's layout, so the
   * action bar takes that status's shape (a draft's Save draft and Publish, or Save changes) and the
   * questions box holds as many (empty) questions as the job, locked or not.
   */
  skeleton?: EditedJobShape;
  /**
   * A new job's publish was refused after its draft was saved (the error code, handed over once in
   * the URL by the new-job form): said at the top with its reason, and its fields marked.
   */
  publishFailed?: string;
}

/** The two languages a job is written in, English first. */
const LANGS = ['en', 'ar'] as const;

/**
 * New job and Edit job (plan T10, spec → Job post, F1). A new job or a draft saves as a draft
 * (incomplete is fine) or publishes — publishing first checks what the website needs and shows
 * each gap under its field. A published (Open or Closed) job saves its changes under the same
 * checks. An archived job is read-only and says why. Questions lock once the job has an
 * application. Server refusals land on their field; a stale one names who changed the job and when.
 */
export function JobForm({ basePath, job, today, header, skeleton, publishFailed }: JobFormProps) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const skeletonQuestions = skeleton?.questions ?? 0;
  const initial = useMemo(
    () => (job ? jobToForm(job, locale) : { ...emptyJobForm(), questions: Array.from({ length: skeletonQuestions }, emptyQuestion) }),
    [job, locale, skeletonQuestions],
  );
  const form = useForm<JobFormValues>({ resolver: zodResolver(jobFormSchema), defaultValues: initial });
  const { control, setError, clearErrors } = form;
  const { isDirty } = form.formState;

  const status = job?.status ?? skeleton?.status;
  const editing = status !== undefined;
  const isDraft = !status || status === JobStatus.DRAFT;
  const archived = status === JobStatus.ARCHIVED;
  const locked = job?.questionsLocked ?? skeleton?.questionsLocked ?? false;

  const inFlight = useRef(false);
  const [busy, setBusy] = useState<Intent | null>(null);
  // A refused publish of a new job, handed over in the URL: said once, with its reason.
  const [formError, setFormError] = useState<string | null>(() =>
    publishFailed
      ? t('recruitment.jobs.form.errors.publishFailed', { reason: jobErrorText({ error: publishFailed }, { t, has, locale }) })
      : null,
  );
  useEffect(() => {
    if (!publishFailed || !job) return;
    // Its fields marked as a publish would mark them, then the hand-over is cleared from the URL.
    const issues =
      publishFailed === ErrorCode.VALIDATION_FAILED
        ? publishIssues(jobToForm(job, locale), today)
        : serverFieldIssues({ error: publishFailed });
    issues.forEach((issue) => setError(issue.field as FieldPath<JobFormValues>, { message: issue.message }));
    router.replace(`${basePath}/${job.id}/edit`, { scroll: false });
  }, [publishFailed, job, locale, today, basePath, router, setError]);
  const [stale, setStale] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const off = archived || busy !== null;

  // ── Pickers: shown items only, searched by the API; the job's own (even hidden) one stays chosen.
  const department = useListItemOptions(GET_DEPARTMENTS, locale, { selected: job?.department });
  const stageSearch = useListItemOptions(GET_STAGES, locale, { selected: job?.stage });
  const jobTitleSearch = useListItemOptions(GET_JOB_TITLES, locale, { selected: job?.jobTitle });
  const [stageId, jobTitleId, departmentId, otherStages] = useWatch({ control, name: ['stageId', 'jobTitleId', 'departmentId', 'otherStages'] });
  // No main stage is "whole school" only while no other stage is picked (owner, 2026-12-05, E10).
  const hasOtherStages = otherStages.length > 0;
  const stage = withNone(
    stageSearch,
    { value: NONE, label: t(hasOtherStages ? 'recruitment.jobs.form.noMainStage' : 'recruitment.jobs.form.noStage') },
    stageId,
  );
  const jobTitlePicker = withNone(jobTitleSearch, { value: NONE, label: t('recruitment.jobs.form.noJobTitle') }, jobTitleId);
  const hiddenHint = t('recruitment.jobs.form.hints.hiddenItem');
  const keptHidden = {
    department: job?.department?.isActive === false && departmentId === job.department.id,
    stage: job?.stage?.isActive === false && stageId === job.stage.id,
    jobTitle: job?.jobTitle?.isActive === false && jobTitleId === job.jobTitle.id,
  };

  const texts = useWatch({ control, name: ['descriptionEn', 'descriptionAr', 'requirementsEn', 'requirementsAr'] });

  function showIssues(issues: FieldIssue[]) {
    issues.forEach((issue, i) =>
      setError(issue.field as FieldPath<JobFormValues>, { message: issue.message }, { shouldFocus: i === 0 }),
    );
  }

  /** A refused write: its fields, the stale notice, or the form's own line. */
  function refused(res: ApiResult<unknown>) {
    const failure = res as { error?: unknown; details?: unknown; message?: unknown; params?: unknown };
    if (isStale(failure)) {
      setStale(jobErrorText(failure, { t, has, locale }));
      return;
    }
    const issues = serverFieldIssues(failure);
    if (issues.length) {
      showIssues(issues);
      setFormError(t('recruitment.jobs.form.errors.fixBelow'));
      return;
    }
    setFormError(jobErrorText(failure, { t, has, locale }) || t('recruitment.jobs.form.errors.saveFailed'));
  }

  async function submit(values: JobFormValues, intent: Intent) {
    if (inFlight.current) return;
    setFormError(null);
    setStale(null);
    // Publishing — and saving a job already on the website — checks what the website needs first.
    if (intent !== 'draft') {
      const issues = publishIssues(values, today, { checkDeadline: intent === 'publish' || values.deadline !== initial.deadline });
      if (issues.length) {
        showIssues(issues);
        setFormError(t('recruitment.jobs.form.errors.fixBelow'));
        return;
      }
    }
    inFlight.current = true;
    setBusy(intent);
    let leaving = false;
    try {
      const title = jobTitle(values, { t, locale });
      let id = job?.id;
      // Save first (a new draft, or the changes), quietly when a publish follows.
      if (!job) {
        const res = await callApi(CREATE_JOB(formToRequest(values)), {
          showErrorToast: false,
          showSuccessToast: intent === 'draft',
          successMessage: t('recruitment.jobs.done.create', { title }),
        });
        if (res.unauthorized) return;
        if (!res.success) return refused(res);
        id = res.data?.id;
      } else {
        const edit = formToEdit(values, initial);
        if (Object.keys(edit).length > 0 || intent !== 'publish') {
          const res = await callApi(UPDATE_JOB(job.id, edit), {
            showErrorToast: false,
            showSuccessToast: intent !== 'publish',
            successMessage: t('recruitment.jobs.done.update', { title }),
          });
          if (res.unauthorized) return;
          if (!res.success) return refused(res);
        }
      }
      if (intent === 'publish' && id) {
        const res = await callApi(PUBLISH_JOB(id), {
          showErrorToast: false,
          showSuccessToast: true,
          successMessage: t('recruitment.jobs.done.publish', { title }),
        });
        if (res.unauthorized) return;
        if (!res.success) {
          if (!job) {
            // The draft exists now: its own form, with the reason (the code, once, in the URL — the
            // edit form says it and clears it), so the next try edits that draft.
            leaving = true;
            const code = typeof res.error === 'string' ? res.error : ErrorCode.INTERNAL_ERROR;
            router.replace(`${basePath}/${id}/edit?publishFailed=${encodeURIComponent(code)}`);
            router.refresh();
            return;
          }
          return refused(res);
        }
      }
      leaving = true;
      router.push(basePath);
      router.refresh();
    } finally {
      // Through the navigation the buttons stay busy; otherwise they are free again.
      if (!leaving) {
        inFlight.current = false;
        setBusy(null);
      }
    }
  }

  const go = (intent: Intent) => (e?: BaseSyntheticEvent) => {
    clearErrors();
    return form.handleSubmit((values) => submit(values, intent))(e);
  };

  const title = editing ? t('recruitment.jobs.form.editTitle') : t('recruitment.jobs.form.newTitle');
  const nothingToSave = editing && !isDirty;
  // An Open job past its deadline (before the nightly close): its saved day stays valid in the picker,
  // with what to do about it; a new pick must still be today or later.
  const deadline = useWatch({ control, name: 'deadline' });
  const savedPast = Boolean(job?.deadline && job.status === JobStatus.OPEN && job.deadline < today);
  const deadlineMin = savedPast && job?.deadline ? job.deadline : today;
  const deadlineHint =
    savedPast && deadline === job?.deadline ? t('recruitment.jobs.form.hints.deadlinePassedOpen') : t('recruitment.jobs.form.hints.deadline');

  return (
    <div className="flex flex-col gap-6">
      {header ?? (
        <PageHeader
          title={title}
          status={job ? <JobStatusPill status={job.status} /> : undefined}
          description={job ? jobTitle(job, { t, locale }) : t('recruitment.jobs.form.newDescription')}
          breadcrumbs={[
            { label: t('recruitment.title') },
            { label: t('recruitment.jobs.title'), href: basePath },
            { label: title },
          ]}
          breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        />
      )}

      {stale ? <StaleNotice message={stale} onReload={() => window.location.reload()} /> : null}

      <Form onSubmit={(e) => void go(isDraft ? 'draft' : 'save')(e)} aria-label={title}>
        {archived ? (
          <p role="status" data-testid="job-archived" className="flex items-start gap-2.5 rounded-2xl bg-info-soft px-4 py-3 text-sm text-info-ink">
            <LockedIcon className="mt-0.5 size-4.5 shrink-0" />
            {t('recruitment.jobs.form.archived')}
          </p>
        ) : (
          <p data-skeleton-block="note" className="flex items-start gap-2.5 rounded-2xl bg-info-soft px-4 py-3 text-sm text-info-ink">
            <InfoIcon className="mt-0.5 size-4.5 shrink-0" />
            {t('recruitment.jobs.form.requiredNote')}
          </p>
        )}

        <Section title={t('recruitment.jobs.form.sections.job')}>
          <TextField
            control={control}
            name="titleEn"
            label={t('recruitment.jobs.form.fields.titleEn')}
            placeholder={t('recruitment.jobs.form.placeholders.titleEn')}
            dir="ltr"
            maxLength={L.titleMax}
            required
            disabled={off}
          />
          <TextField
            control={control}
            name="titleAr"
            label={t('recruitment.jobs.form.fields.titleAr')}
            placeholder={t('recruitment.jobs.form.placeholders.titleAr')}
            dir="rtl"
            maxLength={L.titleMax}
            required
            disabled={off}
          />
          <SelectField
            server={department}
            control={control}
            name="departmentId"
            label={t('recruitment.jobs.form.fields.department')}
            placeholder={t('recruitment.jobs.form.placeholders.department')}
            emptyText={t('recruitment.jobs.form.noOptions')}
            hint={keptHidden.department ? hiddenHint : undefined}
            required
            disabled={off}
          />
          <SelectField
            control={control}
            name="employmentType"
            label={t('recruitment.jobs.form.fields.employmentType')}
            placeholder={t('recruitment.jobs.form.placeholders.employmentType')}
            options={WORK_SYSTEMS.map((w) => ({ value: w, label: t(`common.enums.workSystem.${w}`) }))}
            required
            disabled={off}
          />
          <SelectField
            server={stage}
            control={control}
            name="stageId"
            label={t('recruitment.jobs.form.fields.stage')}
            placeholder={t('recruitment.jobs.form.placeholders.stage')}
            hint={keptHidden.stage ? hiddenHint : t(hasOtherStages ? 'recruitment.jobs.form.hints.stageWithOthers' : 'recruitment.jobs.form.hints.stage')}
            disabled={off}
          />
          <OtherStagesPicker
            control={control}
            name="otherStages"
            mainStageName="stageId"
            noneValue={NONE}
            loadStages={GET_STAGES}
            disabled={off}
            className=""
            texts={{
              label: t('recruitment.jobs.form.fields.otherStages'),
              hint: t('recruitment.jobs.form.hints.otherStages'),
              add: t('recruitment.jobs.form.otherStages.add'),
              search: t('recruitment.jobs.form.otherStages.search'),
              empty: t('recruitment.jobs.form.noOptions'),
              noMatches: t('ui.form.noMatches'),
              remove: (stage) => t('recruitment.jobs.form.otherStages.remove', { stage }),
            }}
          />
          <SelectField
            server={jobTitlePicker}
            control={control}
            name="jobTitleId"
            label={t('recruitment.jobs.form.fields.jobTitle')}
            placeholder={t('recruitment.jobs.form.placeholders.jobTitle')}
            hint={keptHidden.jobTitle ? hiddenHint : t('recruitment.jobs.form.hints.jobTitle')}
            disabled={off}
          />
          <NumberField
            control={control}
            name="openings"
            label={t('recruitment.jobs.form.fields.openings')}
            placeholder={t('recruitment.jobs.form.placeholders.openings')}
            hint={t('recruitment.jobs.form.hints.openings')}
            required
            disabled={off}
          />
          <DateField
            control={control}
            name="deadline"
            label={t('recruitment.jobs.form.fields.deadline')}
            placeholder={t('recruitment.jobs.form.placeholders.deadline')}
            hint={deadlineHint}
            min={deadlineMin}
            clearable
            disabled={off}
          />
        </Section>

        <Section
          title={t('recruitment.jobs.form.sections.texts')}
          intro={
            <>
              <span className="block">{t('recruitment.jobs.form.hints.bullets')}</span>
              <span className="block">{t('recruitment.jobs.form.hints.descriptions')}</span>
            </>
          }
          aside={
            <Button type="button" variant="secondary" size="sm" className="cursor-pointer" aria-expanded={preview} onClick={() => setPreview((p) => !p)}>
              {preview ? <HideIcon /> : <ShowIcon />}
              {preview ? t('recruitment.jobs.form.preview.hide') : t('recruitment.jobs.form.preview.show')}
            </Button>
          }
        >
          <TextareaField
            control={control}
            name="descriptionEn"
            label={<RequiredOne>{t('recruitment.jobs.form.fields.descriptionEn')}</RequiredOne>}
            placeholder={t('recruitment.jobs.form.placeholders.descriptionEn')}
            rows={8}
            maxLength={L.textMax}
            disabled={off}
          />
          <TextareaField
            control={control}
            name="descriptionAr"
            label={<RequiredOne>{t('recruitment.jobs.form.fields.descriptionAr')}</RequiredOne>}
            placeholder={t('recruitment.jobs.form.placeholders.descriptionAr')}
            rows={8}
            maxLength={L.textMax}
            disabled={off}
          />
          <TextareaField
            control={control}
            name="requirementsEn"
            label={t('recruitment.jobs.form.fields.requirementsEn')}
            placeholder={t('recruitment.jobs.form.placeholders.requirementsEn')}
            rows={5}
            maxLength={L.textMax}
            disabled={off}
          />
          <TextareaField
            control={control}
            name="requirementsAr"
            label={t('recruitment.jobs.form.fields.requirementsAr')}
            placeholder={t('recruitment.jobs.form.placeholders.requirementsAr')}
            rows={5}
            maxLength={L.textMax}
            disabled={off}
          />
          {preview ? (
            <section
              aria-label={t('recruitment.jobs.form.preview.label')}
              data-testid="job-preview"
              className="grid gap-4 rounded-2xl border border-border bg-muted p-4 sm:col-span-2 sm:grid-cols-2"
            >
              <h3 className="text-sm font-bold sm:col-span-2">{t('recruitment.jobs.form.preview.label')}</h3>
              {LANGS.map((lang, i) => (
                <div key={lang} className="flex flex-col gap-3">
                  <h4 className="text-xs font-bold text-muted-foreground uppercase">{t('recruitment.jobs.form.preview.description')}</h4>
                  <JobTextPreview text={texts[i] ?? ''} lang={lang} />
                  {texts[i + 2]?.trim() ? (
                    <>
                      <h4 className="text-xs font-bold text-muted-foreground uppercase">{t('recruitment.jobs.form.preview.requirements')}</h4>
                      <JobTextPreview text={texts[i + 2] ?? ''} lang={lang} />
                    </>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}
        </Section>

        <Section title={t('recruitment.jobs.form.sections.questions')} single>
          <JobQuestionsField control={control} locked={locked} disabled={off} />
        </Section>

        {formError ? (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-ink">
            <ErrorIcon className="mt-0.5 size-5 shrink-0" />
            {formError}
          </p>
        ) : null}

        <FormActionBar
          status={
            editing && !archived ? (
              <p role="status" className="text-muted-foreground">
                {isDirty ? t('recruitment.jobs.form.unsaved') : t('recruitment.jobs.form.noChanges')}
              </p>
            ) : undefined
          }
        >
          {busy !== null ? (
            // While a save runs, Cancel can't leave mid-request: a real disabled button, not a link.
            <Button type="button" variant="secondary" disabled>
              {t('recruitment.jobs.form.cancel')}
            </Button>
          ) : (
            <Button asChild variant="secondary">
              <Link href={basePath}>{t('recruitment.jobs.form.cancel')}</Link>
            </Button>
          )}
          {archived ? null : isDraft ? (
            <>
              <Button type="submit" variant="secondary" loading={busy === 'draft'} disabled={busy !== null || nothingToSave}>
                {t('recruitment.jobs.form.saveDraft')}
              </Button>
              <Button type="button" variant="primary" loading={busy === 'publish'} disabled={busy !== null} onClick={() => void go('publish')()}>
                {t('recruitment.jobs.form.publish')}
              </Button>
            </>
          ) : (
            <Button type="submit" variant="primary" loading={busy === 'save'} disabled={busy !== null || nothingToSave}>
              {t('recruitment.jobs.form.save')}
            </Button>
          )}
        </FormActionBar>
      </Form>
    </div>
  );

}

/** A picker over records with a "none" item first (whole school, no job title), until a search is typed. */
function withNone(search: ServerOptions, none: { value: string; label: string }, value: string): ServerOptions {
  return {
    ...search,
    options: [none, ...search.options],
    selected: value === NONE ? none : search.selected,
  };
}

/** A description's label: one of the two is needed to publish, so each carries a quieter mark. */
function RequiredOne({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <span aria-hidden="true" className="ms-0.5 text-muted-foreground">
        *
      </span>
    </>
  );
}

function Section({
  title,
  intro,
  aside,
  single = false,
  children,
}: {
  title: string;
  intro?: ReactNode;
  aside?: ReactNode;
  /** One column (the questions), instead of the two-column field grid. */
  single?: boolean;
  children: ReactNode;
}) {
  return (
    <section data-skeleton-block="form-section" className="flex flex-col gap-5 rounded-3xl bg-card p-5 shadow-card md:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="font-display text-lg font-extrabold">{title}</h2>
          {intro ? <p className="text-sm text-muted-foreground">{intro}</p> : null}
        </div>
        {aside}
      </div>
      {single ? children : <div className="grid gap-5 sm:grid-cols-2">{children}</div>}
    </section>
  );
}
