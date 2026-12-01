'use client';

import {
  AccountingPayrollStatus,
  PAGINATION,
  PAYROLL_PAGINATION,
  type AccountingPayrollLine,
  type AccountingPayrollLinesPage,
  type AccountingPayrollMonth,
  type Month,
} from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useCan } from '@/core/auth';
import { EmployeeLink } from '@/core/employees';
import { callApi } from '@/lib/callApi';
import { DataTable, type DataTableColumn, type DataTableFooter } from '@/shared/components/data-table/data-table';
import { ClearFilters, SearchInput } from '@/shared/components/form/filter-controls';
import { EmptyState } from '@/shared/components/layout/empty-state';
import { PageHeader } from '@/shared/components/layout/page-header';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Money } from '@/shared/components/ui/figures';
import {
  ApproveIcon,
  ExcelIcon,
  GrossIcon,
  HideIcon,
  InsuredIcon,
  LockedIcon,
  NetPayIcon,
  PayrollIcon,
  PayrollTaxesIcon,
  PdfIcon,
  RestoreIcon,
  SearchIcon,
} from '@/shared/components/ui/icons';
import { SkeletonButton, SkeletonPill, SkeletonProse, SkeletonText } from '@/shared/components/ui/skeleton';
import { StatTile, TileFacts } from '@/shared/components/ui/stat-tile';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { saveDownloadedFile } from '@/shared/lib/download';
import { formatCount, formatDate, formatMoney, formatMoneyText, formatMonth } from '@/shared/lib/format';
import { localName, type Locale, type Translate } from '@/shared/lib/i18n';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { FINALIZE_PAYROLL_MONTH, GET_PAYROLL_TAXES_EXCEL, RETURN_PAYROLL_MONTH } from '../apis';
import { adjustmentNet, taxesOf } from '../lib/accounting-payroll';
import { monthLinesQueryString, type MonthLinesQuery } from '../lib/lines-query';
import { loadEveryLine } from '../lib/print-lines';
import { usePrintEveryLine } from '@/shared/hooks/use-print-every-line';

const SEARCH_DEBOUNCE_MS = 300;

/*
 * One approved month in Accounting → Payroll (§10): HR's run page, read only — the four tiles and
 * the employees with HR's columns (salary, penalties, lateness, adjustments, net) — then what the
 * school pays on top (insurance share, income tax, martyrs' fund) and the gross. Amounts only
 * within the viewer's salary scope; totals only with every salary (§2, P4). `month` undefined:
 * its own skeleton.
 */


/** Print: landscape A4 with no app chrome; the table lists everyone, read from the API (`printRows`). */
const PRINT_CSS = `@page { size: A4 landscape; margin: 10mm; }
@media print {
  html, body { background: var(--card) !important; }
  main { padding: 0 !important; }
  tr { break-inside: avoid; }
}`;

export interface PayrollMonthProps {
  /** `YYYY-MM`, known before the data (the title while it loads). */
  monthKey: Month;
  month: AccountingPayrollMonth | undefined;
  /** One page of the lines as the API paged, searched and summed them; `undefined` while loading. */
  lines?: AccountingPayrollLinesPage;
  /** The URL's search and page (the API answered `lines` for it). */
  query?: MonthLinesQuery;
  /** `/<locale>/accounting/payroll`. */
  basePath: string;
}

export function PayrollMonth({
  monthKey,
  month: serverMonth,
  lines: page,
  query = { page: PAGINATION.defaultPage, limit: PAGINATION.defaultLimit },
  basePath,
}: PayrollMonthProps) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  // Finalizing answers with the month as it is now; shown in place of the server's.
  const [updated, setUpdated] = useState<AccountingPayrollMonth | null>(null);
  const month = updated ?? serverMonth;
  const loading = month === undefined || page === undefined;
  const monthLabel = formatMonth(monthKey, locale);
  // The box follows typing; the URL (and so the API's answer) follows after a pause.
  const [search, setSearch] = useState(query.search ?? '');
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    },
    [],
  );
  const searching = Boolean(query.search) || search.trim().length > 0;
  const lines = page?.items;
  const columns = monthColumns(t, locale);
  const printing = usePrintEveryLine(async () => {
    const all = await loadEveryLine(monthKey);
    return all ? { all } : null;
  });

  function go(next: MonthLinesQuery) {
    startNavigation(() => router.push(`${basePath}/${monthKey}${monthLinesQueryString(next)}`, { scroll: false }));
  }

  function onSearch(text: string) {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const next = text.trim();
    const run = () => go({ ...(next ? { search: next } : {}), page: PAGINATION.defaultPage, limit: query.limit });
    if (!next) {
      searchTimer.current = null;
      run();
      return;
    }
    searchTimer.current = setTimeout(() => {
      searchTimer.current = null;
      run();
    }, SEARCH_DEBOUNCE_MS);
  }

  const totalsShown = month?.salaryVisible ?? true;
  // On screen the footer sums every line the search matches (the API's totals); printed, every line.
  const footerTotals = printing.rows ? month?.totals : page?.totals;
  const footerCount = printing.rows ? (month?.totals.employees ?? 0) : (page?.total ?? 0);
  const footer: DataTableFooter | undefined = month && footerTotals
    ? totalsShown
      ? {
          label: t('accounting.payroll.month.totalAll', { count: formatCount(footerCount) }),
          cells: {
            net: <Money value={footerTotals.net} currency={false} className="font-extrabold" />,
            insuranceAmount: <Money value={footerTotals.insuranceAmount} currency={false} />,
            incomeTax: <Money value={footerTotals.incomeTax} currency={false} />,
            martyrTax: <Money value={footerTotals.martyrTax} currency={false} />,
            gross: <Money value={footerTotals.gross} currency={false} className="font-extrabold text-primary" />,
          },
        }
      : {
          label: t('accounting.payroll.month.total'),
          note: (
            <span className="inline-flex items-center gap-1.5">
              <LockedIcon className="size-4" />
              {t('accounting.payroll.month.totalsHidden')}
            </span>
          ),
        }
    : undefined;

  return (
    <div className="flex flex-col gap-6">
      <style>{PRINT_CSS}</style>
      <PageHeader
        title={t('accounting.payroll.month.title', { month: monthLabel })}
        status={
          month ? (
            <MonthStatusPill status={month.status} />
          ) : (
            // A pending month's pill, the state the skeleton's buttons row traces too.
            <SkeletonPill>{t(`accounting.payroll.month.status.${AccountingPayrollStatus.PENDING}`)}</SkeletonPill>
          )
        }
        description={t('accounting.payroll.month.description')}
        breadcrumbs={[{ label: t('accounting.payroll.month.actions.back'), href: basePath }, { label: monthLabel }]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
        className="no-print"
        keepTitleLine
        actions={
          month ? (
            <MonthActions month={month} basePath={basePath} onFinalized={setUpdated} onPrint={() => void printing.print()} printing={printing.busy} />
          ) : (
            <ActionsSkeleton />
          )
        }
      />

      {month?.status === AccountingPayrollStatus.FINALIZED && month.finalizedAt ? (
        <p role="note" className="flex items-start gap-3 rounded-2xl bg-success-soft px-4 py-3.5 text-sm text-success-ink">
          <LockedIcon className="mt-0.5 size-5 shrink-0" />
          <span>{t('accounting.payroll.month.finalizedNote', { date: formatDate(month.finalizedAt.slice(0, 10), locale) })}</span>
        </p>
      ) : null}

      <MonthTiles month={month} />

      {month && !month.salaryVisible ? (
        // The tiles show dashes to someone who doesn't see every salary: say why, under them.
        <p role="note" data-totals-hidden="" className="flex items-start gap-3 rounded-2xl bg-info-soft px-4 py-3.5 text-sm text-info-ink">
          <HideIcon className="mt-0.5 size-5 shrink-0" />
          <span>{t('accounting.payroll.month.totalsHidden')}</span>
        </p>
      ) : null}

      <DataTable
        label={t('accounting.payroll.month.tableLabel', { month: monthLabel })}
        columns={columns}
        rows={lines}
        printRows={printing.rows?.all}
        loading={loading}
        refreshing={navigating}
        getRowId={(l) => l.employeeId}
        footer={footer}
        // Cards on every width and no total card (owner 2026-11-20): the four tiles above are the
        // month's totals. Print stays a table with its totals row.
        cardsBelow="always"
        footerCard="none"
        // The cards scroll inside a box of about the screen's height under the search, with the
        // pagination under it, on tablets and desktops (owner 2026-11-21); a phone scrolls the page.
        scrollHeight="screen"
        toolbar={
          <>
            <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-lg font-extrabold">{t('accounting.payroll.month.heading')}</h2>
              {page && month ? (
                <p data-testid="lines-count" className="text-sm text-muted-foreground">
                  {t('accounting.payroll.month.count', { shown: formatCount(page.total), total: formatCount(month.totals.employees) })}
                </p>
              ) : (
                <SkeletonText className="text-sm" width="w-16" />
              )}
            </div>
            <div role="search" className="no-print flex w-full flex-wrap items-center gap-2.5">
              <SearchInput
                aria-label={t('accounting.payroll.month.searchLabel')}
                placeholder={t('accounting.payroll.month.searchPlaceholder')}
                value={search}
                disabled={loading}
                loading={navigating}
                onChange={(e) => onSearch(e.target.value)}
              />
              <ClearFilters count={searching ? 1 : 0} onClear={() => onSearch('')} disabled={loading} className="ms-auto" />
            </div>
          </>
        }
        empty={
          searching && (month?.totals.employees ?? 0) > 0 ? (
            <EmptyState
              icon={SearchIcon}
              title={t('accounting.payroll.month.noMatch.title')}
              description={t('accounting.payroll.month.noMatch.body')}
              action={<ClearFilters placement="empty" count={1} onClear={() => onSearch('')} />}
            />
          ) : (
            <EmptyState
              icon={PayrollIcon}
              title={t('accounting.payroll.month.empty.title')}
              description={t('accounting.payroll.month.empty.body')}
            />
          )
        }
        pagination={{
          page: page?.page ?? query.page,
          limit: page?.limit ?? query.limit,
          total: page?.total ?? 0,
          onPageChange: (next) => go({ ...query, page: next }),
          pageSizes: PAYROLL_PAGINATION.pageSizes,
          onLimitChange: (next) => go({ ...query, page: PAGINATION.defaultPage, limit: next }),
        }}
      />
    </div>
  );
}

/**
 * The buttons row while the month loads: a pending month's, as the people who work on it see it —
 * Return to HR, Excel, Download PDF, Finalize — each the loaded button's box around its real
 * (invisible) icon and label, so the row is as wide as the loaded one in every language.
 */
function ActionsSkeleton() {
  const { t } = useTranslation();
  return (
    <div data-testid="month-actions-skeleton" className="flex flex-wrap gap-2">
      <SkeletonButton>
        <RestoreIcon />
        {t('accounting.payroll.month.actions.returnToHr')}
      </SkeletonButton>
      <SkeletonButton>
        <ExcelIcon />
        {t('accounting.payroll.month.actions.excel')}
      </SkeletonButton>
      <SkeletonButton>
        <PdfIcon />
        {t('accounting.payroll.month.actions.print')}
      </SkeletonButton>
      <SkeletonButton variant="primary">
        <ApproveIcon />
        {t('accounting.payroll.month.actions.finalize')}
      </SkeletonButton>
    </div>
  );
}

/** Pending transfer (sunflower, in progress) or Finalized · transferred (done). */
export function MonthStatusPill({ status }: { status: AccountingPayrollMonth['status'] }) {
  const { t } = useTranslation();
  return (
    <StatusPill tone={status === AccountingPayrollStatus.FINALIZED ? 'success' : 'accent'}>
      {t(`accounting.payroll.month.status.${status}`)}
    </StatusPill>
  );
}

/**
 * Excel and print → PDF; while the month is pending, "Return to HR" (with a reason) and
 * "Finalize" — each only for someone holding its permission (the API decides: 409 once finalized).
 */
function MonthActions({
  month,
  basePath,
  onFinalized,
  onPrint,
  printing,
}: {
  month: AccountingPayrollMonth;
  basePath: string;
  onFinalized: (month: AccountingPayrollMonth) => void;
  /** Reads every line from the API, then opens the browser's print. */
  onPrint: () => void;
  printing: boolean;
}) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const can = useCan();
  const [exporting, setExporting] = useState(false);
  const [returning, setReturning] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const pending = month.status === AccountingPayrollStatus.PENDING;
  const monthLabel = formatMonth(month.month, locale);

  async function exportExcel() {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await callApi(GET_PAYROLL_TAXES_EXCEL(month.month));
      if (res.success && res.data) saveDownloadedFile(res.data);
    } finally {
      setExporting(false);
    }
  }

  async function returnToHr(reason?: string) {
    const res = await callApi(RETURN_PAYROLL_MONTH(month.month, month.hrRunId, { reason: reason ?? '' }), {
      showSuccessToast: true,
      successMessage: t('accounting.payroll.month.return.done', { month: monthLabel }),
    });
    if (res.unauthorized) return false;
    if (!res.success) {
      // Finalized meanwhile (409): show it as it is now.
      router.refresh();
      return true;
    }
    // The month left accounting until HR approves it again: back to the list.
    router.push(basePath);
    router.refresh();
    return true;
  }

  async function finalize() {
    const res = await callApi(FINALIZE_PAYROLL_MONTH(month.month, month.hrRunId), {
      showSuccessToast: true,
      successMessage: t('accounting.payroll.month.finalize.done', { month: monthLabel }),
    });
    if (res.unauthorized) return false;
    if (res.success && res.data) onFinalized(res.data);
    else router.refresh();
    return true;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {pending && can('accounting.payroll.return') ? (
        <Button variant="secondary" className="cursor-pointer" onClick={() => setReturning(true)}>
          <RestoreIcon />
          {t('accounting.payroll.month.actions.returnToHr')}
        </Button>
      ) : null}
      <Button variant="secondary" className="cursor-pointer" loading={exporting} onClick={() => void exportExcel()}>
        <ExcelIcon />
        {t('accounting.payroll.month.actions.excel')}
      </Button>
      <Button variant={pending && can('accounting.payroll.finalize') ? 'secondary' : 'primary'} className="cursor-pointer" loading={printing} onClick={onPrint}>
        <PdfIcon />
        {t('accounting.payroll.month.actions.print')}
      </Button>
      {pending && can('accounting.payroll.finalize') ? (
        <Button variant="primary" className="cursor-pointer" onClick={() => setFinalizing(true)}>
          <ApproveIcon />
          {t('accounting.payroll.month.actions.finalize')}
        </Button>
      ) : null}

      <ConfirmDialog
        open={returning}
        onOpenChange={setReturning}
        title={t('accounting.payroll.month.return.title', { month: monthLabel })}
        description={t('accounting.payroll.month.return.body')}
        confirmLabel={t('accounting.payroll.month.return.confirm')}
        tone="destructive"
        requireReason
        reasonLabel={t('accounting.payroll.month.return.reasonLabel')}
        reasonPlaceholder={t('accounting.payroll.month.return.reasonPlaceholder')}
        onConfirm={returnToHr}
      />
      <ConfirmDialog
        open={finalizing}
        onOpenChange={setFinalizing}
        title={t('accounting.payroll.month.finalize.title', { month: monthLabel })}
        description={t('accounting.payroll.month.finalize.body')}
        confirmLabel={t('accounting.payroll.month.finalize.confirm')}
        onConfirm={finalize}
      />
    </div>
  );
}

/** A month's totals as a school's usually read (the tiles' loading shape). */
const TYPICAL = { net: 34_806_498, insuranceAmount: 1_650_000, incomeTax: 2_480_000, martyrTax: 19_000, gross: 38_955_498 };

/** Net, insurance share, taxes, gross — Gross first on phones. Hidden totals: a dash. */
function MonthTiles({ month }: { month: AccountingPayrollMonth | undefined }) {
  const { t, locale } = useTranslation();
  const loading = month === undefined;
  const totals = month?.totals;
  const unit = t('ui.units.currency');
  const sub = (text: string, feature = false) =>
    loading ? <SkeletonProse className={feature ? 'bg-primary-foreground/20' : undefined}>{text}</SkeletonProse> : text;
  const value = (v: number | undefined) => (totals ? formatMoney(v) : null);
  const taxes = totals ?? TYPICAL;
  return (
    <div className="grid grid-cols-1 gap-3 @min-[320px]:grid-cols-2 @min-[520px]:gap-4 @min-[1080px]:grid-cols-4">
      <StatTile
        icon={NetPayIcon}
        tone="info"
        label={t('accounting.payroll.month.tiles.net')}
        unit={unit}
        value={value(totals?.net)}
        placeholder={formatMoney(TYPICAL.net)}
        sub={sub(t('accounting.payroll.month.tiles.netSub'))}
        loading={loading}
      />
      <StatTile
        icon={InsuredIcon}
        tone="primary"
        label={t('accounting.payroll.month.tiles.insurance')}
        unit={unit}
        value={value(totals?.insuranceAmount)}
        placeholder={formatMoney(TYPICAL.insuranceAmount)}
        sub={sub(t('accounting.payroll.month.tiles.insuranceSub'))}
        loading={loading}
      />
      <StatTile
        icon={PayrollTaxesIcon}
        tone="danger"
        label={t('accounting.payroll.month.tiles.taxes')}
        unit={unit}
        value={totals ? formatMoney(taxesOf(totals)) : null}
        placeholder={formatMoney(taxesOf(TYPICAL))}
        // Two facts, one bullet each (owner review of #335).
        sub={
          <TileFacts
            loading={loading}
            facts={[
              { label: t('accounting.payroll.month.tiles.taxesFacts.incomeTax'), value: formatMoneyText(taxes.incomeTax, locale, unit) },
              { label: t('accounting.payroll.month.tiles.taxesFacts.martyrTax'), value: formatMoneyText(taxes.martyrTax, locale, unit) },
            ]}
          />
        }
        loading={loading}
      />
      <StatTile
        icon={GrossIcon}
        tone="feature"
        className="order-first @min-[1080px]:order-none"
        label={t('accounting.payroll.month.tiles.gross')}
        unit={unit}
        value={value(totals?.gross)}
        placeholder={formatMoney(TYPICAL.gross)}
        sub={sub(t('accounting.payroll.month.tiles.grossSub'), true)}
        loading={loading}
      />
    </div>
  );
}

/** A deduction: red when it costs something, muted at 0 (as on HR's run page). */
function DeductionAmount({ value }: { value: number | undefined }) {
  return (
    <Money
      value={value}
      currency={false}
      className={cn((value ?? 0) > 0 ? 'font-semibold text-destructive-ink' : 'text-muted-foreground')}
    />
  );
}

/** Additions − deductions with its sign, muted at 0 (as on HR's run page). */
function SignedAmount({ value }: { value: number | undefined }) {
  if (value === undefined) return <Money value={undefined} currency={false} />;
  return (
    <span
      dir="ltr"
      className={cn(
        'tabular whitespace-nowrap',
        value > 0 && 'font-semibold text-success-ink',
        value < 0 && 'font-semibold text-destructive-ink',
        value === 0 && 'text-muted-foreground',
      )}
    >
      {value > 0 ? '+' : ''}
      <Money value={value} currency={false} />
    </span>
  );
}

function monthColumns(t: Translate, locale: Locale): DataTableColumn<AccountingPayrollLine>[] {
  const header = (id: string) => t(`accounting.payroll.month.columns.${id}`);
  const seen = (line: AccountingPayrollLine, v: number | undefined) => (line.salaryVisible ? v : undefined);
  const col = (
    id: string,
    cell: (line: AccountingPayrollLine) => ReactNode,
    extra: Partial<DataTableColumn<AccountingPayrollLine>> = {},
  ): DataTableColumn<AccountingPayrollLine> => ({
    id,
    header: header(id),
    align: 'end',
    className: 'w-28',
    // Every one of these is an amount: its bar in the figures' own line box (as tall in Arabic).
    skeleton: <SkeletonText figures width="w-20" />,
    cell,
    ...extra,
  });
  return [
    {
      id: 'employee',
      header: header('employee'),
      card: 'title',
      className: 'min-w-44 whitespace-normal',
      skeleton: (
        <span className="flex flex-col">
          <SkeletonText className="font-bold" width="w-32" />
          <SkeletonText className="text-xs" width="w-24" />
        </span>
      ),
      cell: (line) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          <EmployeeLink
            employeeId={line.employeeId}
            name={localName(line, locale)}
            code={line.employeeCode}
            detail={line.hr ? (locale === 'ar' ? line.hr.departmentNameAr : line.hr.departmentNameEn) : undefined}
            className="font-bold"
          />
          {!line.salaryVisible ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <LockedIcon className="size-3.5" />
              {t('accounting.payroll.month.salaryHidden')}
            </span>
          ) : null}
        </span>
      ),
    },
    col('monthSalary', (line) => <Money value={seen(line, line.hr?.monthSalary)} currency={false} />),
    col('penalties', (line) => <DeductionAmount value={seen(line, line.hr?.penaltyAmount)} />),
    col('lateness', (line) => <DeductionAmount value={seen(line, line.hr?.latenessAmount)} />),
    col('adjustments', (line) => <SignedAmount value={seen(line, adjustmentNet(line))} />),
    col('net', (line) => <Money value={seen(line, line.net)} currency={false} className="font-bold" />, { className: 'w-32' }),
    col('insuranceAmount', (line) => <Money value={seen(line, line.insuranceAmount)} currency={false} />),
    col('incomeTax', (line) => <Money value={seen(line, line.incomeTax)} currency={false} />),
    col('martyrTax', (line) => <Money value={seen(line, line.martyrTax)} currency={false} />),
    col(
      'gross',
      (line) => <Money value={seen(line, line.gross)} currency={false} className="font-extrabold text-primary" />,
      { className: 'w-32', card: 'highlight' },
    ),
  ];
}
