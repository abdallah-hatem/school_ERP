'use client';

import { JobStatus, type IsoDate, type JobListItem } from '@school-erp/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useCan } from '@/core/auth';
import { DataTable, type DataTableColumn } from '@/shared/components/data-table/data-table';
import type { PaginationState } from '@/shared/components/data-table/pagination';
import { rowActionsColumn } from '@/shared/components/data-table/row-actions';
import { StageIcon } from '@/shared/components/ui/icons';
import { SkeletonPill, SkeletonText } from '@/shared/components/ui/skeleton';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { localName } from '@/shared/lib/i18n';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { jobTitle } from '../lib/job-text';
import { JobActions } from './job-actions';
import { ApplicationsCell, ApplicationsCellSkeleton, DeadlineCell, DeadlineCellSkeleton, JobStatusPill } from './job-bits';

/**
 * The jobs list as the shared table (cards below 960px): the job (title and department), its
 * status pill, its stage, the deadline with days left, the applications and the row's ⋯.
 */
export function JobsTable({
  basePath,
  rows,
  today,
  refreshing,
  error,
  onRetry,
  retrying,
  empty,
  pagination,
  toolbar,
  onStale,
}: {
  basePath: string;
  /** `undefined` while the first page loads: skeleton rows of the same shape. */
  rows: JobListItem[] | undefined;
  today: IsoDate;
  refreshing?: boolean;
  error?: boolean;
  onRetry?: () => void;
  retrying?: boolean;
  empty: ReactNode;
  pagination: PaginationState;
  toolbar?: ReactNode;
  onStale: (message: string) => void;
}) {
  const { t, locale } = useTranslation();
  const manage = useCan()(['recruitment.jobs.view', 'recruitment.jobs.manage']);

  const columns: DataTableColumn<JobListItem>[] = [
    {
      id: 'job',
      header: t('recruitment.jobs.columns.job'),
      card: 'title',
      className: 'min-w-60 whitespace-normal',
      skeleton: (
        <span className="flex flex-col gap-0.5">
          <SkeletonText className="font-bold" width="w-40" />
          <SkeletonText className="text-xs" width="w-24" />
        </span>
      ),
      cell: (job) => {
        const title = jobTitle(job, { t, locale });
        // The job page (its applications) comes with T11; until then the title opens the form.
        const editable = manage && job.status !== JobStatus.ARCHIVED;
        return (
          <span className="flex min-w-0 flex-col gap-0.5">
            {editable ? (
              <Link
                href={`${basePath}/${job.id}/edit`}
                className="tap-target cursor-pointer rounded-sm font-bold break-words decoration-2 underline-offset-3 hover:text-primary hover:underline"
              >
                {title}
              </Link>
            ) : (
              <span className="font-bold break-words">{title}</span>
            )}
            <span className="text-xs text-muted-foreground">{job.department ? localName(job.department, locale) : '—'}</span>
          </span>
        );
      },
    },
    {
      id: 'status',
      header: t('recruitment.jobs.columns.status'),
      card: 'status',
      className: 'w-32',
      skeleton: <SkeletonPill />,
      cell: (job) => <JobStatusPill status={job.status} />,
    },
    {
      id: 'stage',
      header: t('recruitment.jobs.columns.stage'),
      className: 'w-40 whitespace-normal',
      skeleton: <SkeletonPill icon />,
      // No stage: the whole school (only those who see every stage see the job).
      cell: (job) => (
        <StatusPill tone="neutral" icon={StageIcon}>
          {job.stage ? localName(job.stage, locale) : t('recruitment.jobs.wholeSchool')}
        </StatusPill>
      ),
    },
    {
      id: 'deadline',
      header: t('recruitment.jobs.columns.deadline'),
      className: 'w-40',
      skeleton: <DeadlineCellSkeleton />,
      cell: (job) => <DeadlineCell job={job} today={today} />,
    },
    {
      id: 'applications',
      header: t('recruitment.jobs.columns.applications'),
      className: 'w-40',
      skeleton: <ApplicationsCellSkeleton />,
      cell: (job) => <ApplicationsCell counts={job.applications} />,
    },
    ...(manage
      ? [
          rowActionsColumn<JobListItem>(t('recruitment.jobs.columns.actions'), (job) => (
            <JobActions job={job} today={today} basePath={basePath} onStale={onStale} />
          )),
        ]
      : []),
  ];

  return (
    <DataTable
      label={t('recruitment.jobs.list.label')}
      columns={columns}
      rows={rows}
      loading={rows === undefined}
      getRowId={(job) => job.id}
      refreshing={refreshing}
      error={error}
      onRetry={onRetry}
      retrying={retrying}
      empty={empty}
      pagination={pagination}
      toolbar={toolbar}
      cardHeightsVary
      cardsBelow={960}
    />
  );
}
