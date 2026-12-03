'use client';

import { schoolDayOf } from '@school-erp/shared';
import { usePathname, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/shared/components/layout/page-header';
import { SkeletonMask, SkeletonPill, SkeletonProse } from '@/shared/components/ui/skeleton';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { parseJobsQuery } from '../lib/list-query';
import { RecruitmentI18n } from '../messages';
import { JobForm } from './job-form';
import { JobsList } from './jobs-list';

/**
 * The jobs list's first load: the screen itself with no data — the header and its New job button,
 * the search and filters, the count, skeleton rows and the pagination — so nothing moves when the
 * page arrives.
 */
export function JobsSkeleton() {
  const { locale } = useTranslation();
  const params = useSearchParams();
  return (
    <RecruitmentI18n locale={locale}>
      <JobsList
        basePath={`/${locale}/recruitment/jobs`}
        query={parseJobsQuery(Object.fromEntries(params))}
        today={schoolDayOf(new Date())}
        rows={undefined}
        total={0}
      />
    </RecruitmentI18n>
  );
}

/** New job and Edit job while they load: the real form, masked, under a header without the job's title. */
export function JobFormSkeleton() {
  const { locale } = useTranslation();
  return (
    <RecruitmentI18n locale={locale}>
      <MaskedForm />
    </RecruitmentI18n>
  );
}

function MaskedForm() {
  const { t, locale } = useTranslation();
  const basePath = `/${locale}/recruitment/jobs`;
  const editing = usePathname()?.endsWith('/edit') ?? false;
  const title = editing ? t('recruitment.jobs.form.editTitle') : t('recruitment.jobs.form.newTitle');
  return (
    <SkeletonMask>
      <JobForm
        basePath={basePath}
        today={schoolDayOf(new Date())}
        editing={editing}
        header={
          <PageHeader
            title={title}
            // Editing: the job's status pill beside the title, as the loaded header has.
            status={editing ? <SkeletonPill>{t('recruitment.jobStatus.DRAFT')}</SkeletonPill> : undefined}
            description={<SkeletonProse>{editing ? 'Xxxxx xxxxxxx' : t('recruitment.jobs.form.newDescription')}</SkeletonProse>}
            breadcrumbs={[{ label: t('recruitment.title') }, { label: t('recruitment.jobs.title'), href: basePath }, { label: title }]}
            breadcrumbsLabel={t('ui.shell.breadcrumbs')}
          />
        }
      />
    </SkeletonMask>
  );
}
