import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { jobUrl, smokeJobs } from './support/jobs';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `phone-ar`. The careers pages in Arabic at phone width (390px), with the smoke jobs
 * (`support/jobs.ts`): right-to-left, A1's Arabic faces, the phone layout (the job's card before
 * its text, Apply in a bar along the bottom), no sideways scroll, and no CSP violation, console
 * error, cookie or request to another origin.
 */

const jobs = smokeJobs();

test('careers list, Arabic, phone: RTL, the open jobs, no scroll, no CSP violation', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);

  const res = await page.goto('/ar/careers');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);

  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('انضم إلى فريقنا');
  await expect(page.getByTestId('school-name')).not.toBeEmpty();
  await expect(page.getByTestId('careers-count')).toBeVisible();
  const row = page.getByTestId('job-row').filter({ hasText: jobs!.open.titleAr });
  await expect(row).toHaveAttribute('href', jobUrl('ar', jobs!.open));
  await expect(row).toContainText('دوام كامل');
  await expect(page.getByTestId('job-row').filter({ hasText: jobs!.closed.titleAr })).toHaveCount(0);
  // A1's faces load from this origin (next/font, font-src 'self').
  const loadedFaces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').length;
  });
  expect(loadedFaces).toBeGreaterThan(0);

  // The header's start is on the right in RTL: the language switch sits left of the school's name.
  const name = await page.getByTestId('school-name').boundingBox();
  const lang = await page.getByTestId('language-switch').boundingBox();
  expect(lang!.x).toBeLessThan(name!.x);
  // The phone row: the date drops under the facts, on the row's start (right) side.
  const title = await row.locator('h3').boundingBox();
  const rowBox = await row.boundingBox();
  expect(title!.x + title!.width).toBeGreaterThan(rowBox!.x + rowBox!.width - 40);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/careers-phone-ar.png', fullPage: true });

  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/en\/careers$/);
  await expectNoHorizontalScroll(page);

  await expectClean(page, problems);
});

test('a job page, Arabic, phone: the card first, Apply in the bottom bar', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;
  const res = await page.goto(jobUrl('ar', job));
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(job.titleAr);
  await expect(page.getByRole('heading', { level: 2, name: 'عن الوظيفة' })).toBeVisible();

  // The key facts come before the text on a phone; the card's own Apply hides for the bar's.
  const side = await page.getByTestId('job-side').boundingBox();
  const article = await page.getByTestId('job-article').boundingBox();
  expect(side!.y).toBeLessThan(article!.y);
  await expect(page.getByTestId('job-apply')).toBeHidden();
  const bar = page.getByTestId('job-apply-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('href', `${jobUrl('ar', job)}/apply`);
  // The bar stays in reach at the bottom of the screen.
  const barBox = await bar.boundingBox();
  expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(844);
  expect(barBox!.y).toBeGreaterThan(844 - 120);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-phone-ar.png', fullPage: true });

  // The long title wraps without pushing the page sideways.
  await page.goto(jobUrl('ar', jobs!.long));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(jobs!.long.titleAr);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-long-title-phone-ar.png', fullPage: true });

  await expectClean(page, problems);
});
