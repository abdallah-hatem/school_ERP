'use client';

import { PAGINATION, PAYROLL_PAGINATION, monthOf, type CashListLine, type CashListPage, type Month, type Uuid } from '@school-erp/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { useSchoolBranding } from '@/core/settings';
import { callApi } from '@/lib/callApi';
import { Pagination } from '@/shared/components/data-table/pagination';
import { EmptyState } from '@/shared/components/layout/empty-state';
import { Button } from '@/shared/components/ui/button';
import { Money } from '@/shared/components/ui/figures';
import { CashListIcon, ChevronStartIcon, ExportIcon, PrintIcon } from '@/shared/components/ui/icons';
import { SkeletonButton, SkeletonProse, SkeletonText } from '@/shared/components/ui/skeleton';
import { usePrintEveryLine } from '@/shared/hooks/use-print-every-line';
import { saveDownloadedFile } from '@/shared/lib/download';
import { formatCount, formatMonth } from '@/shared/lib/format';
import { nameIn } from '@/shared/lib/i18n';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_CASH_LIST_FILE } from '../apis';
import { loadEveryCashLine } from '../lib/cash-list';
import { runsQueryString, type RunsListQuery } from '../lib/run-query';

/**
 * Print rules for the cash list: A4 portrait, no app chrome (the shell's `no-print` parts and this
 * page's buttons and pager), rows never split across pages, the header row repeated on each page.
 */
const CASH_LIST_PRINT_CSS = `@page { size: A4 portrait; margin: 12mm; }
@media print {
  html, body { background: var(--card) !important; }
  main { padding: 0 !important; }
  [data-cash-list] { box-shadow: none !important; border: 0 !important; padding: 0 !important; max-width: none !important; }
  [data-cash-list] tr { break-inside: avoid; }
  [data-cash-list] thead { display: table-header-group; }
}`;

const COLUMNS = ['code', 'name', 'department', 'net', 'signature', 'receivedOn'] as const;

export interface CashListViewProps {
  runId: Uuid;
  /** `YYYY-MM`, known before the data (the title while it loads). */
  month: Month;
  /** One page of the Cash lines as the API paged them, with their count and total; undefined while loading. */
  data: CashListPage | undefined;
  query: RunsListQuery;
  /** `/ar/payroll`. */
  basePath: string;
}

/**
 * The cash list of an approved run (§6, 2026-11-30): the employees paid in cash — code, name,
 * department, net — with an empty Signature and "Received on" for each to fill on paper, and the
 * total. The screen shows the page the API sent; Print reads every Cash line from the API first (A4,
 * phones too); Export Excel downloads the same list. `data` undefined: its own skeleton.
 */
export function CashListView({ runId, month, data, query, basePath }: CashListViewProps) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const { branding } = useSchoolBranding();
  const [exporting, setExporting] = useState(false);
  const printing = usePrintEveryLine(() => loadEveryCashLine(runId));
  const loading = data === undefined;
  const runHref = `${basePath}/${runId}`;
  const monthLabel = formatMonth(month, locale);
  // Printed: every line (read from the API); on screen: the page.
  const rows = printing.rows ?? data?.items;

  async function exportExcel() {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await callApi(GET_CASH_LIST_FILE(runId));
      if (res.success && res.data) saveDownloadedFile(res.data);
    } finally {
      setExporting(false);
    }
  }

  const go = (next: RunsListQuery) =>
    startNavigation(() => router.push(`${runHref}/cash-list${runsQueryString(next)}`, { scroll: false }));

  return (
    <div className="flex flex-col gap-5" aria-busy={loading || undefined}>
      <style>{CASH_LIST_PRINT_CSS}</style>
      {loading ? (
        <span role="status" className="sr-only">
          {t('ui.states.loading')}
        </span>
      ) : null}
      <div data-skeleton-block="cash-list-actions" className="no-print flex flex-wrap items-center justify-between gap-3">
        {loading ? (
          <>
            <SkeletonButton variant="ghost">
              <ChevronStartIcon />
              {t('payroll.actions.backToRun')}
            </SkeletonButton>
            <span className="flex flex-wrap gap-2.5">
              <SkeletonButton>
                <ExportIcon />
                {t('payroll.actions.exportCashList')}
              </SkeletonButton>
              <SkeletonButton variant="primary">
                <PrintIcon />
                {t('payroll.actions.print')}
              </SkeletonButton>
            </span>
          </>
        ) : (
          <>
            <Button asChild variant="ghost" className="cursor-pointer">
              <Link href={runHref}>
                <ChevronStartIcon className="flip-rtl" />
                {t('payroll.actions.backToRun')}
              </Link>
            </Button>
            <span className="flex flex-wrap gap-2.5">
              <Button className="cursor-pointer" loading={exporting} disabled={data.total === 0} onClick={() => void exportExcel()}>
                {exporting ? null : <ExportIcon />}
                {t('payroll.actions.exportCashList')}
              </Button>
              <Button variant="primary" className="cursor-pointer" loading={printing.busy} disabled={data.total === 0} onClick={() => void printing.print()}>
                {printing.busy ? null : <PrintIcon />}
                {t('payroll.actions.print')}
              </Button>
            </span>
          </>
        )}
      </div>

      <article
        data-skeleton-block="cash-list"
        data-skeleton-measure="width"
        data-cash-list=""
        aria-label={t('payroll.cashList.label', { month: monthLabel })}
        className="bg-card shadow-card mx-auto flex w-full max-w-[210mm] flex-col gap-4 rounded-3xl p-5 text-sm md:p-8 print:gap-3 print:text-xs"
      >
        <header data-skeleton-block="cash-list-header" className="border-border flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="bg-primary-soft text-primary grid size-12 shrink-0 place-items-center rounded-xl">
              <CashListIcon className="size-7" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-lg leading-tight font-extrabold break-words">
                {nameIn(branding, locale) || t('ui.shell.productName')}
              </p>
              <h1 className="text-muted-foreground">{t('payroll.cashList.heading')}</h1>
            </div>
          </div>
          <div className="text-end">
            <p className="text-muted-foreground text-xs">{t('payroll.cashList.month')}</p>
            {/* Loading: the route knows only the run's id — the month is a bar, never a guess. */}
            <p className="font-display text-lg font-extrabold">{loading ? <SkeletonProse>{monthLabel}</SkeletonProse> : monthLabel}</p>
          </div>
        </header>

        <p className="text-muted-foreground">
          {loading ? (
            <SkeletonProse>{t('payroll.cashList.description')}</SkeletonProse>
          ) : (
            <>
              {t('payroll.cashList.description')}{' '}
              <span data-testid="cash-list-count">{t('payroll.cashList.count', { count: formatCount(data.total) })}</span>
            </>
          )}
        </p>

        {!loading && data.total === 0 ? (
          <EmptyState icon={CashListIcon} title={t('payroll.cashList.empty')} />
        ) : (
          <div className={cn('flex flex-col', navigating && 'opacity-60')}>
            {/* Narrow (a phone, and a phone's print): one block per employee, the two blanks under it,
                nothing scrolls sideways. From `sm` (and A4 print) up: the table. */}
            <ul data-cash-list-stacked="" className="flex flex-col sm:hidden">
              {rows === undefined
                ? Array.from({ length: 3 }, (_, i) => <CashBlock key={i} line={undefined} />)
                : rows.map((line) => <CashBlock key={line.employeeCode} line={line} />)}
            </ul>
            {/* eslint-disable-next-line local/no-raw-table -- the cash list is a printed A4 sheet with signature blanks; the API pages it, and DataTable has no print layout */}
            <table className="hidden w-full border-collapse sm:table">
              <thead>
                <tr className="border-border text-muted-foreground border-b text-xs">
                  {COLUMNS.map((c) => (
                    <th key={c} scope="col" className={cn('px-2 py-2 text-start font-semibold', c === 'net' && 'text-end', c === 'signature' && 'w-40')}>
                      {t(`payroll.cashList.columns.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows === undefined
                  ? Array.from({ length: 3 }, (_, i) => <CashRow key={i} line={undefined} />)
                  : rows.map((line) => <CashRow key={line.employeeCode} line={line} />)}
              </tbody>
              <tfoot>
                <tr className="border-border border-t-2 font-extrabold">
                  <th scope="row" colSpan={3} className="px-2 py-2.5 text-start">
                    {t('payroll.cashList.total')}
                  </th>
                  <td className="px-2 py-2.5 text-end">
                    {loading ? <SkeletonText figures width="w-20" /> : <Money value={data.totalNet} currency={false} />}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
            <p data-cash-list-total="" className="border-border flex items-baseline justify-between gap-3 border-t-2 px-1 py-2.5 font-extrabold sm:hidden">
              <span>{t('payroll.cashList.total')}</span>
              {loading ? <SkeletonText figures width="w-20" /> : <Money value={data.totalNet} currency={false} />}
            </p>
          </div>
        )}
      </article>

      {!printing.rows ? (
        <Pagination
          className="no-print"
          page={data?.page ?? PAGINATION.defaultPage}
          limit={data?.limit ?? query.limit}
          total={data?.total ?? 0}
          loading={loading}
          disabled={navigating || loading}
          pageSizes={PAYROLL_PAGINATION.pageSizes}
          onPageChange={(page) => go({ page, limit: query.limit })}
          onLimitChange={(limit) => go({ page: PAGINATION.defaultPage, limit })}
        />
      ) : null}
    </div>
  );
}

/** One employee on a narrow screen or page: name and net, code and department, then the two blanks. */
function CashBlock({ line }: { line: CashListLine | undefined }) {
  const { t, locale } = useTranslation();
  return (
    <li className="border-border flex flex-col gap-2 border-b py-3 break-inside-avoid">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 font-semibold break-words">{line ? nameIn(line, locale) : <SkeletonText width="w-32" />}</span>
        <span className="shrink-0 font-bold">{line ? <Money value={line.net} currency={false} /> : <SkeletonText figures width="w-16" />}</span>
      </div>
      <p className="text-muted-foreground text-xs">
        {line ? (
          <>
            <bdi dir="ltr" className="tabular">
              {line.employeeCode}
            </bdi>
            <span aria-hidden="true"> · </span>
            {locale === 'ar' ? line.departmentNameAr : line.departmentNameEn}
          </>
        ) : (
          <SkeletonText width="w-40" />
        )}
      </p>
      {/* Filled on paper: the employee signs and dates on receipt. */}
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3 text-xs">
        <span className="text-muted-foreground border-border flex h-12 items-end border-b pb-0.5">{t('payroll.cashList.columns.signature')}</span>
        <span className="text-muted-foreground border-border flex h-12 items-end border-b pb-0.5">{t('payroll.cashList.columns.receivedOn')}</span>
      </div>
    </li>
  );
}

function CashRow({ line }: { line: CashListLine | undefined }) {
  const { locale } = useTranslation();
  const cell = 'px-2 py-2.5 align-top';
  const bar = (width: string): ReactNode => <SkeletonText width={width} />;
  return (
    <tr className="border-border border-b">
      <td className={cn(cell, 'whitespace-nowrap')}>
        {line ? (
          <bdi dir="ltr" className="tabular">
            {line.employeeCode}
          </bdi>
        ) : (
          bar('w-16')
        )}
      </td>
      <td className={cn(cell, 'font-semibold break-words')}>{line ? nameIn(line, locale) : bar('w-32')}</td>
      <td className={cell}>{line ? (locale === 'ar' ? line.departmentNameAr : line.departmentNameEn) : bar('w-20')}</td>
      <td className={cn(cell, 'text-end font-bold')}>{line ? <Money value={line.net} currency={false} /> : <SkeletonText figures width="w-16" />}</td>
      {/* Filled on paper: the employee signs and dates on receipt. */}
      <td className={cn(cell, 'border-border h-10 border-s')} />
      <td className={cn(cell, 'border-border border-s')} />
    </tr>
  );
}

/** The cash list while it loads (the route's `loading.tsx`): the same buttons, A4 card and table. */
export function CashListSkeletonView({ runId, basePath }: { runId: Uuid; basePath: string }) {
  return (
    <CashListView
      runId={runId}
      month={monthOf(new Date())}
      data={undefined}
      query={{ page: PAGINATION.defaultPage, limit: PAGINATION.defaultLimit }}
      basePath={basePath}
    />
  );
}
