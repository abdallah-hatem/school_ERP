'use client';

import type { Job } from '@school-erp/shared';
import type { ReactNode } from 'react';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { formatCount, formatDate, formatDateTime } from '@/shared/lib/format';
import { localName } from '@/shared/lib/i18n';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { JobTextPreview } from './job-bits';

/** A card of facts, one per box: its label over its value (the profile's details look). */
/**
 * A card of facts. Its skeleton check compares its width only (its height follows the data), or —
 * `measure="tight"`, for a card whose skeleton draws exactly what loads (an application's stage
 * card) — its height too, within ±4px.
 */
export function FactsCard({
  title,
  className,
  children,
  testId,
  measure = 'width',
}: {
  title: string;
  className?: string;
  children: ReactNode;
  testId?: string;
  measure?: 'width' | 'tight';
}) {
  return (
    <section data-skeleton-block="details-card" data-skeleton-measure={measure} data-testid={testId} className={cn('flex flex-col gap-4 rounded-3xl bg-card p-5 shadow-card md:p-6', className)}>
      <h2 className="font-display text-lg font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</dl>;
}

export function Fact({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5', wide && 'sm:col-span-2')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm font-semibold break-words">{children}</dd>
    </div>
  );
}

/** The two languages a job is written in, English first. */
const LANGS = ['en', 'ar'] as const;

/**
 * A job's Details tab (plan T11): everything the job says, as the form has it — its fields, both
 * languages' description and requirements as the website shows them, its questions (locked once it
 * has applications), and who created, edited and last changed its status. Read only: Edit is in
 * the header.
 */
export function JobDetails({ job }: { job: Job }) {
  const { t, locale } = useTranslation();
  const none = t('recruitment.jobPage.details.none');
  const by = (name: string | null) => name ?? t('recruitment.jobPage.details.system');
  const text = (value: string | null, lang: 'en' | 'ar') =>
    value?.trim() ? <JobTextPreview text={value} lang={lang} /> : <p className="text-sm text-muted-foreground">{t('recruitment.jobPage.details.noText')}</p>;
  return (
    <div className="flex flex-col gap-5">
      <FactsCard title={t('recruitment.jobPage.details.job')}>
        <Facts>
          <Fact label={t('recruitment.jobs.form.fields.titleEn')}>
            <bdi lang="en">{job.titleEn || none}</bdi>
          </Fact>
          <Fact label={t('recruitment.jobs.form.fields.titleAr')}>
            <bdi lang="ar">{job.titleAr || none}</bdi>
          </Fact>
          <Fact label={t('recruitment.jobs.form.fields.department')}>{job.department ? localName(job.department, locale) : none}</Fact>
          <Fact label={t('recruitment.jobs.form.fields.stage')}>
            {job.stage
              ? localName(job.stage, locale)
              : job.otherStages.length > 0
                ? t('recruitment.jobs.noMainStage')
                : t('recruitment.jobs.wholeSchool')}
          </Fact>
          <Fact label={t('recruitment.jobs.form.fields.otherStages')}>
            {job.otherStages.length > 0 ? job.otherStages.map((s) => localName(s, locale)).join(' · ') : none}
          </Fact>
          <Fact label={t('recruitment.jobs.form.fields.jobTitle')}>{job.jobTitle ? localName(job.jobTitle, locale) : none}</Fact>
          <Fact label={t('recruitment.jobs.form.fields.employmentType')}>
            {job.employmentType ? t(`common.enums.workSystem.${job.employmentType}`) : none}
          </Fact>
          <Fact label={t('recruitment.jobs.form.fields.openings')}>{t('recruitment.counts.openings', { count: formatCount(job.openings) })}</Fact>
          <Fact label={t('recruitment.jobs.form.fields.deadline')}>
            {job.deadline ? formatDate(job.deadline, locale) : t('recruitment.jobs.deadline.noneSub')}
          </Fact>
          <Fact label={t('recruitment.jobPage.details.publicId')}>
            <bdi dir="ltr" className="tabular">
              {job.publicId}
            </bdi>
          </Fact>
          {job.closedHow ? <Fact label={t('recruitment.jobs.columns.status')}>{t(`recruitment.closedHow.${job.closedHow}`)}</Fact> : null}
        </Facts>
      </FactsCard>

      <FactsCard title={t('recruitment.jobPage.details.texts')}>
        <div className="grid gap-4 lg:grid-cols-2">
          {LANGS.map((lang) => (
            <div key={lang} className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted px-4 py-3.5">
              <h3 className="text-sm font-bold text-muted-foreground">
                {t(lang === 'en' ? 'recruitment.jobPage.details.inEnglish' : 'recruitment.jobPage.details.inArabic')}
              </h3>
              <div className="flex flex-col gap-1">
                <h4 className="text-xs text-muted-foreground">{t('recruitment.jobPage.details.description')}</h4>
                {text(lang === 'en' ? job.descriptionEn : job.descriptionAr, lang)}
              </div>
              <div className="flex flex-col gap-1">
                <h4 className="text-xs text-muted-foreground">{t('recruitment.jobPage.details.requirements')}</h4>
                {text(lang === 'en' ? job.requirementsEn : job.requirementsAr, lang)}
              </div>
            </div>
          ))}
        </div>
      </FactsCard>

      <FactsCard title={t('recruitment.jobPage.details.questions')}>
        {job.questionsLocked ? (
          <StatusPill tone="warning" className="self-start">
            {t('recruitment.jobPage.details.locked')}
          </StatusPill>
        ) : null}
        {job.questions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('recruitment.jobPage.details.noQuestions')}</p>
        ) : (
          <ol className="flex flex-col gap-2.5">
            {job.questions.map((q, i) => (
              <li key={q.id} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
                <span className="text-xs text-muted-foreground">{t('recruitment.jobs.form.questions.item', { number: i + 1 })}</span>
                <span className="text-sm font-semibold break-words">{locale === 'ar' ? q.labelAr || q.labelEn : q.labelEn || q.labelAr}</span>
                <span className="text-xs text-muted-foreground">
                  {t(`recruitment.questionType.${q.type}`)} ·{' '}
                  {t(q.required ? 'recruitment.jobPage.details.required' : 'recruitment.jobPage.details.optional')}
                </span>
              </li>
            ))}
          </ol>
        )}
      </FactsCard>

      <FactsCard title={t('recruitment.jobPage.details.record')}>
        <Facts>
          <Fact label={t('recruitment.jobPage.details.createdBy')}>
            {t('recruitment.jobPage.details.byAt', { name: by(job.createdBy), when: formatDateTime(job.createdAt, locale) })}
          </Fact>
          <Fact label={t('recruitment.jobPage.details.updatedBy')}>
            {t('recruitment.jobPage.details.byAt', { name: by(job.updatedBy), when: formatDateTime(job.updatedAt, locale) })}
          </Fact>
          <Fact label={t('recruitment.jobPage.details.publishedAt')}>{job.publishedAt ? formatDateTime(job.publishedAt, locale) : none}</Fact>
          <Fact label={t('recruitment.jobPage.details.lastStatusChange')}>
            {job.statusChange ? t('recruitment.jobPage.details.byAt', { name: by(job.statusChange.by), when: formatDateTime(job.statusChange.at, locale) }) : none}
          </Fact>
        </Facts>
      </FactsCard>
    </div>
  );
}
