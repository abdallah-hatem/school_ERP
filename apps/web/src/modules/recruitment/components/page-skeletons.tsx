'use client';

import { RecordHistorySkeleton } from '@/core/audit';
import { usePathname, useSearchParams } from 'next/navigation';
import { EmployeePageSkeleton } from '@/modules/hr';
import { PageHeader } from '@/shared/components/layout/page-header';
import { SkeletonProse, SkeletonText } from '@/shared/components/ui/skeleton';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { parseApplicationsQuery } from '../lib/applications-query';
import { RecruitmentI18n } from '../messages';
import { ApplicationShellSkeleton, ApplicationViewSkeleton } from './application-page';
import { ApplicationsTab } from './applications-tab';
import { FactsCard } from './job-details';
import { JobShellSkeleton } from './job-page';

/*
 * The job page's and the application page's loading screens: a first visit draws the header and
 * tabs over the opened tab (`…PageSkeleton`); a tab switch only the tab (the layout's header stays).
 */

/** `/<locale>/recruitment/<jobs|applications>/<id>/…` → the record's address. */
function useRecordHref(): string {
  const parts = (usePathname() ?? '').split('/');
  return parts.slice(0, 5).join('/');
}

function ApplicationsTabBody() {
  const { locale } = useTranslation();
  const params = useSearchParams();
  const jobHref = useRecordHref();
  return (
    <ApplicationsTab
      jobHref={jobHref}
      applicationsHref={`/${locale}/recruitment/applications`}
      jobId={jobHref.split('/')[4] ?? ''}
      query={parseApplicationsQuery(Object.fromEntries(params))}
      rows={undefined}
      total={0}
      counts={undefined}
    />
  );
}

function JobDetailsBody() {
  const { t } = useTranslation();
  const block = (title: string, rows: number) => (
    <FactsCard title={title}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
            <SkeletonText className="text-xs" width="w-20" />
            <SkeletonText className="text-sm" width={i % 2 ? 'w-28' : 'w-40'} />
          </div>
        ))}
      </div>
    </FactsCard>
  );
  return (
    <div aria-busy="true" className="flex flex-col gap-5">
      {block(t('recruitment.jobPage.details.job'), 10)}
      {block(t('recruitment.jobPage.details.texts'), 2)}
      {block(t('recruitment.jobPage.details.questions'), 2)}
      {block(t('recruitment.jobPage.details.record'), 4)}
    </div>
  );
}

function JobHistoryBody() {
  const { t } = useTranslation();
  return <RecordHistorySkeleton description={t('recruitment.jobPage.historyDescription')} />;
}

function ApplicationHistoryBody() {
  const { t } = useTranslation();
  return <RecordHistorySkeleton description={t('recruitment.application.historyDescription')} />;
}

function WithMessages({ children }: { children: React.ReactNode }) {
  const { locale } = useTranslation();
  return <RecruitmentI18n locale={locale}>{children}</RecruitmentI18n>;
}

function JobPage({ children }: { children: React.ReactNode }) {
  const jobHref = useRecordHref();
  return <JobShellSkeleton jobHref={jobHref}>{children}</JobShellSkeleton>;
}

function ApplicationPage({ children }: { children: React.ReactNode }) {
  const applicationHref = useRecordHref();
  return <ApplicationShellSkeleton applicationHref={applicationHref}>{children}</ApplicationShellSkeleton>;
}

/** A job's first load on its Applications tab. */
export function JobApplicationsPageSkeleton() {
  return (
    <WithMessages>
      <JobPage>
        <ApplicationsTabBody />
      </JobPage>
    </WithMessages>
  );
}

/** A job's first load on its Details tab. */
export function JobDetailsPageSkeleton() {
  return (
    <WithMessages>
      <JobPage>
        <JobDetailsBody />
      </JobPage>
    </WithMessages>
  );
}

/** A job's first load on its History tab. */
export function JobHistoryPageSkeleton() {
  return (
    <WithMessages>
      <JobPage>
        <JobHistoryBody />
      </JobPage>
    </WithMessages>
  );
}

/** Switching to a job's Applications tab. */
export function JobApplicationsSkeleton() {
  return (
    <WithMessages>
      <ApplicationsTabBody />
    </WithMessages>
  );
}

/** Switching to a job's Details tab. */
export function JobDetailsSkeleton() {
  return (
    <WithMessages>
      <JobDetailsBody />
    </WithMessages>
  );
}

/** Switching to a job's History tab. */
export function JobHistorySkeleton() {
  return (
    <WithMessages>
      <JobHistoryBody />
    </WithMessages>
  );
}

/** An application's first load. */
export function ApplicationPageSkeleton() {
  return (
    <WithMessages>
      <ApplicationPage>
        <ApplicationViewSkeleton />
      </ApplicationPage>
    </WithMessages>
  );
}

/** An application's History opened directly. */
export function ApplicationHistoryPageSkeleton() {
  return (
    <WithMessages>
      <ApplicationPage>
        <ApplicationHistoryBody />
      </ApplicationPage>
    </WithMessages>
  );
}

/** Switching to an application's tab. */
export function ApplicationSkeleton() {
  return (
    <WithMessages>
      <ApplicationViewSkeleton />
    </WithMessages>
  );
}

/** Switching to an application's History tab. */
export function ApplicationHistorySkeleton() {
  return (
    <WithMessages>
      <ApplicationHistoryBody />
    </WithMessages>
  );
}

/**
 * Create employee record while it loads (plan T12): HR's Add employee form skeleton under this
 * page's header — its title, the "From APP-0012 · name" line as bars — with the hire-date note the
 * loaded form adds. `contractExtra`: the signed-contract part, as the route places it on the form.
 */
export function ApplicationEmployeePageSkeleton({ contractExtra }: { contractExtra?: React.ReactNode }) {
  return (
    <WithMessages>
      <ApplicationEmployeeBody contractExtra={contractExtra} />
    </WithMessages>
  );
}

// The skeleton check's own application, job and applicant: the bars are as wide as what loads.
const SKELETON_REFERENCE = 'APP-0012';
const SKELETON_JOB = { en: 'Skeleton hire job', ar: 'وظيفة تعيين الهيكل' } as const;
const SKELETON_APPLICANT = 'Mona Ahmed Hassan';

function ApplicationEmployeeBody({ contractExtra }: { contractExtra?: React.ReactNode }) {
  const { t, locale } = useTranslation();
  const title = t('recruitment.application.employee.formTitle');
  return (
    <EmployeePageSkeleton
      contractExtra={contractExtra}
      fieldHints={{ hireDate: t('recruitment.application.employee.hireDateHint') }}
      header={
        <PageHeader
          title={<SkeletonProse>{title}</SkeletonProse>}
          description={
            <SkeletonProse>
              {/* An applicant's name as typed on the website, in either script (the skeleton check's applicant). */}
              {t('recruitment.application.employee.formDescription', { reference: SKELETON_REFERENCE, name: SKELETON_APPLICANT })}
            </SkeletonProse>
          }
          breadcrumbs={[
            { label: t('recruitment.title') },
            { label: t('recruitment.jobs.title'), href: `/${locale}/recruitment/jobs` },
            // The job and the application as bars, not blanks.
            { label: <SkeletonProse>{SKELETON_JOB[locale]}</SkeletonProse> },
            {
              label: (
                <bdi dir="ltr">
                  <SkeletonProse>{SKELETON_REFERENCE}</SkeletonProse>
                </bdi>
              ),
            },
            { label: title },
          ]}
          breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        />
      }
    />
  );
}
