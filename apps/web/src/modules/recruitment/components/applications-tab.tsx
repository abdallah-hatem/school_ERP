'use client';

import {
  APPLICATION_STAGES,
  IN_PROGRESS_STAGES,
  PAGINATION,
  type ApplicationListItem,
  type ApplicationStage,
  type ApplicationStageCounts,
  type Uuid,
} from '@school-erp/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { callApi } from '@/lib/callApi';
import { useCan } from '@/core/auth';
import { DataTable, type DataTableColumn } from '@/shared/components/data-table/data-table';
import { ClearFilters, SearchInput } from '@/shared/components/form/filter-controls';
import { EmptyState } from '@/shared/components/layout/empty-state';
import { Button } from '@/shared/components/ui/button';
import { Checkbox } from '@/shared/components/ui/checkbox';
import { CloseIcon, RecruitmentModuleIcon, SearchIcon } from '@/shared/components/ui/icons';
import { Skeleton, SkeletonPill, SkeletonText } from '@/shared/components/ui/skeleton';
import { formatCount } from '@/shared/lib/format';
import { TAB_HOVER_FADE } from '@/shared/lib/tab-motion';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_SELECTABLE_APPLICATIONS } from '../apis';
import { applicationsQueryString, type ApplicationsQuery } from '../lib/applications-query';
import { BULK_REJECT_MAX, isRejectable } from '../lib/application-text';
import { roundLine } from '../lib/round-text';
import { CvLink, dayOf, RatingText, StagePill, TwoLineSkeleton } from './application-bits';
import { BulkRejectDialog } from './bulk-reject-dialog';
import { StaleNotice } from './job-bits';

const SEARCH_DEBOUNCE_MS = 300;

type Ticked = { id: Uuid; fromStage: ApplicationStage; reference: string };

/**
 * The ticks of one stage and search (`scope`). `matched` is set when "Select all N matching" found
 * more than a bulk reject takes: the selection is then that many (greyed with the reason), not the map.
 */
type Selection = { scope: string; map: Map<Uuid, Ticked>; matched: number | null };

const ticked = (row: { id: Uuid; stage: ApplicationStage; reference: string }): Ticked => ({ id: row.id, fromStage: row.stage, reference: row.reference });

/**
 * The ticked rows brought up to date with a fresh page: a row that moved keeps its tick with its new
 * stage, one no longer in progress loses it. The same map when nothing changed.
 */
function reconcile(map: Map<Uuid, Ticked>, rows: readonly ApplicationListItem[]): Map<Uuid, Ticked> {
  let next: Map<Uuid, Ticked> | null = null;
  for (const row of rows) {
    const tick = map.get(row.id);
    if (!tick) continue;
    if (!isRejectable(row)) (next ??= new Map(map)).delete(row.id);
    else if (tick.fromStage !== row.stage) (next ??= new Map(map)).set(row.id, ticked(row));
  }
  return next ?? map;
}

export interface ApplicationsTabProps {
  /** `/en/recruitment/jobs/<id>`: this tab's own address. */
  jobHref: string;
  /** `/en/recruitment/applications`: each row opens its application there. */
  applicationsHref: string;
  jobId: Uuid;
  query: ApplicationsQuery;
  /** `undefined` on first load (the route's skeleton): skeleton rows and tabs, controls disabled. */
  rows: ApplicationListItem[] | undefined;
  total: number;
  /** The count in each stage over the whole search (the API's, never counted here). */
  counts: ApplicationStageCounts | undefined;
  /** The job is archived: read-only, nothing to tick. */
  archived?: boolean;
  error?: boolean;
}

/**
 * A job's Applications tab (plan T11; spec → F3): stage tabs with the API's counts, the server-paged
 * table (reference, name, email or phone searched by the API), and — for `…applications.manage` on a
 * job that isn't archived — tick boxes on the applications in progress and **Reject selected** (G-5):
 * ticks stay across pages of the same stage and search; more than 200 greys the button with the
 * reason (never sent); the dialog asks one reason (Other needs a note) and names the references a
 * refusal gives. Each row shows its CV, opened through the files route.
 */
export function ApplicationsTab({ jobHref, applicationsHref, jobId, query, rows, total, counts, archived = false, error = false }: ApplicationsTabProps) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const can = useCan();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(query.search ?? '');
  const [urlSearch, setUrlSearch] = useState(query.search);
  if (urlSearch !== query.search) {
    setUrlSearch(query.search);
    setSearch(query.search ?? '');
  }
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loading = rows === undefined;
  const manage = !archived && can(['recruitment.applications.view', 'recruitment.applications.manage']);

  // The ticks belong to one stage and one search: another of either starts empty, and so does coming
  // back to one; pages keep them. A fresh page updates the ticked rows' stages (or drops them).
  const scope = `${query.stage ?? ''}|${query.search ?? ''}`;
  const [selection, setSelection] = useState<Selection>({ scope, map: new Map(), matched: null });
  const [seenRows, setSeenRows] = useState(rows);
  if (selection.scope !== scope) {
    setSelection({ scope, map: new Map(), matched: null });
  } else if (rows !== seenRows) {
    setSeenRows(rows);
    const map = reconcile(selection.map, rows ?? []);
    if (map !== selection.map) setSelection({ scope, map, matched: null });
  }
  const selected = selection.scope === scope ? selection.map : new Map<Uuid, Ticked>();
  const setSelected = (update: (prev: Map<Uuid, Ticked>) => Map<Uuid, Ticked>) =>
    setSelection((prev) => ({ scope, map: update(prev.scope === scope ? prev.map : new Map()), matched: null }));
  const [bulkOpen, setBulkOpen] = useState(false);
  // The stale notice after a refused bulk reject, in a selection's (plural) words.
  const [stale, setStale] = useState<{ refused: number } | null>(null);
  const bulkStale = useRef<{ refused: number } | null>(null);
  const [selectingAll, setSelectingAll] = useState(false);

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    },
    [],
  );

  function go(next: ApplicationsQuery) {
    startTransition(() => router.push(`${jobHref}${applicationsQueryString(next)}`, { scroll: false }));
  }

  function onSearchChange(text: string) {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => go({ ...query, search: text.trim() || undefined, page: PAGINATION.defaultPage }), SEARCH_DEBOUNCE_MS);
  }

  function clearSearch() {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setSearch('');
    go({ ...query, search: undefined, page: PAGINATION.defaultPage });
  }

  const pageSelectable = (rows ?? []).filter(isRejectable);
  const pickedOnPage = pageSelectable.filter((r) => selected.has(r.id)).length;
  const tick = (row: ApplicationListItem, on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(row.id, ticked(row));
      else next.delete(row.id);
      return next;
    });
  const tickPage = (on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of pageSelectable) {
        if (on) next.set(row.id, ticked(row));
        else next.delete(row.id);
      }
      return next;
    });
  const picked = [...selected.values()];
  const matched = selection.scope === scope ? selection.matched : null;
  const selectedCount = matched ?? picked.length;
  const tooMany = selectedCount > BULK_REJECT_MAX;
  // How many in-progress applications the stage and search match (the API's counts, over the search).
  const matching = !counts ? 0 : query.stage ? (IN_PROGRESS_STAGES.includes(query.stage) ? counts[query.stage] : 0) : counts.inProgress;

  /** "Select all N matching" (G-5): the API's ids for this stage and search; over 200 is said, never sent. */
  async function selectAllMatching() {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      // A failure or an empty answer says so; a lost session only redirects (no toast).
      const res = await callApi(GET_SELECTABLE_APPLICATIONS(jobId, { stage: query.stage, search: query.search }), {
        errorMessage: t('recruitment.applications.bulk.selectAllFailed'),
        requireData: true,
        unauthorizedToast: false,
      });
      if (res.unauthorized || !res.success || !res.data) return;
      const { total, items } = res.data;
      setSelection({
        scope,
        map: total > BULK_REJECT_MAX ? selected : new Map(items.map((item) => [item.id, ticked(item)])),
        matched: total > BULK_REJECT_MAX ? total : null,
      });
    } finally {
      setSelectingAll(false);
    }
  }

  const columns: DataTableColumn<ApplicationListItem>[] = [
    {
      id: 'applicant',
      header: manage ? (
        <span className="flex items-center gap-3">
          <Checkbox
            aria-label={t('recruitment.applications.columns.selectAll')}
            checked={matched !== null ? true : pickedOnPage === 0 ? false : pickedOnPage === pageSelectable.length ? true : 'indeterminate'}
            disabled={pageSelectable.length === 0 || loading || pending}
            onCheckedChange={(on) => tickPage(on === true)}
          />
          {t('recruitment.applications.columns.applicant')}
        </span>
      ) : (
        t('recruitment.applications.columns.applicant')
      ),
      cardLabel: t('recruitment.applications.columns.applicant'),
      card: 'title',
      className: 'min-w-64 whitespace-normal',
      skeleton: (
        <span className="flex items-center gap-3">
          {manage ? <Skeleton className="size-5 shrink-0 rounded-[0.3rem]" /> : null}
          <TwoLineSkeleton first="w-40" second="w-48" />
        </span>
      ),
      cell: (app) => (
        <span className="flex min-w-0 items-center gap-3">
          {manage ? (
            <Checkbox
              aria-label={t('recruitment.applications.columns.selectRow', { reference: app.reference })}
              checked={(matched !== null && isRejectable(app)) || selected.has(app.id)}
              disabled={!isRejectable(app) || pending}
              onCheckedChange={(on) => tick(app, on === true)}
              className="tap-target"
            />
          ) : null}
          <span className="flex min-w-0 flex-col gap-0.5">
            <Link
              href={`${applicationsHref}/${app.id}`}
              className="tap-target cursor-pointer rounded-sm font-bold break-words decoration-2 underline-offset-3 hover:text-primary hover:underline"
            >
              {app.fullName ?? t('recruitment.applications.deleted')}
            </Link>
            {/* One left-to-right run (reference · email), so an RTL page never interleaves the two. */}
            <bdi dir="ltr" className="self-start text-xs break-all text-muted-foreground">
              <span className="tabular">{app.reference}</span>
              {app.email ? ` · ${app.email}` : null}
            </bdi>
          </span>
        </span>
      ),
    },
    {
      id: 'stage',
      header: t('recruitment.applications.columns.stage'),
      // Under the title on a card: the round line beside the pill would squeeze the name.
      card: 'badges',
      className: 'w-44 whitespace-normal',
      skeleton: <SkeletonPill />,
      // At Interview, the round to deal with under the pill (owner, 2026-12-05).
      cell: (app) => {
        const line = roundLine(app.round, t, locale);
        return (
          <span className="flex flex-col items-start gap-1">
            <StagePill stage={app.stage} />
            {line ? <span data-testid="round-line" className="text-xs text-muted-foreground">{line}</span> : null}
          </span>
        );
      },
    },
    {
      id: 'applied',
      header: t('recruitment.applications.columns.applied'),
      className: 'w-48 whitespace-normal',
      skeleton: <TwoLineSkeleton first="w-24" second="w-32" />,
      cell: (app) => (
        <span className="flex flex-col gap-0.5">
          <span className="tabular whitespace-nowrap">{dayOf(app.appliedAt, locale)}</span>
          {app.appliedAgainCount > 0 && app.appliedAgainAt ? (
            <span data-testid="applied-again" className="text-xs font-bold text-warning-ink">
              {t('recruitment.applications.appliedAgain', { count: formatCount(app.appliedAgainCount), date: dayOf(app.appliedAgainAt, locale) })}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'rating',
      header: t('recruitment.applications.columns.rating'),
      className: 'w-40',
      // One nowrap line: "4.0 from 2 ratings" or "Not rated".
      skeleton: <SkeletonText width="w-28" />,
      cell: (app) => <RatingText rating={app.rating} />,
    },
    {
      id: 'cv',
      header: t('recruitment.applications.columns.cv'),
      className: 'w-36',
      skeleton: <SkeletonText width="w-24" />,
      cell: (app) => <CvLink app={app} compact />,
    },
  ];

  const empty =
    query.search ? (
      <EmptyState
        icon={SearchIcon}
        title={t('recruitment.applications.noResultsTitle')}
        description={t('recruitment.applications.noResultsBody')}
        action={<ClearFilters placement="empty" count={1} onClear={clearSearch} />}
      />
    ) : query.stage && (counts?.total ?? 0) > 0 ? (
      <EmptyState icon={RecruitmentModuleIcon} title={t('recruitment.applications.emptyStageTitle')} description={t('recruitment.applications.emptyStageBody')} />
    ) : (
      <EmptyState icon={RecruitmentModuleIcon} title={t('recruitment.applications.emptyTitle')} description={t('recruitment.applications.emptyBody')} />
    );

  return (
    <div className="flex flex-col gap-4">
      {stale ? (
        <StaleNotice
          message={t('recruitment.applications.bulk.stale', { count: formatCount(stale.refused) })}
          onReload={() =>
            startTransition(() => {
              router.refresh();
              setStale(null);
            })
          }
          onDismiss={() => setStale(null)}
          reloading={pending}
        />
      ) : null}

      <StageTabs
        current={query.stage}
        counts={counts}
        hrefFor={(stage) => `${jobHref}${applicationsQueryString({ ...query, stage, page: PAGINATION.defaultPage })}`}
      />

      <DataTable
        label={t('recruitment.applications.label')}
        columns={columns}
        rows={rows}
        loading={loading}
        getRowId={(app) => app.id}
        refreshing={pending}
        error={error}
        onRetry={() => startTransition(() => router.refresh())}
        retrying={pending && error}
        empty={empty}
        pagination={{ page: query.page, limit: query.limit, total, onPageChange: (page) => go({ ...query, page }) }}
        cardHeightsVary
        cardsBelow={900}
        toolbar={
          <div className="flex w-full flex-col gap-3">
            <div role="search" className="flex w-full flex-wrap items-center gap-2.5">
              <SearchInput
                aria-label={t('recruitment.applications.searchLabel')}
                placeholder={t('recruitment.applications.searchPlaceholder')}
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                disabled={loading}
                loading={pending}
              />
            </div>
            <div className="flex min-h-9 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
              {loading ? (
                <SkeletonText width="w-24" />
              ) : (
                <span data-testid="applications-count" aria-live="polite" className="tabular">
                  {t('recruitment.applications.count', { count: formatCount(total) })}
                </span>
              )}
              <ClearFilters count={query.search ? 1 : 0} onClear={clearSearch} disabled={loading || pending} className="ms-auto" />
            </div>
          </div>
        }
      />

      {manage && selectedCount > 0 ? (
        <section
          aria-label={t('recruitment.applications.bulk.label')}
          data-testid="bulk-bar"
          className="sticky bottom-3 z-20 flex flex-wrap items-center gap-3 rounded-2xl bg-foreground px-4 py-3 text-card shadow-raised"
        >
          <div className="flex min-w-0 flex-1 basis-56 flex-col">
            <span className="font-bold">{t('recruitment.applications.bulk.selected', { count: formatCount(selectedCount) })}</span>
            <span data-testid="bulk-note" className={cn('text-xs', tooMany ? 'font-bold text-accent' : 'opacity-80')}>
              {tooMany
                ? t('recruitment.applications.bulk.tooMany', { count: formatCount(selectedCount) })
                : t('recruitment.applications.bulk.acrossPages')}
            </span>
          </div>
          {matched === null && matching > picked.length ? (
            <Button
              variant="ghost"
              size="sm"
              className="cursor-pointer text-card underline underline-offset-3 hover:bg-card/10 hover:text-card"
              disabled={selectingAll || pending}
              onClick={() => void selectAllMatching()}
            >
              {t('recruitment.applications.bulk.selectAllMatching', { count: formatCount(matching) })}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" className="cursor-pointer text-card hover:bg-card/10 hover:text-card" onClick={() => setSelected(() => new Map())}>
            <CloseIcon />
            {t('recruitment.applications.bulk.clear')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="cursor-pointer bg-accent text-accent-foreground hover:bg-accent/90"
            disabled={tooMany || pending || selectingAll}
            onClick={() => setBulkOpen(true)}
          >
            {t('recruitment.applications.bulk.reject')}
          </Button>
        </section>
      ) : null}

      {manage ? (
        <BulkRejectDialog
          open={bulkOpen}
          onOpenChange={(open) => {
            setBulkOpen(open);
            if (!open && bulkStale.current) {
              setStale(bulkStale.current);
              bulkStale.current = null;
            }
          }}
          jobId={jobId}
          items={picked.map(({ id, fromStage }) => ({ id, fromStage }))}
          title={t('recruitment.reject.titleMany', { count: formatCount(picked.length) })}
          description={t('recruitment.reject.bodyMany')}
          submitLabel={t('recruitment.reject.submitMany', { count: formatCount(picked.length) })}
          onRefused={(references) => {
            // The refused rows leave the selection, so a retry sends only the others.
            const refused = new Set(references);
            if (refused.size > 0) setSelected((prev) => new Map([...prev].filter(([, tick]) => !refused.has(tick.reference))));
            bulkStale.current = { refused: refused.size };
          }}
          successMessage={(result) =>
            [
              t('recruitment.reject.doneMany', { count: formatCount(result.rejected) }),
              result.skipped > 0 ? t('recruitment.reject.skipped', { count: formatCount(result.skipped) }) : '',
            ]
              .filter(Boolean)
              .join(' ')
          }
          onDone={() => {
            setSelected(() => new Map());
            startTransition(() => router.refresh());
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * The stage tabs over the table: All and each stage with its count (the API's, over the whole
 * search). Links, so the stage is in the URL and Back returns to it.
 */
export function StageTabs({
  current,
  counts,
  hrefFor,
}: {
  current: ApplicationStage | undefined;
  /** `undefined` while loading: each count is a bar. */
  counts: ApplicationStageCounts | undefined;
  hrefFor: (stage: ApplicationStage | undefined) => string;
}) {
  const { t } = useTranslation();
  const tabs: { key: string; stage: ApplicationStage | undefined; label: string; count: number | undefined }[] = [
    { key: 'all', stage: undefined, label: t('recruitment.applications.stageTabs.all'), count: counts?.total },
    ...APPLICATION_STAGES.map((stage) => ({ key: stage, stage, label: t(`recruitment.stage.${stage}`), count: counts?.[stage] })),
  ];
  return (
    <nav aria-label={t('recruitment.applications.stageTabs.label')} data-skeleton-block="stage-tabs" className="scrollbar-clean -mx-1 overflow-x-auto px-1 pb-1">
      <ul className="flex gap-1.5">
        {tabs.map((tab) => {
          const active = tab.stage === current;
          return (
            <li key={tab.key}>
              <Link
                href={hrefFor(tab.stage)}
                scroll={false}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-bold whitespace-nowrap',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : cn('border-border bg-card text-muted-foreground hover:text-foreground', TAB_HOVER_FADE),
                )}
              >
                {tab.label}
                {tab.count === undefined ? (
                  <Skeleton className="h-4 w-5 rounded-full" />
                ) : (
                  <span
                    className={cn(
                      'tabular min-w-5 rounded-full px-1.5 text-center text-xs',
                      active ? 'bg-primary-foreground/20' : 'bg-secondary text-foreground',
                    )}
                  >
                    {formatCount(tab.count)}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
