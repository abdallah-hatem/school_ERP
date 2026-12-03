'use client';

import { JOB_STATUSES, PAGINATION, type IsoDate, type JobListItem, type JobListSort, type JobStatus, type ListItem } from '@school-erp/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Can, useCan } from '@/core/auth';
import { ClearFilters, FilterSelect, SearchInput } from '@/shared/components/form/filter-controls';
import { EmptyState } from '@/shared/components/layout/empty-state';
import { PageHeader } from '@/shared/components/layout/page-header';
import { Button } from '@/shared/components/ui/button';
import { AddIcon, RecruitmentModuleIcon, SearchIcon } from '@/shared/components/ui/icons';
import { SkeletonText } from '@/shared/components/ui/skeleton';
import { formatCount } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_DEPARTMENTS, GET_STAGES } from '../apis';
import { activeFilterCount, jobsQueryString, shownSort, sortOptionsFor, type JobsListQuery } from '../lib/list-query';
import { useListItemOptions } from '../lib/list-item-options';
import { StaleNotice } from './job-bits';
import { JobsTable } from './jobs-table';

const SEARCH_DEBOUNCE_MS = 300;

export interface JobsListProps {
  /** `/en/recruitment/jobs`. */
  basePath: string;
  query: JobsListQuery;
  /** The school's today (`YYYY-MM-DD`, Cairo): days left to each deadline. */
  today: IsoDate;
  /** `undefined` on first load (the route's skeleton): skeleton rows, controls disabled. */
  rows: JobListItem[] | undefined;
  total: number;
  error?: boolean;
  /** The stage and department the filters name (hidden ones too), before the pickers' first answer. */
  selectedStage?: ListItem | null;
  selectedDepartment?: ListItem | null;
}

/**
 * Recruitment → Jobs (plan T10): every job the viewer's scope reaches — drafts, open, closed and
 * archived — paged, searched and filtered by the API (status, stage, department), with Clear
 * filters. Each row carries its status pill, its deadline with the days left (red at 7 or fewer)
 * and the actions its status allows. A stale action (someone changed the job since this page
 * loaded) shows who and when, with Reload.
 */
export function JobsList({ basePath, query, today, rows, total, error = false, selectedStage = null, selectedDepartment = null }: JobsListProps) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const can = useCan();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(query.search ?? '');
  // Back and Forward change the URL's search: the box follows it (adjusted while rendering, not in
  // an effect). Typing doesn't, until the debounced URL update lands.
  const [urlSearch, setUrlSearch] = useState(query.search);
  if (urlSearch !== query.search) {
    setUrlSearch(query.search);
    setSearch(query.search ?? '');
  }
  const [stale, setStale] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loading = rows === undefined;

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    },
    [],
  );

  // Every list control updates the URL in place: no scroll to top, the rows dim while it loads.
  function go(next: JobsListQuery) {
    startTransition(() => router.push(`${basePath}${jobsQueryString(next)}`, { scroll: false }));
  }

  function onSearchChange(text: string) {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => go({ ...query, search: text.trim() || undefined, page: PAGINATION.defaultPage }), SEARCH_DEBOUNCE_MS);
  }

  /** Search, every filter and the page, in one URL update; the order is kept (it isn't a filter). */
  function clearFilters() {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setSearch('');
    go({ page: PAGINATION.defaultPage, limit: query.limit, sort: query.sort });
  }

  function reload() {
    startTransition(() => {
      router.refresh();
      setStale(null);
    });
  }

  const filterCount = activeFilterCount(query);
  // The filters' lists are core's and HR's: each shows only to whoever may read that list.
  const seesStages = can('core.stages.view');
  const seesDepartments = can('hr.lists.view');
  const stageOptions = useListItemOptions(GET_STAGES, locale, { includeHidden: true, selected: selectedStage });
  const departmentOptions = useListItemOptions(GET_DEPARTMENTS, locale, { includeHidden: true, selected: selectedDepartment });

  const addButton = (
    <Can permission={['recruitment.jobs.view', 'recruitment.jobs.manage']}>
      <Button asChild variant="primary">
        <Link href={`${basePath}/new`}>
          <AddIcon />
          {t('recruitment.jobs.add')}
        </Link>
      </Button>
    </Can>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('recruitment.jobs.title')}
        description={t('recruitment.jobs.description')}
        breadcrumbs={[{ label: t('recruitment.title') }, { label: t('recruitment.jobs.title') }]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        actions={addButton}
      />

      {stale ? <StaleNotice message={stale} onReload={reload} onDismiss={() => setStale(null)} reloading={pending} /> : null}

      <JobsTable
        basePath={basePath}
        rows={rows}
        today={today}
        refreshing={pending}
        error={error}
        retrying={pending && error}
        onRetry={() => startTransition(() => router.refresh())}
        onStale={setStale}
        empty={
          filterCount > 0 ? (
            <EmptyState
              icon={SearchIcon}
              title={t('recruitment.jobs.list.noResultsTitle')}
              description={t('recruitment.jobs.list.noResultsBody')}
              action={<ClearFilters placement="empty" count={filterCount} onClear={clearFilters} />}
            />
          ) : (
            <EmptyState
              icon={RecruitmentModuleIcon}
              title={t('recruitment.jobs.list.emptyTitle')}
              description={t('recruitment.jobs.list.emptyBody')}
              action={addButton}
            />
          )
        }
        pagination={{ page: query.page, limit: query.limit, total, onPageChange: (page) => go({ ...query, page }) }}
        toolbar={
          <div className="flex w-full flex-col gap-3">
            <div role="search" className="flex w-full flex-wrap items-center gap-2.5">
              <SearchInput
                aria-label={t('recruitment.jobs.list.searchLabel')}
                placeholder={t('recruitment.jobs.list.searchPlaceholder')}
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                disabled={loading}
                loading={pending}
              />
              <FilterSelect
                label={t('recruitment.jobs.list.status')}
                allLabel={t('recruitment.jobs.list.allStatuses')}
                value={query.status}
                options={JOB_STATUSES.map((s) => ({ value: s, label: t(`recruitment.jobStatus.${s}`) }))}
                onChange={(v) => go({ ...query, status: v as JobStatus | undefined, page: PAGINATION.defaultPage })}
                disabled={loading}
              />
              {seesStages ? (
                <FilterSelect
                  label={t('recruitment.jobs.list.stage')}
                  allLabel={t('recruitment.jobs.list.allStages')}
                  value={query.stageId}
                  server={stageOptions}
                  onChange={(v) => go({ ...query, stageId: v, page: PAGINATION.defaultPage })}
                  disabled={loading}
                />
              ) : null}
              {seesDepartments ? (
                <FilterSelect
                  label={t('recruitment.jobs.list.department')}
                  allLabel={t('recruitment.jobs.list.allDepartments')}
                  value={query.departmentId}
                  server={departmentOptions}
                  onChange={(v) => go({ ...query, departmentId: v, page: PAGINATION.defaultPage })}
                  disabled={loading}
                />
              ) : null}
            </div>
            <div className="flex min-h-9 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
              {loading ? (
                <SkeletonText width="w-20" />
              ) : (
                <span data-testid="jobs-count" aria-live="polite" className="tabular">
                  {t('recruitment.jobs.list.count', { count: formatCount(total) })}
                </span>
              )}
              <div className="ms-auto flex flex-wrap items-center gap-2.5">
                <ClearFilters count={filterCount} onClear={clearFilters} disabled={loading || pending} />
                {/* The order (the API's `sort`, in the URL); newest first unless chosen. */}
                <FilterSelect
                  label={t('recruitment.jobs.list.sort')}
                  allLabel={t('recruitment.jobs.list.sorts.newest')}
                  value={shownSort(query.sort, locale) === 'newest' ? undefined : shownSort(query.sort, locale)}
                  options={sortOptionsFor(locale)
                    .filter((s) => s !== 'newest')
                    .map((s) => ({ value: s, label: t(`recruitment.jobs.list.sorts.${s.startsWith('title') ? 'title' : s}`) }))}
                  onChange={(v) => go({ ...query, sort: v as JobListSort | undefined, page: PAGINATION.defaultPage })}
                  disabled={loading}
                />
              </div>
            </div>
          </div>
        }
      />
    </div>
  );
}
