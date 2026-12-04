import { expect, test } from '@playwright/test';
import { fillApplication, NOT_A_CV, runEmail } from './support/apply';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { jobUrl, smokeJobs } from './support/jobs';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. The application form (plan T18) in English at desktop width, against the
 * real ERP with the smoke job that has two questions (`support/jobs.ts`): Apply from the job page,
 * the empty form, errors shown under their fields with the answers kept, the CV picker refusing a
 * picture at once, a real submission → the confirmation; and the "Form expired" state keeping every
 * answer and sending on the next press. Each page has the nonce CSP and the security headers, no
 * sideways scroll, and no CSP violation, console error, cookie or request to another origin.
 */

const jobs = smokeJobs();

test('apply, English, desktop: the form, errors kept, the CV picker, sent → the confirmation', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;

  await page.goto(jobUrl('en', job));
  await page.getByTestId('job-apply').click();
  await expect(page).toHaveURL(`${jobUrl('en', job)}/apply`);
  const res = await page.goto(`${jobUrl('en', job)}/apply`);
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Applying for ${job.titleEn}`);
  await expect(page.getByTestId('apply-questions')).toContainText('How many years have you taught IGCSE mathematics?');
  await expect(page.getByTestId('consent-notice-link')).toHaveAttribute('href', '/en/privacy');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-empty-desktop-en.png', fullPage: true });

  // Sent half-filled: every problem under its field, the summary on top, what was typed kept.
  await page.getByTestId('field-fullName').fill('Mariam Adel');
  await page.getByTestId('field-phone').fill('010-abc');
  await page.getByTestId('apply-submit').click();
  await expect(page.getByTestId('apply-banner')).toHaveText('Check the highlighted fields before sending.');
  await expect(page.getByTestId('error-phone')).toContainText('Enter a mobile number');
  await expect(page.getByTestId('error-email')).toHaveText('Enter your email address.');
  await expect(page.getByTestId('error-cv')).toHaveText('Choose your CV.');
  await expect(page.getByTestId('error-consent')).toBeVisible();
  await expect(page.getByTestId('field-fullName')).toHaveValue('Mariam Adel');
  await expect(page.getByTestId('field-phone')).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: 'e2e/screenshots/apply-errors-desktop-en.png', fullPage: true });

  // The CV picker refuses a picture at once, with the reason.
  await page.getByTestId('field-cv').setInputFiles(NOT_A_CV);
  await expect(page.getByTestId('error-cv')).toHaveText('Choose a PDF or Word (.docx) file.');
  await page.getByTestId('apply-cv').screenshot({ path: 'e2e/screenshots/apply-cv-error-desktop-en.png' });

  // Filled properly → the confirmation (the form waits out the 3 s time check itself).
  await fillApplication(page, { name: 'Mariam Adel', phone: '010 1234 5678', email: runEmail('en'), answer: '6', yes: 'Yes' });
  await expect(page.getByTestId('error-cv')).toHaveCount(0);
  await page.getByTestId('apply-submit').click();
  await expect(page).toHaveURL(`${jobUrl('en', job)}/thanks`, { timeout: 30_000 });
  await expect(page.getByTestId('thanks-body')).toHaveText(`Thank you — we received your application for ${job.titleEn}.`);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/apply-thanks-desktop-en.png', fullPage: true });

  await expectClean(page, problems);
});

test('apply, English, desktop: "Form expired" keeps every answer; the next press sends', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;

  // A token the server can't have signed: the submission comes back "Form expired" with a fresh one.
  await page.route('**/careers/api/form-token*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: `v1.${job.publicId}.1.tampered` }) }),
  );
  await page.goto(`${jobUrl('en', job)}/apply`);
  const email = runEmail('en-expired');
  await fillApplication(page, { name: 'Sara Hassan', phone: '+20 100 123 4567', email, answer: '3', yes: 'No' });
  await page.getByTestId('apply-submit').click();
  await expect(page.getByTestId('apply-banner')).toHaveAttribute('data-kind', 'expired');
  await expect(page.getByTestId('apply-banner')).toHaveText('This form expired. Your answers are kept — press Send application again.');
  await expect(page.getByTestId('field-email')).toHaveValue(email);
  await expect(page.getByTestId('cv-name')).toHaveText('cv.pdf');
  await expect(page.getByTestId('field-consent')).toBeChecked();
  await page.screenshot({ path: 'e2e/screenshots/apply-expired-desktop-en.png', fullPage: true });

  await page.getByTestId('apply-submit').click();
  await expect(page).toHaveURL(`${jobUrl('en', job)}/thanks`, { timeout: 30_000 });

  // The expired answer is a 400 the browser logs; nothing else may be.
  problems.errors = problems.errors.filter((e) => !/status of 400/.test(e));
  await expectClean(page, problems);
});
