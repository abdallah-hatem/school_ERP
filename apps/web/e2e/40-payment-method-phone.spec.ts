import { expect, test } from '@playwright/test';
import { PayrollStatus, type CashListPage, type EmployeeSummary, type PayrollRun, type PayrollRunSummary } from '@school-erp/shared';
import { Api } from './support/api';
import { t } from './support/i18n';
import { settleStreams } from './support/stream';
import { expectNoHorizontalScroll, shoot, signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/*
 * Payment method on a phone (§3 / §6, review of #335): the cash list and its print preview fit a
 * phone (320–390px) without scrolling sideways, and a refused save shows the bank-details error
 * above the sticky Save bar, not under it. Runs in the `phone-ar` project only (390×844).
 */

/** An approved run with someone paid in cash (the seed's security guards), and its cash list. */
async function approvedRunWithCash(api: Api): Promise<{ run: PayrollRun; cash: CashListPage } | null> {
  const runs = await api.get<PayrollRunSummary[]>('/hr/payroll-runs', { limit: 50 });
  for (const summary of runs.filter((r) => r.status === PayrollStatus.APPROVED)) {
    const run = await api.get<PayrollRun>(`/hr/payroll-runs/${summary.id}`);
    if ((run.paymentSplit?.CASH.employees ?? 0) > 0) {
      return { run, cash: await api.get<CashListPage>(`/hr/payroll-runs/${run.id}/cash-list`) };
    }
  }
  return null;
}

for (const locale of ['ar', 'en'] as const) {
  test(`cash list (${locale}, phone): the list and its print preview never scroll sideways, at 390 and 320px`, async ({ page }) => {
    const api = await Api.asAdmin();
    const found = await approvedRunWithCash(api).finally(() => api.dispose());
    test.skip(found === null, 'no approved run pays anyone in cash');
    await signIn(page, locale);
    await page.goto(`/${locale}/payroll/${found!.run.id}/cash-list`);
    await expect(page.getByTestId('cash-list-count')).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ media: 'screen' });
      await expectNoHorizontalScroll(page);
      await page.emulateMedia({ media: 'print' });
      await expectNoHorizontalScroll(page);
      // Each cash employee is listed (stacked on a phone), with the total.
      await expect(page.locator('[data-cash-list-stacked] li')).toHaveCount(found!.cash.items.length);
    }
    await page.emulateMedia({ media: 'screen' });
  });
}

test('employee form (ar, phone): Bank with no bank details is refused, and the error shows above the Save bar', async ({ page }, info) => {
  const api = await Api.asAdmin();
  const found = await approvedRunWithCash(api);
  test.skip(found === null, 'no employee paid in cash to switch');
  const code = found!.cash.items[0]!.employeeCode;
  const [employee] = await api.get<EmployeeSummary[]>('/hr/employees', { search: code, limit: 1 });
  const detail = employee
    ? await api.get<{ bankAccountNumber?: string | null; iban?: string | null }>(`/hr/employees/${employee.id}`)
    : null;
  await api.dispose();
  test.skip(!employee || Boolean(detail?.bankAccountNumber || detail?.iban), 'the cash employee has bank details on file');

  await signIn(page, 'ar');
  await page.goto(`/ar/employees/${employee!.id}/edit`);
  const method = page.getByRole('combobox', { name: new RegExp(t('ar', 'employees.fields.paymentMethod')) });
  await method.scrollIntoViewIfNeeded();
  await method.click();
  await page.getByRole('option', { name: t('ar', 'common.enums.paymentMethod.BANK'), exact: true }).click();
  await page.getByRole('button', { name: t('ar', 'employees.edit.submit'), exact: true }).click();

  const error = page.getByText(t('ar', 'employees.errors.bankDetailsRequired'), { exact: true });
  await expect(error).toBeVisible();
  // Let the focus scroll finish, then: the point at the error's centre is the error itself, not the
  // sticky Save bar over it.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const covered = await error.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !(top && (el === top || el.contains(top)));
  });
  expect(covered).toBe(false);
  await shoot(page, info, 'payment-method-error');
});
