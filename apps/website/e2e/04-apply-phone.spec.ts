import { expect, test } from '@playwright/test';
import { fillApplication, NOT_A_CV, runEmail } from './support/apply';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { jobUrl, smokeJobs } from './support/jobs';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `phone-ar`. The application form (plan T18) in Arabic at phone width (390px):
 * right-to-left, one column, Apply from the job page's bottom bar, errors kept, the CV picker's
 * reason, a real submission → the confirmation, and "Form expired" keeping the answers. No sideways
 * scroll, no CSP violation, console error, cookie or request to another origin.
 */

const jobs = smokeJobs();

test('apply, Arabic, phone: the form, errors kept, the CV picker, sent → the confirmation', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;

  await page.goto(jobUrl('ar', job));
  await page.getByTestId('job-apply-bar').click();
  await expect(page).toHaveURL(`${jobUrl('ar', job)}/apply`);
  const res = await page.goto(`${jobUrl('ar', job)}/apply`);
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`التقديم على ${job.titleAr}`);
  await expect(page.getByTestId('apply-questions')).toContainText('هل يمكنك البدء في فبراير؟');
  await expect(page.getByTestId('consent-notice-link')).toHaveAttribute('href', '/ar/privacy');
  // One column on a phone: the email sits under the phone, not beside it.
  const phone = await page.getByTestId('field-phone').boundingBox();
  const email = await page.getByTestId('field-email').boundingBox();
  expect(email!.y).toBeGreaterThan(phone!.y + phone!.height);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-empty-phone-ar.png', fullPage: true });

  await page.getByTestId('field-fullName').fill('مريم عادل');
  await page.getByTestId('apply-submit').click();
  await expect(page.getByTestId('apply-banner')).toHaveText('راجع الحقول المحددة قبل الإرسال.');
  await expect(page.getByTestId('error-phone')).toHaveText('اكتب رقم الموبايل.');
  await expect(page.getByTestId('field-fullName')).toHaveValue('مريم عادل');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-errors-phone-ar.png', fullPage: true });

  await page.getByTestId('field-cv').setInputFiles(NOT_A_CV);
  await expect(page.getByTestId('error-cv')).toHaveText('اختر ملف PDF أو Word (.docx).');
  await page.getByTestId('apply-cv').screenshot({ path: 'e2e/screenshots/apply-cv-error-phone-ar.png' });

  await fillApplication(page, { name: 'مريم عادل', phone: '٠١٠ ١٢٣٤ ٥٦٧٨', email: runEmail('ar'), answer: '٦', yes: 'نعم' });
  await page.getByTestId('apply-submit').click();
  await expect(page).toHaveURL(`${jobUrl('ar', job)}/thanks`, { timeout: 30_000 });
  await expect(page.getByTestId('thanks-body')).toHaveText(`شكرًا لك — استلمنا طلبك لوظيفة ${job.titleAr}.`);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-thanks-phone-ar.png', fullPage: true });

  await expectClean(page, problems);
});

test('apply, Arabic, phone: "Form expired" keeps every answer', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;

  await page.route('**/careers/api/form-token*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: `v1.${job.publicId}.1.tampered` }) }),
  );
  await page.goto(`${jobUrl('ar', job)}/apply`);
  const email = runEmail('ar-expired');
  await fillApplication(page, { name: 'سارة حسن', phone: '01001234567', email, answer: '3', yes: 'لا' });
  await page.getByTestId('apply-submit').click();
  await expect(page.getByTestId('apply-banner')).toHaveAttribute('data-kind', 'expired');
  await expect(page.getByTestId('field-email')).toHaveValue(email);
  await expect(page.getByTestId('field-consent')).toBeChecked();
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-expired-phone-ar.png', fullPage: true });

  problems.errors = problems.errors.filter((e) => !/status of 400/.test(e));
  await expectClean(page, problems);
});
