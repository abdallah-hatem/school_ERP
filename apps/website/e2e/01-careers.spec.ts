import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { jobUrl, smokeJobs } from './support/jobs';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. The careers pages in English at desktop width (T17), against the real ERP
 * with the smoke jobs (`support/jobs.ts`: two open — one with a long title and only an Arabic
 * description — and one closed): the list, a job page with its `JobPosting` JSON-LD, the closed
 * state, a job that isn't there, and the SEO plumbing (canonical, hreflang, sitemap, robots). Each
 * page carries the nonce CSP and the security headers, has no sideways scroll, and loads with no
 * CSP violation, console error, cookie or request to another origin.
 */

const jobs = smokeJobs();

test('careers list, English, desktop: the open jobs, language routing, headers, hreflang', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);

  // `/` goes to the default language's careers page.
  await page.goto('/');
  await expect(page).toHaveURL(/\/en\/careers$/);

  const res = await page.goto('/en/careers');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join our team');
  await expect(page.getByTestId('school-name')).not.toBeEmpty();
  await expect(page.getByTestId('careers-empty')).toHaveCount(0);
  await expect(page.getByTestId('careers-count')).toHaveText(/^\d+ open positions?$/);

  // The open smoke jobs are listed (each row links to its page); the closed one is not.
  const rows = page.getByTestId('job-row');
  await expect(rows.filter({ hasText: jobs!.open.titleEn })).toHaveAttribute('href', jobUrl('en', jobs!.open));
  await expect(rows.filter({ hasText: jobs!.long.titleEn })).toBeVisible();
  await expect(rows.filter({ hasText: jobs!.closed.titleEn })).toHaveCount(0);
  // The long-title job closes in 5 days: its date says so in burgundy terms ("5 days left").
  await expect(rows.filter({ hasText: jobs!.long.titleEn })).toContainText('5 days left');
  await expect(rows.filter({ hasText: jobs!.open.titleEn })).toContainText('Full-time');

  // Canonical and hreflang from PUBLIC_BASE_URL.
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${baseURL}/en/careers`);
  await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveAttribute('href', `${baseURL}/ar/careers`);
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', `${baseURL}/en/careers`);
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1);
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

  // A1's faces load from this origin (next/font, font-src 'self').
  const loadedFaces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').length;
  });
  expect(loadedFaces).toBeGreaterThan(0);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/careers-desktop-en.png', fullPage: true });

  // The language switch keeps the page.
  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/ar\/careers$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await expectClean(page, problems);
});

test('a job page: its text, facts, Apply, JSON-LD; a wrong slug redirects', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const job = jobs!.open;

  await page.goto('/en/careers');
  await page.getByTestId('job-row').filter({ hasText: job.titleEn }).click();
  await expect(page).toHaveURL(new RegExp(`${jobUrl('en', job)}$`));
  const res = await page.goto(jobUrl('en', job));
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(job.titleEn);
  await expect(page.getByRole('heading', { level: 2, name: 'About the role' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'What you need' })).toBeVisible();
  // Paragraphs and "- " bullets; HR's markup shows as text, never as elements.
  await expect(page.getByTestId('job-description').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('job-requirements').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('job-requirements')).toContainText('Writes <b>clear</b> reports <script>alert(1)</script>.');
  await expect(page.locator('#main b, #main script')).toHaveCount(0);
  await expect(page.getByTestId('job-facts')).toContainText('Openings');
  await expect(page.getByTestId('job-deadline')).toContainText('20 days left');
  await expect(page.getByTestId('job-apply')).toHaveAttribute('href', `${jobUrl('en', job)}/apply`);

  // SEO: indexable, canonical and hreflang, and a JobPosting.
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${baseURL}${jobUrl('en', job)}`);
  await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveAttribute('href', `${baseURL}${jobUrl('ar', job)}`);
  const ld = JSON.parse((await page.getByTestId('job-posting-jsonld').textContent()) ?? '{}') as Record<string, unknown>;
  expect(ld['@type']).toBe('JobPosting');
  expect(ld.title).toBe(job.titleEn);
  expect(ld.employmentType).toBe('FULL_TIME');
  expect(ld.directApply).toBe(true);
  expect(ld.validThrough).toMatch(/^\d{4}-\d{2}-\d{2}T23:59:59\+0[23]:00$/);
  expect(ld.url).toBe(`${baseURL}${jobUrl('en', job)}`);
  expect(ld.description).toContain('<script>alert(1)</script>');
  expect((await page.content()).includes('</script><script>alert(1)')).toBe(false);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-desktop-en.png', fullPage: true });

  // The slug is cosmetic: a wrong one lands on the job's own address.
  await page.goto(`/en/careers/${job.publicId}-not-the-slug`);
  await expect(page).toHaveURL(new RegExp(`${jobUrl('en', job)}$`));

  await expectClean(page, problems);
});

test('a long title, and a description only in Arabic, on the English page', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  await page.goto(jobUrl('en', jobs!.long));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(jobs!.long.titleEn);
  // Shown in Arabic, right to left, and said so.
  const description = page.getByTestId('job-description');
  await expect(description.locator('[lang="ar"][dir="rtl"]')).toBeVisible();
  await expect(description).toContainText('Written in Arabic only');
  await expect(page.getByTestId('job-facts')).toContainText('Part-time, 3 days a week');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-long-title-desktop-en.png', fullPage: true });
  await expectClean(page, problems);
});

test('a closed job: said so, no Apply, noindex, no JSON-LD', async ({ page, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const problems = await watch(page, baseURL!);
  const res = await page.goto(jobUrl('en', jobs!.closed));
  expect(res?.status()).toBe(200);
  await expect(page.getByTestId('job-closed')).toContainText('It stopped accepting applications on');
  await expect(page.getByTestId('job-closed')).toContainText(/\d{1,2}:\d{2}\s(AM|PM)/);
  await expect(page.getByTestId('job-apply')).toHaveCount(0);
  await expect(page.getByTestId('job-posting-jsonld')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-closed-desktop-en.png', fullPage: true });
  await expectClean(page, problems);
});

test('a job that isn’t there answers 404 with the job’s not-found page', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  for (const path of ['/en/careers/zz00zz00-no-such-job', '/en/careers/not-a-job']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expectSecureResponse(page, res);
    await expect(page.getByTestId('job-not-found')).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'See open jobs' })).toHaveAttribute('href', '/en/careers');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-not-found-desktop-en.png', fullPage: true });
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
});

test('sitemap.xml lists the open jobs in both languages; robots.txt names it', async ({ request, baseURL }) => {
  test.skip(!jobs, 'needs the ERP (pnpm smoke)');
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  for (const locale of ['en', 'ar'] as const) {
    expect(xml).toContain(`<loc>${baseURL}/${locale}/careers</loc>`);
    expect(xml).toContain(`<loc>${baseURL}${jobUrl(locale, jobs!.open)}</loc>`);
    expect(xml).toContain(`<loc>${baseURL}${jobUrl(locale, jobs!.long)}</loc>`);
  }
  expect(xml).not.toContain(jobs!.closed.publicId);

  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  const txt = await robots.text();
  expect(txt).toContain('Allow: /');
  expect(txt).toContain(`Sitemap: ${baseURL}/sitemap.xml`);
});

test('an unknown address answers 404 with the not-found page under the same policy', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  const res = await page.goto('/en/no-such-page');
  expect(res?.status()).toBe(404);
  await expectSecureResponse(page, res);
  await expect(page.getByTestId('not-found')).toBeVisible();
  await expectNoHorizontalScroll(page);
  // The browser logs the 404 document itself as a console error; the rest must be clean.
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
});

test('the favicon is the site’s own icon, not a page', async ({ request }) => {
  const res = await request.get('/favicon.ico');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/^image\//);
});
