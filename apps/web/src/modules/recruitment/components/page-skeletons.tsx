'use client';

import { RecordHistorySkeleton } from '@/core/audit';
import { usePathname, useSearchParams } from 'next/navigation';
import { SkeletonText } from '@/shared/components/ui/skeleton';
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
      {block(t('recruitment.jobPage.details.job'), 8)}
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
