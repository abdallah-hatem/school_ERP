'use client';

import { JobStatus, type IsoDate, type Job, type PermissionKey } from '@school-erp/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { useCan } from '@/core/auth';
import { callApi } from '@/lib/callApi';
import { PageHeader } from '@/shared/components/layout/page-header';
import { activeRecordTab, RecordTabs, type RecordTab } from '@/shared/components/layout/record-tabs';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { ContractEndIcon, EditIcon, InfoIcon } from '@/shared/components/ui/icons';
import { Skeleton, SkeletonButton, SkeletonPill, SkeletonProse } from '@/shared/components/ui/skeleton';
import { formatCount, formatDate, formatDateTime } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { CLOSE_JOB } from '../apis';
import { daysUntil, jobErrorText, jobTitle } from '../lib/job-text';
import { JobActions } from './job-actions';
import { JobStatusPill, StaleNotice } from './job-bits';

/**
 * The job page's sections: each a route under `/recruitment/jobs/[id]` (`''` = Applications), inside
 * the `(job)` route group whose layout draws the header, notices and these tabs once. Each tab shows
 * only to whoever may read what it shows.
 */
export const JOB_TABS: readonly { key: string; labelKey: string; segment: string; permission?: readonly PermissionKey[] }[] = [
  { key: 'applications', labelKey: 'recruitment.jobPage.tabs.applications', segment: '', permission: ['recruitment.applications.view'] },
  { key: 'details', labelKey: 'recruitment.jobPage.tabs.details', segment: 'details' },
  { key: 'history', labelKey: 'recruitment.jobPage.tabs.history', segment: 'history', permission: ['core.audit.view'] },
];

/** The section tabs under the header (also drawn by the route skeletons). */
export function JobTabs({ jobHref }: { jobHref: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const tabs: RecordTab[] = JOB_TABS.filter((tab) => !tab.permission || can(tab.permission)).map((tab) => ({
    key: tab.key,
    label: t(tab.labelKey),
    segment: tab.segment,
  }));
  const active = activeRecordTab(usePathname() ?? '', jobHref, tabs);
  return <RecordTabs label={t('recruitment.jobPage.tabs.label')} recordHref={jobHref} tabs={tabs} active={active} />;
}

/** The line under the title: where the job stands now (not live, accepting until …, closed on …). */
function stateLine(job: Job, today: IsoDate, i18n: { t: (k: string, v?: Record<string, string | number>) => string; locale: 'en' | 'ar' }): string {
  const { t, locale } = i18n;
  switch (job.status) {
    case JobStatus.DRAFT:
      return t('recruitment.jobPage.state.draft');
    case JobStatus.OPEN:
      if (!job.deadline) return t('recruitment.jobPage.state.openEnded');
      return daysUntil(job.deadline, today) < 0
        ? t('recruitment.jobPage.state.openPassed', { date: formatDate(job.deadline, locale) })
        : t('recruitment.jobPage.state.openUntil', { date: formatDate(job.deadline, locale) });
    case JobStatus.CLOSED:
      return job.closedAt ? t('recruitment.jobPage.state.closed', { when: formatDateTime(job.closedAt, locale) }) : t('recruitment.jobStatus.CLOSED');
    case JobStatus.ARCHIVED:
      return job.archivedAt ? t('recruitment.jobPage.state.archived', { when: formatDateTime(job.archivedAt, locale) }) : t('recruitment.jobStatus.ARCHIVED');
  }
}

/**
 * A job's page around its tabs (plan T11): the title, the status pill and where the job stands, the
 * job's actions (T10's, with Reject the remaining N), the "all openings are filled" hint with Close
 * job on an Open job, the stale notice with Reload, and the tabs. The route's layout renders it once,
 * so it stays mounted while the tabs change.
 */
export function JobShell({ job, basePath, today, children }: { job: Job; basePath: string; today: IsoDate; children: ReactNode }) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const can = useCan();
  const [pending, startTransition] = useTransition();
  const [stale, setStale] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const title = jobTitle(job, { t, locale });
  const jobHref = `${basePath}/${job.id}`;
  const manage = can(['recruitment.jobs.view', 'recruitment.jobs.manage']);

  function reload() {
    startTransition(() => {
      router.refresh();
      setStale(null);
    });
  }

  async function closeJob(): Promise<boolean> {
    const res = await callApi(CLOSE_JOB(job.id), {
      showErrorToast: false,
      showSuccessToast: true,
      successMessage: t('recruitment.jobs.done.close', { title }),
    });
    if (res.unauthorized) return false;
    if (res.success) {
      router.refresh();
      return true;
    }
    setClosing(false);
    // Stale (someone closed or archived it meanwhile) or any other refusal: said in the notice, with Reload.
    setStale(jobErrorText(res, { t, has, locale }));
    return false;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={title}
        status={<JobStatusPill status={job.status} />}
        description={stateLine(job, today, { t, locale })}
        breadcrumbs={[{ label: t('recruitment.title') }, { label: t('recruitment.jobs.title'), href: basePath }, { label: title }]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        actions={
          manage ? (
            <>
              {job.status !== JobStatus.ARCHIVED ? (
                <Button asChild variant="secondary">
                  <Link href={`${jobHref}/edit`}>
                    <EditIcon />
                    {t('recruitment.jobPage.edit')}
                  </Link>
                </Button>
              ) : null}
              <JobActions job={job} today={today} basePath={basePath} onStale={setStale} label={t('recruitment.jobPage.actions')} />
            </>
          ) : undefined
        }
      />

      {stale ? <StaleNotice message={stale} onReload={reload} onDismiss={() => setStale(null)} reloading={pending} /> : null}

      {job.openingsFilled && job.status === JobStatus.OPEN ? (
        <section
          data-testid="openings-filled"
          className="flex flex-col gap-3 rounded-2xl border border-info bg-info-soft px-4 py-3 text-info-ink sm:flex-row sm:items-center"
        >
          <InfoIcon className="size-5 shrink-0" />
          <p className="min-w-0 flex-1 text-sm font-semibold">{t('recruitment.jobPage.openingsFilled', { count: formatCount(job.openings) })}</p>
          {manage ? (
            <Button variant="secondary" size="sm" className="cursor-pointer" onClick={() => setClosing(true)}>
              <ContractEndIcon />
              {t('recruitment.jobPage.closeJob')}
            </Button>
          ) : null}
        </section>
      ) : null}

      <JobTabs jobHref={jobHref} />
      {children}

      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title={t('recruitment.jobs.confirm.closeTitle', { title })}
        description={t('recruitment.jobs.confirm.closeBody')}
        confirmLabel={t('recruitment.jobs.confirm.close')}
        onConfirm={closeJob}
      />
    </div>
  );
}

/** A sample job title: only its width shows, under the skeleton's shimmer. */
const SKELETON_TITLE = { en: 'Maths teacher', ar: 'معلم رياضيات' } as const;

/**
 * The job page's header and tabs while the job loads, over the opened tab's skeleton: a typical
 * title, the pill and the line under it as bars, and — for a manager — Edit and the ⋯.
 */
export function JobShellSkeleton({ jobHref, children }: { jobHref: string; children: ReactNode }) {
  const { t, locale } = useTranslation();
  const can = useCan();
  const basePath = `/${locale}/recruitment/jobs`;
  const manage = can(['recruitment.jobs.view', 'recruitment.jobs.manage']);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={<SkeletonProse>{SKELETON_TITLE[locale]}</SkeletonProse>}
        status={<SkeletonPill>{t('recruitment.jobStatus.OPEN')}</SkeletonPill>}
        description={<SkeletonProse>{t('recruitment.jobPage.state.openUntil', { date: formatDate('2027-01-31', locale) })}</SkeletonProse>}
        breadcrumbs={[{ label: t('recruitment.title') }, { label: t('recruitment.jobs.title'), href: basePath }, { label: ' ' }]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        actions={
          manage ? (
            <>
              <SkeletonButton>
                <EditIcon />
                {t('recruitment.jobPage.edit')}
              </SkeletonButton>
              <Skeleton className="size-11 rounded-lg pointer-fine:size-9" />
            </>
          ) : undefined
        }
      />
      <JobTabs jobHref={jobHref} />
      {children}
    </div>
  );
}
