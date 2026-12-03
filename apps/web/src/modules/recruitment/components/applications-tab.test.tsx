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
vi.mock('../apis', () => ({ BULK_REJECT_APPLICATIONS: vi.fn() }));

import { ApplicationStage, PAGINATION, type ApplicationListItem } from '@school-erp/shared';
import { BULK_REJECT_APPLICATIONS } from '../apis';
import { applicationItem, counts, ok, renderRecruitment } from '../test/fixtures';
import { ApplicationsTab } from './applications-tab';
import { BulkRejectDialog } from './bulk-reject-dialog';
import { RecruitmentI18n } from '../messages';

const bulk = vi.mocked(BULK_REJECT_APPLICATIONS);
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
