// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/en/recruitment/jobs/x',
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({ BULK_REJECT_APPLICATIONS: vi.fn(), GET_SELECTABLE_APPLICATIONS: vi.fn() }));

import { ApplicationStage, PAGINATION, type ApplicationListItem, type ApplicationStageCounts } from '@school-erp/shared';
import { BULK_REJECT_APPLICATIONS, GET_SELECTABLE_APPLICATIONS } from '../apis';
import { applicationItem, counts, ok, renderRecruitment } from '../test/fixtures';
import { ApplicationsTab } from './applications-tab';
import { BulkRejectDialog } from './bulk-reject-dialog';
import { RecruitmentI18n } from '../messages';

const bulk = vi.mocked(BULK_REJECT_APPLICATIONS);
const selectable = vi.mocked(GET_SELECTABLE_APPLICATIONS);
const JOB_ID = '00000000-0000-4000-8000-000000000001';
const query = { page: PAGINATION.defaultPage, limit: PAGINATION.defaultLimit };

const rowId = (n: number) => `00000000-0000-4000-8000-${String(9000 + n).padStart(12, '0')}`;
const row = (n: number, overrides: Partial<ApplicationListItem> = {}) =>
  applicationItem({ id: rowId(n), reference: `APP-${String(n).padStart(4, '0')}`, fullName: `Applicant ${n}`, ...overrides });

function renderTab(rows: ApplicationListItem[], { archived = false } = {}) {
  return renderRecruitment(
    <ApplicationsTab
      jobHref="/en/recruitment/jobs/x"
      applicationsHref="/en/recruitment/applications"
      jobId={JOB_ID}
      query={query}
      rows={rows}
      total={rows.length}
      counts={counts({ NEW: rows.length })}
      archived={archived}
    />,
  );
}

describe('Applications tab', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('the stage tabs carry the API’s counts, and each row shows its CV', () => {
    renderTab([row(1), row(2)]);
    const tabs = screen.getByRole('navigation', { name: 'Stages' });
    expect(within(tabs).getAllByRole('link')[0]!.textContent).toContain('2');
    expect(screen.getAllByRole('link', { name: 'Open the CV of APP-0001 (PDF)' }).length).toBeGreaterThan(0);
  });

  it('only applications in progress can be ticked (others greyed); an archived job has no tick boxes', () => {
    renderTab([row(1), row(2, { stage: ApplicationStage.HIRED })]);
    expect(screen.getAllByRole('checkbox', { name: 'Select APP-0001' }).length).toBeGreaterThan(0);
    for (const box of screen.getAllByRole('checkbox', { name: 'Select APP-0002' })) expect((box as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    renderTab([row(1)], { archived: true });
    expect(screen.queryAllByRole('checkbox', { name: 'Select APP-0001' })).toHaveLength(0);
  });

  it('bulk reject: ticked rows go with the stage the list showed and one reason', async () => {
    const user = userEvent.setup();
    bulk.mockResolvedValue(ok({ rejected: 2, skipped: 0 }) as Awaited<ReturnType<typeof BULK_REJECT_APPLICATIONS>>);
    renderTab([row(1), row(2, { stage: ApplicationStage.SHORTLISTED }), row(3)]);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select APP-0001' })[0]!);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select APP-0002' })[0]!);
    const bar = screen.getByTestId('bulk-bar');
    expect(bar.textContent).toContain('2 selected');
    await user.click(within(bar).getByRole('button', { name: 'Reject selected' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject 2 applications?' });
    await user.click(within(dialog).getByRole('combobox', { name: /^Reason/ }));
    await user.click(await screen.findByRole('option', { name: 'Position filled' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reject 2' }));
    await waitFor(() =>
      expect(bulk).toHaveBeenCalledWith(JOB_ID, {
        items: [
          { id: rowId(1), fromStage: 'NEW' },
          { id: rowId(2), fromStage: 'SHORTLISTED' },
        ],
        reason: 'POSITION_FILLED',
        note: null,
      }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('more than 200 ticked across pages: Reject selected greyed, the bar says why', async () => {
    const user = userEvent.setup();
    const limit = PAGINATION.maxLimit;
    const pageRows = (page: number, size: number) => Array.from({ length: size }, (_, i) => row((page - 1) * limit + i + 1));
    const tab = (page: number, rows: ApplicationListItem[]) => (
      <ApplicationsTab
        jobHref="/en/recruitment/jobs/x"
        applicationsHref="/en/recruitment/applications"
        jobId={JOB_ID}
        query={{ page, limit }}
        rows={rows}
        total={2 * limit + 1}
        counts={counts({ NEW: 2 * limit + 1 })}
      />
    );
    const { rerender } = renderRecruitment(tab(1, pageRows(1, limit)));
    const tickPage = () => user.click(screen.getAllByRole('checkbox', { name: 'Select every application in progress on this page' })[0]!);
    await tickPage();
    rerender(<RecruitmentI18n locale="en">{tab(2, pageRows(2, limit))}</RecruitmentI18n>);
    await tickPage();
    rerender(<RecruitmentI18n locale="en">{tab(3, pageRows(3, 1))}</RecruitmentI18n>);
    await tickPage();
    const bar = screen.getByTestId('bulk-bar');
    expect((within(bar).getByRole('button', { name: 'Reject selected' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(bar).getByTestId('bulk-note').textContent).toMatch(/201/);
  });
});

/** The tab as the route draws it; `renderRecruitment` adds the messages, a `rerender` wraps it the same way so the tab stays mounted. */
function tabOf(rows: ApplicationListItem[], over: { query?: typeof query & { stage?: ApplicationStage; search?: string }; total?: number; counts?: ApplicationStageCounts } = {}) {
  return (
    <ApplicationsTab
      jobHref="/en/recruitment/jobs/x"
      applicationsHref="/en/recruitment/applications"
      jobId={JOB_ID}
      query={over.query ?? query}
      rows={rows}
      total={over.total ?? rows.length}
      counts={over.counts ?? counts({ NEW: rows.length })}
    />
  );
}

const box = (reference: string) => screen.getAllByRole('checkbox', { name: `Select ${reference}`, hidden: true })[0]!;
const isTicked = (reference: string) => box(reference).getAttribute('aria-checked') === 'true';

describe('Applications tab — the selection', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('another stage or search empties it, and coming back to the first starts empty too', async () => {
    const user = userEvent.setup();
    const rows = [row(1), row(2)];
    const { rerender } = renderRecruitment(tabOf(rows));
    await user.click(box('APP-0001'));
    expect(screen.getByTestId('bulk-bar').textContent).toContain('1 selected');
    rerender(<RecruitmentI18n locale="en">{tabOf(rows, { query: { ...query, stage: ApplicationStage.NEW } })}</RecruitmentI18n>);
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
    rerender(<RecruitmentI18n locale="en">{tabOf(rows, { query: { ...query, search: 'Applicant' } })}</RecruitmentI18n>);
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
    rerender(<RecruitmentI18n locale="en">{tabOf(rows)}</RecruitmentI18n>);
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
    expect(isTicked('APP-0001')).toBe(false);
  });

  it('a fresh page updates a ticked row’s stage, and drops one no longer in progress', async () => {
    const user = userEvent.setup();
    bulk.mockResolvedValue(ok({ rejected: 1, skipped: 0 }) as Awaited<ReturnType<typeof BULK_REJECT_APPLICATIONS>>);
    const { rerender } = renderRecruitment(tabOf([row(1), row(2)]));
    await user.click(box('APP-0001'));
    await user.click(box('APP-0002'));
    rerender(<RecruitmentI18n locale="en">{tabOf([row(1, { stage: ApplicationStage.SHORTLISTED }), row(2, { stage: ApplicationStage.HIRED })])}</RecruitmentI18n>);
    const bar = screen.getByTestId('bulk-bar');
    expect(bar.textContent).toContain('1 selected');
    await user.click(within(bar).getByRole('button', { name: 'Reject selected' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject 1 application?' });
    await user.click(within(dialog).getByRole('combobox', { name: /^Reason/ }));
    await user.click(await screen.findByRole('option', { name: 'Not a fit' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reject 1' }));
    await waitFor(() =>
      expect(bulk).toHaveBeenCalledWith(JOB_ID, { items: [{ id: rowId(1), fromStage: 'SHORTLISTED' }], reason: 'NOT_A_FIT', note: null }),
    );
  });

  it('409 APPLICATIONS_NOT_REJECTABLE: the refused row leaves the selection, the retry sends only the others, and the notice speaks of the selection', async () => {
    const user = userEvent.setup();
    bulk
      .mockResolvedValueOnce({
        success: false,
        status: 409,
        error: 'APPLICATIONS_NOT_REJECTABLE',
        message: 'x',
        data: ['APP-0002'],
      } as Awaited<ReturnType<typeof BULK_REJECT_APPLICATIONS>>)
      .mockResolvedValueOnce(ok({ rejected: 2, skipped: 0 }) as Awaited<ReturnType<typeof BULK_REJECT_APPLICATIONS>>);
    renderRecruitment(tabOf([row(1), row(2), row(3)]));
    for (const ref of ['APP-0001', 'APP-0002', 'APP-0003']) await user.click(box(ref));
    await user.click(within(screen.getByTestId('bulk-bar')).getByRole('button', { name: 'Reject selected' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject 3 applications?' });
    await user.click(within(dialog).getByRole('combobox', { name: /^Reason/ }));
    await user.click(await screen.findByRole('option', { name: 'Position filled' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reject 3' }));
    expect(within(await within(dialog).findByTestId('refused-references')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['APP-0002']);
    await waitFor(() => expect(isTicked('APP-0002')).toBe(false));
    expect(isTicked('APP-0001')).toBe(true);
    expect(isTicked('APP-0003')).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Reject 2' }));
    await waitFor(() =>
      expect(bulk).toHaveBeenLastCalledWith(JOB_ID, {
        items: [
          { id: rowId(1), fromStage: 'NEW' },
          { id: rowId(3), fromStage: 'NEW' },
        ],
        reason: 'POSITION_FILLED',
        note: null,
      }),
    );
    expect(bulk).toHaveBeenCalledTimes(2);
    expect((await screen.findByTestId('job-stale')).textContent).toContain(
      '1 selected application changed since the list loaded, so it was taken out of the selection.',
    );
  });

  it('Select all N matching: the API’s ids for this stage and search, all ticked', async () => {
    const user = userEvent.setup();
    selectable.mockResolvedValue(
      ok({ total: 3, items: [1, 2, 3].map((n) => ({ id: rowId(n), stage: ApplicationStage.NEW, reference: `APP-000${n}` })) }) as Awaited<
        ReturnType<typeof GET_SELECTABLE_APPLICATIONS>
      >,
    );
    renderRecruitment(tabOf([row(1), row(2)], { total: 3, counts: counts({ NEW: 3 }) }));
    await user.click(box('APP-0001'));
    await user.click(within(screen.getByTestId('bulk-bar')).getByRole('button', { name: 'Select all 3 matching' }));
    await waitFor(() => expect(screen.getByTestId('bulk-bar').textContent).toContain('3 selected'));
    expect(selectable).toHaveBeenCalledWith(JOB_ID, { stage: undefined, search: undefined });
    expect(within(screen.getByTestId('bulk-bar')).queryByRole('button', { name: /^Select all/ })).toBeNull();
  });

  it('Select all 230 matching: said as 230 selected, Reject selected greyed with the reason, nothing sent', async () => {
    const user = userEvent.setup();
    selectable.mockResolvedValue(
      ok({ total: 230, items: Array.from({ length: 201 }, (_, i) => ({ id: rowId(i + 1), stage: ApplicationStage.NEW, reference: `APP-${i + 1}` })) }) as Awaited<
        ReturnType<typeof GET_SELECTABLE_APPLICATIONS>
      >,
    );
    renderRecruitment(tabOf([row(1), row(2)], { total: 230, counts: counts({ NEW: 230 }) }));
    await user.click(box('APP-0001'));
    await user.click(within(screen.getByTestId('bulk-bar')).getByRole('button', { name: 'Select all 230 matching' }));
    await waitFor(() => expect(screen.getByTestId('bulk-bar').textContent).toContain('230 selected'));
    const bar = screen.getByTestId('bulk-bar');
    expect((within(bar).getByRole('button', { name: 'Reject selected' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(bar).getByTestId('bulk-note').textContent).toContain('You selected 230. Narrow the selection to 200 or fewer');
    expect(bulk).not.toHaveBeenCalled();
  });
});

describe('Bulk reject dialog', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  function renderDialog(items: { id: string; fromStage: ApplicationStage }[], onRefused = vi.fn()) {
    renderRecruitment(
      <BulkRejectDialog
        open
        onOpenChange={vi.fn()}
        jobId={JOB_ID}
        items={items}
        title="Reject applications?"
        description="One reason for all of them."
        submitLabel="Reject them"
        successMessage={() => null}
        onDone={vi.fn()}
        onRefused={onRefused}
      />,
    );
    return screen.getByRole('dialog', { name: 'Reject applications?' });
  }

  async function pick(dialog: HTMLElement, reason: string) {
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('combobox', { name: /^Reason/ }));
    await user.click(await screen.findByRole('option', { name: reason }));
    return user;
  }

  it('"Other" needs a note: said under the field, nothing sent', async () => {
    const dialog = renderDialog([{ id: rowId(1), fromStage: ApplicationStage.NEW }]);
    const user = await pick(dialog, 'Other');
    await user.click(within(dialog).getByRole('button', { name: 'Reject them' }));
    expect(await within(dialog).findByText('Write a note — it’s required with “Other”.')).toBeTruthy();
    expect(bulk).not.toHaveBeenCalled();
  });

  it('over 200: refused in the dialog, nothing sent', async () => {
    const dialog = renderDialog(Array.from({ length: 201 }, (_, i) => ({ id: rowId(i), fromStage: ApplicationStage.NEW })));
    const user = await pick(dialog, 'Not a fit');
    await user.click(within(dialog).getByRole('button', { name: 'Reject them' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/201/);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('409 APPLICATIONS_NOT_REJECTABLE: nothing rejected, the references that changed named, the list marked stale', async () => {
    bulk.mockResolvedValue({
      success: false,
      status: 409,
      error: 'APPLICATIONS_NOT_REJECTABLE',
      message: 'x',
      data: ['APP-0003', 'APP-0007'],
    } as Awaited<ReturnType<typeof BULK_REJECT_APPLICATIONS>>);
    const onRefused = vi.fn();
    const dialog = renderDialog(
      [
        { id: rowId(3), fromStage: ApplicationStage.NEW },
        { id: rowId(7), fromStage: ApplicationStage.NEW },
      ],
      onRefused,
    );
    const user = await pick(dialog, 'Not a fit');
    await user.click(within(dialog).getByRole('button', { name: 'Reject them' }));
    const refs = await within(dialog).findByTestId('refused-references');
    expect(within(refs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['APP-0003', 'APP-0007']);
    expect(within(dialog).getByRole('alert').textContent).toContain('Nothing was rejected: 2 selected applications were hired, withdrawn or moved');
    expect(onRefused).toHaveBeenCalled();
  });
});
