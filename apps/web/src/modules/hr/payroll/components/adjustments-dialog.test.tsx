// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { chooseRowAction } from '@/test/row-actions';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
}));
const pathname = vi.hoisted(() => ({ current: '/en/payroll/11111111-1111-4111-8111-111111111111' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => pathname.current,
  redirect: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const apis = vi.hoisted(() => ({
  APPROVE_PAYROLL_RUN: vi.fn(),
  RECALCULATE_PAYROLL_RUN: vi.fn(),
  GET_BANK_SHEET: vi.fn(),
  ADD_PAYROLL_ADJUSTMENT: vi.fn(),
  REMOVE_PAYROLL_ADJUSTMENT: vi.fn(),
}));
vi.mock('../apis', () => apis);

import { ADJ_MONA, MONA, renderPayroll, run, RUN_ID, SALMA, withAdjustments } from '../test/fixtures';
import { RunPage } from '../test/run-page';

function renderRun(r = run()) {
  return renderPayroll(
    <RunPage
      basePath="/en/payroll"
      penaltiesHref="/en/penalties"
      run={r}
      asOf={0}
      query={{}}
    />,
  );
}

async function openFor(name: string) {
  const user = userEvent.setup();
  const tableEl = document.querySelector<HTMLElement>('[data-view="table"]')!;
  await chooseRowAction(user, name, /^Adjust/, within(tableEl));
  return { user, dialog: await screen.findByRole('dialog') };
}

beforeEach(() => {
  for (const fn of [...Object.values(apis), toast.error, toast.success]) fn.mockReset();
});
afterEach(cleanup);

describe('Adjustments dialog', () => {
  it("lists only that employee's adjustments (the ones on their line)", async () => {
    const other = {
      ...ADJ_MONA,
      id: 'a-2',
      employeeId: 'e-salma',
      reason: 'Overtime',
    };
    renderRun(run({ lines: [withAdjustments(MONA, [ADJ_MONA]), withAdjustments(SALMA, [other])] }));
    const { dialog } = await openFor('Mona Khalil');
    expect(within(dialog).getByText('Exam supervision')).toBeTruthy();
    expect(within(dialog).queryByText('Overtime')).toBeNull();
  });

  it('the reason box follows its text\'s direction (dir="auto")', async () => {
    renderRun();
    const { dialog } = await openFor('Mona Khalil');
    expect(within(dialog).getByRole('textbox', { name: /Reason/ }).getAttribute('dir')).toBe('auto');
  });

  it('amount and reason are required: translated messages, nothing sent', async () => {
    renderRun();
    const { user, dialog } = await openFor('Mona Khalil');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(await within(dialog).findByText('Enter an amount above 0.')).toBeTruthy();
    expect(within(dialog).getByText('Enter a reason.')).toBeTruthy();
    expect(apis.ADD_PAYROLL_ADJUSTMENT).not.toHaveBeenCalled();
  });

  it('adds a deduction in piastres with its reason; the recalculated run replaces the page data', async () => {
    const updated = run({
      lines: [
        {
          ...MONA,
          adjustmentDeductions: 125_050,
          net: MONA.net! - 125_050,
          adjustments: [
            {
              ...ADJ_MONA,
              id: 'a-new',
              type: 'DEDUCTION',
              amount: 125_050,
              reason: 'Lost book',
            },
          ],
        },
      ],
    });
    apis.ADD_PAYROLL_ADJUSTMENT.mockResolvedValue({
      success: true,
      asOf: 1,
      status: 201,
      data: updated,
    });
    renderRun();
    const { user, dialog } = await openFor('Mona Khalil');

    await user.click(within(dialog).getByRole('combobox', { name: /Type/ }));
    await user.click(await screen.findByRole('option', { name: 'Deduction' }));
    await user.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '1,250.5');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), '  Lost book ');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));

    await waitFor(() =>
      expect(apis.ADD_PAYROLL_ADJUSTMENT).toHaveBeenCalledWith(RUN_ID, {
        employeeId: 'e-mona',
        type: 'DEDUCTION',
        amount: 125_050,
        reason: 'Lost book',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('Adjustment added.');
    expect(await within(dialog).findByText('Lost book')).toBeTruthy();
    const tableEl = document.querySelector<HTMLElement>('[data-view="table"]')!;
    expect(within(tableEl).getByText('-1,250.50')).toBeTruthy();
  });

  it('double-clicking Add sends one request', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    apis.ADD_PAYROLL_ADJUSTMENT.mockReturnValue(new Promise((r) => (resolve = r)));
    renderRun();
    const { user, dialog } = await openFor('Mona Khalil');
    await user.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '100');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Overtime');
    await user.dblClick(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    await waitFor(() => expect(apis.ADD_PAYROLL_ADJUSTMENT).toHaveBeenCalledTimes(1));
    resolve({ success: true, asOf: 1, status: 201, data: run() });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(apis.ADD_PAYROLL_ADJUSTMENT).toHaveBeenCalledTimes(1);
  });

  it('removes an adjustment on a draft', async () => {
    apis.REMOVE_PAYROLL_ADJUSTMENT.mockResolvedValue({
      success: true,
      asOf: 1,
      status: 200,
      data: run(),
    });
    renderRun(run({ lines: [withAdjustments(MONA, [ADJ_MONA]), SALMA] }));
    const { user, dialog } = await openFor('Mona Khalil');
    await user.click(within(dialog).getByRole('button', { name: 'Remove Addition of 500.00' }));
    expect(apis.REMOVE_PAYROLL_ADJUSTMENT).toHaveBeenCalledWith(RUN_ID, 'a-1');
    expect(await within(dialog).findByText('No adjustments for this employee this month.')).toBeTruthy();
  });

  it('a server error (approved meanwhile) keeps the form and toasts the message', async () => {
    apis.ADD_PAYROLL_ADJUSTMENT.mockResolvedValue({
      success: false,
      status: 409,
      error: 'PAYROLL_APPROVED',
      message: "This month's payroll is approved and locked.",
    });
    renderRun();
    const { user, dialog } = await openFor('Mona Khalil');
    await user.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '100');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Overtime');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This month's payroll is approved and locked."));
    expect(
      (
        within(dialog).getByRole('textbox', {
          name: /Reason/,
        }) as HTMLTextAreaElement
      ).value,
    ).toBe('Overtime');
  });
});
