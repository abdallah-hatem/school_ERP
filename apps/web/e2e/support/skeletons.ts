import { streamSettled } from './stream';
import { expect, request, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { AccountingPayrollStatus, monthOf, PAGINATION, PayrollStatus, PenaltyStatus, type AccountingPayrollMonthSummary, type Language, type PayrollRun, type PayrollRunSummary, type EmployeeSummary, type PenaltyRecord, type UserAccount } from '@school-erp/shared';
import { join } from 'node:path';
import { Api } from './api';
import { penaltiesListPath } from './penalties';
import { skeletonApplication } from './recruitment-applications';
import { skeletonHiredApplication } from './recruitment-hire';
import { skeletonJobs } from './recruitment-jobs';
import { SKELETON_SCREENS, type SkeletonScreenName } from './skeleton-screens';
import { diff, tolerance, type MeasuredBlock } from './skeleton-diff';

export { SKELETON_SCREENS, type SkeletonScreenName } from './skeleton-screens';
import { env } from './env';
import { adminAccount, makeUser, rolesByKey } from './access';
import { signIn } from './ui';

/*
 * Skeletons match the screens they stand in for (owner, 2026-11-18): any change to a component
 * that doesn't update its skeleton fails here.
 *
 * Both sides mark their main content blocks with `data-skeleton-block="<name>"` (PageHeader,
 * DataTable, StatTile, FormActionBar and the screen's own cards carry it, so a skeleton built
 * from them is marked for free). For each screen this reads the blocks twice:
 *
 *   - the skeleton: the server's first paint with JavaScript off. The route's `loading.tsx` (or a
 *     Suspense fallback, or a client section's loading state) is streamed first and the real
 *     content arrives hidden, swapped in by a script that never runs — so the skeleton stays.
 *   - the loaded screen: the same URL with JavaScript on, once nothing in `#main` is aria-busy.
 *
 * and expects the same blocks in the same order, each as wide and as tall as the other within
 * tolerance() — table rows and list cards ±2px (skeleton-diff.ts). A list's items carry `data-skeleton-each` too: a run of them counts once, as tall
 * as its shortest item (how many arrive, and whose name wraps, is data). `data-skeleton-measure="width"` on a block compares its
 * width only (a list whose height follows its row count); `data-skeleton-measure="tight"` holds its height to ±4px (a
 * card whose height the skeleton knows, such as an application's stage card: a few bars more or less jump the page).
 */

export { allowed, diff, isRowLike, ROW_TOLERANCE, tolerance, type MeasuredBlock } from './skeleton-diff';

async function blocksOf(page: Page): Promise<MeasuredBlock[]> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.evaluate(() => {
    const out: { name: string; width: number; height: number; measure: 'size' | 'width' | 'tight'; each: boolean; text: string }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#main [data-skeleton-block]'))) {
      const r = el.getBoundingClientRect();
      // Not drawn: the other view of a table (cards on desktop), a hidden streamed tree.
      if (r.width === 0 || r.height === 0) continue;
      const name = el.dataset.skeletonBlock ?? '';
      // One of many (a row, a card in a list): one entry for the run, as tall as its shortest item —
      // a skeleton row traces a plain row, not one whose name or chips wrap onto a second line.
      const each = el.hasAttribute('data-skeleton-each');
      const last = out.at(-1);
      if (each && last?.name === name) {
        last.height = Math.min(last.height, Math.round(r.height * 10) / 10);
        continue;
      }
      out.push({
        name,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        measure: el.dataset.skeletonMeasure === 'width' ? 'width' : el.dataset.skeletonMeasure === 'tight' ? 'tight' : 'size',
        each,
        text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160),
      });
    }
    return out;
  });
}

/** The page has nothing left to load: no busy region, images decoded, the network quiet. */
async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#main [aria-busy="true"]')).toHaveCount(0);
  // Streamed content first lands in a hidden copy (`div[hidden][id^="S:"]`) until React swaps it
  // in; a lazy image in that copy never loads. Wait for the swap, then for the images on screen. A
  // lazy image below the fold (an employee photo on a long list) never loads either until scrolled
  // to; its box has a fixed size, so it can't move anything we measure.
  await streamSettled(page);
  await page.waitForFunction(() =>
    Array.from(document.images).every((img) => {
      if (img.complete || img.closest('div[hidden][id^="S:"]') !== null) return true;
      const r = img.getBoundingClientRect();
      const onScreen = r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      return img.loading === 'lazy' && !onScreen;
    }),
  );
}

export interface SkeletonScreen {
  name: string;
  /** Path after `/<locale>`, e.g. `/employees`. */
  path: string;
}


/** Measures one screen in one language and returns the readable mismatches (empty = they match). */
export async function compareScreen(browser: Browser, page: Page, locale: Language, screen: SkeletonScreen, info: TestInfo) {
  const url = `/${locale}${screen.path}`;
  const noScript = await browser.newContext({
    storageState: await page.context().storageState(),
    javaScriptEnabled: false,
    viewport: page.viewportSize(),
    // The loaded page's device (the phone's 3× pixels, touch), so text is laid out at the same
    // pixel density on both sides and a sentence near a tile's edge wraps alike (CI 2026-11-21: the
    // run's deductions sentence took 5 lines in the 1× skeleton, 4 on the 3× loaded page).
    deviceScaleFactor: info.project.use.deviceScaleFactor ?? 1,
    isMobile: info.project.use.isMobile ?? false,
    hasTouch: info.project.use.hasTouch ?? false,
    locale: locale === 'ar' ? 'ar-EG' : 'en-US',
    baseURL: new URL(page.url()).origin,
  });
  try {
    const skeletonPage = await noScript.newPage();
    await skeletonPage.goto(url);
    await expect(skeletonPage.locator('#main [aria-busy="true"]').first(), `${screen.name}: a skeleton is drawn`).toBeAttached();
    const skeleton = await blocksOf(skeletonPage);
    const shotDir = `${info.project.name}/skeletons`;
    await skeletonPage.screenshot({ path: shotPath(`${shotDir}/${screen.name}-${locale}-skeleton.png`), fullPage: true });

    await page.goto(url);
    await settled(page);
    const loaded = await blocksOf(page);
    await page.screenshot({ path: shotPath(`${shotDir}/${screen.name}-${locale}-loaded.png`), fullPage: true });

    return [...diff(skeleton, loaded), ...(await compareHeaderAtFit(skeletonPage, page))];
  } finally {
    await noScript.close();
  }
}

/**
 * A header that keeps its title on one line (`PageHeader keepTitleLine`) puts its buttons beside
 * the title only while title + buttons fit, so where it wraps depends on the title — a month's name,
 * a person's. Approved payroll's skeleton wrapped and the loaded header didn't for "December 2026"
 * in Arabic only (CI 2026-12-01): the skeleton's buttons were 2px wider, and only that title came
 * within 2px of the edge. So both are also measured with the header exactly as wide as the loaded
 * title and buttons need on one row (+1px): any skeleton wider than the loaded one wraps there,
 * whatever this month is called. Empty when the header has no such title line or no buttons.
 */
async function compareHeaderAtFit(skeletonPage: Page, page: Page): Promise<string[]> {
  // The drawn header (not the hidden streamed copy of the content).
  const fit = await page.evaluate(() => {
    const header = Array.from(document.querySelectorAll<HTMLElement>('#main [data-skeleton-block="header"]')).find((el) => el.getBoundingClientRect().width > 0);
    const title = header?.querySelector<HTMLElement>('[data-keep-title-line]');
    const actions = header?.querySelector<HTMLElement>('[data-skeleton-block="header-actions"]');
    if (!title || !actions || actions.getBoundingClientRect().width === 0) return null;
    // Each one's width on a row of its own (the title block's flex basis is its content: PageHeader).
    const natural = (el: HTMLElement) => {
      const { width, flex } = el.style;
      el.style.width = 'max-content';
      el.style.flex = 'none';
      const w = el.getBoundingClientRect().width;
      el.style.width = width;
      el.style.flex = flex;
      return w;
    };
    const gap = parseFloat(getComputedStyle(title.parentElement!).columnGap) || 0;
    return Math.ceil(natural(title) + gap + natural(actions)) + 1;
  });
  if (fit === null) return [];
  const heightAt = (p: Page) =>
    p.evaluate((w) => {
      const header = Array.from(document.querySelectorAll<HTMLElement>('#main [data-skeleton-block="header"]')).find((el) => el.getBoundingClientRect().width > 0);
      if (!header) return 0;
      header.style.width = `${w}px`;
      header.style.maxWidth = 'none';
      return Math.round(header.getBoundingClientRect().height * 10) / 10;
    }, fit);
  const skeleton = await heightAt(skeletonPage);
  const loaded = await heightAt(page);
  const limit = tolerance(skeleton, loaded);
  return Math.abs(skeleton - loaded) > limit
    ? [`header at its one-row width (${fit}px): skeleton ${skeleton} vs loaded ${loaded} tall (±${Math.round(limit * 10) / 10}) — the skeleton's title or buttons are wider than the loaded ones`]
    : [];
}

function shotPath(name: string): string {
  return join(__dirname, '..', 'screenshots', name);
}

/** A new account that has already chosen its own password (no "must choose" note on its page). */
async function settledUser(api: Api, roleId: string): Promise<UserAccount> {
  const user = await makeUser(api, { name: 'Skeleton Check', roleIds: [roleId] });
  const ctx = await request.newContext({ baseURL: env.apiUrl });
  try {
    const login = await ctx.post('/auth/login', { data: { email: user.email, password: user.password } });
    expect(login.ok(), 'skeleton spec: the new user signs in').toBe(true);
    const set = await ctx.post('/account/password', { data: { newPassword: `Own-${Date.now()}-Pass9` } });
    expect(set.ok(), 'skeleton spec: the new user sets their own password').toBe(true);
  } finally {
    await ctx.dispose();
  }
  return user;
}

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * The payroll runs, with at least one approved: when none is (a phone pass, which has no
 * 05-payroll), this month's run — the one 06 fills with penalties, lateness and adjustments, so its
 * tiles read like a school's — is approved as 05 does on desktop, after its pending penalties are
 * approved (§6 refuses a month with pending ones; later specs record penalties on the latest open
 * day, so a locked month is fine). Should that still be refused, the month before last is approved
 * instead, leaving last month's lateness board (checked below) unlocked.
 */
export async function ensureApprovedRun(api: Api): Promise<PayrollRunSummary[]> {
  const list = () => api.get<PayrollRunSummary[]>('/hr/payroll-runs', { limit: PAGINATION.maxLimit });
  const runs = await list();
  const thisMonth = monthOf(new Date());
  // This month's approved run is the one the run skeleton traces (its title names this month). The
  // seed approves earlier months too (the dashboard charts), so "some approved run" isn't enough.
  if (runs.some((r) => r.status === PayrollStatus.APPROVED && r.month === thisMonth)) return runs;
  // Oldest first (§4 approves in date order).
  const pending = (await api.get<PenaltyRecord[]>('/hr/penalties', { status: 'OPEN', limit: PAGINATION.maxLimit }))
    .filter((p) => p.date.startsWith(thisMonth))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const p of pending) {
    // §4 two steps: a penalty still at the stage review is reviewed first (the admin reviews school-wide).
    if (p.status === PenaltyStatus.PENDING_REVIEW) await api.post(`/hr/penalties/${p.id}/review/approve`, {}).catch(() => undefined);
    await api.post(`/hr/penalties/${p.id}/approve`, {}).catch(() => undefined);
  }
  for (const month of [thisMonth, previousMonth(previousMonth(thisMonth))]) {
    const draft = runs.find((r) => r.month === month) ?? (await api.post<PayrollRun>('/hr/payroll-runs', { month }));
    if (draft.status === PayrollStatus.APPROVED) return list();
    try {
      await api.post(`/hr/payroll-runs/${draft.id}/approve`, {});
      return list();
    } catch {
      // 409 PENDING_PENALTIES: try the next month.
    }
  }
  // An earlier month the seed approved still gives the run, payslip and Approved payroll pages.
  if (runs.some((r) => r.status === PayrollStatus.APPROVED)) return runs;
  throw new Error('smoke: no payroll run could be approved for the skeleton checks');
}

let paths: Promise<Record<SkeletonScreenName, string | null>> | null = null;

/** Each screen's path, with real ids from the database the specs run against (read once). */
export function screenPaths(): Promise<Record<SkeletonScreenName, string | null>> {
  paths ??= readPaths();
  return paths;
}

async function readPaths(): Promise<Record<SkeletonScreenName, string | null>> {
  const api = await Api.asAdmin();
  try {
    const employees = await api.get<EmployeeSummary[]>('/hr/employees', { limit: 1 });
    if (!employees[0]) throw new Error('smoke: no employee to open');
    // The profile of someone with a penalty (03-penalties records some), so the Penalties tab
    // shows rows rather than its empty state.
    const penalties = await api.get<PenaltyRecord[]>('/hr/penalties', { limit: 1 });
    const employee = penalties[0]?.employee ?? employees[0];
    // An approved run, as the run skeleton traces (its pill, Export bank sheet, today's rules) and
    // as the payslip and Approved payroll need: 05-payroll approves this month's on desktop; the
    // phone pass (no 05) approves the month before last here: this month stays open for later
    // specs, and last month's lateness board (checked below) stays unlocked.
    const runs = await ensureApprovedRun(api);
    // eslint-disable-next-line local/e2e-explicit-month -- prefers this month's run when 05-payroll approved it, else any approved run; the URL takes that run's own month
    const thisMonth = monthOf(new Date());
    const approved =
      runs.find((r) => r.status === PayrollStatus.APPROVED && r.month === thisMonth) ??
      runs.find((r) => r.status === PayrollStatus.APPROVED);
    // The newest open lateness board before this month: an approved month locks its board (a pill,
    // no Save) — a state the skeleton can't know before the data — and the seed approves the
    // months before this one (the dashboard charts), so step back past them.
    const lockedMonths = new Set(runs.filter((r) => r.status === PayrollStatus.APPROVED).map((r) => r.month));
    let latenessMonth = previousMonth(thisMonth);
    for (let i = 0; i < 36 && lockedMonths.has(latenessMonth); i++) latenessMonth = previousMonth(latenessMonth);
    const run = await api.get<PayrollRun>(`/hr/payroll-runs/${(approved ?? runs[0]!).id}`);
    const line = approved ? run.lines[0] : undefined;
    const admin = await adminAccount(api);
    const roles = await rolesByKey(api);
    // A plain account (one role) besides the admin, as every school has: the Users rows' shape.
    const users = await api.get<UserAccount[]>('/users', { limit: PAGINATION.maxLimit, status: 'active' });
    // A user's page as most are: an active account that isn't the last System admin (whose page
    // adds a "can't deactivate" note).
    const plain = users.find((u) => u.id !== admin.id && !u.mustChangePassword) ?? (await settledUser(api, roles.get('hr_officer')?.id ?? ''));
    const role = roles.get('direct_manager') ?? [...roles.values()][0]!;
    // The History tab compares its pagination too, which shows only with entries: an employee
    // has one from their first write (T28); on an older database, a bus edit put back adds two.
    const history = await api.get<unknown[]>(`/audit/records/employee/${employee.id}`, { limit: 1 });
    if (history.length === 0) {
      const { usesBus } = await api.get<{ usesBus: boolean }>(`/hr/employees/${employee.id}`);
      await api.patch(`/hr/employees/${employee.id}`, { usesBus: !usesBus });
      await api.patch(`/hr/employees/${employee.id}`, { usesBus });
    }
    // Approved payroll: a month still pending transfer, as its skeleton draws it (the pill and
    // the four buttons a pending month shows the admin); none pending, no month check.
    const accountingMonths = await api.get<AccountingPayrollMonthSummary[]>('/accounting/payroll', { limit: PAGINATION.maxLimit });
    const pendingMonth = accountingMonths.find((m) => m.status === AccountingPayrollStatus.PENDING);
    // The seed's contract template (contract templates spec): its editor's skeleton.
    const templates = await api.get<{ id: string }[]>('/hr/contract-templates', { limit: 1 });
    // A draft with no questions, kept for this check (Recruitment → Jobs, plan T10): the list has a
    // row to trace, and its form loads in the shape the skeleton draws.
    const jobs = await skeletonJobs(api);
    // An Open job with one New application, kept for this check (plan T11): its page's tabs and the
    // application's page load in the shape their skeletons draw. None without the website's key
    // (smoke against dev): those five screens are skipped.
    const applied = await skeletonApplication(api);
    // A Hired application without its employee record (plan T12): Create employee record's form.
    const hired = await skeletonHiredApplication(api);
    const e = `/employees/${employee.id}`;
    return {
      dashboard: '',
      employees: '/employees',
      'employee-details': e,
      'employee-contracts': `${e}/contracts`,
      'employee-penalties': `${e}/penalties`,
      'employee-payroll': `${e}/payroll`,
      'employee-history': `${e}/history`,
      'employee-new': '/employees/new',
      'employee-edit': `${e}/edit`,
      contracts: '/contracts',
      'recruitment-jobs': '/recruitment/jobs',
      'recruitment-job-new': '/recruitment/jobs/new',
      'recruitment-job-edit': `/recruitment/jobs/${jobs.draft.id}/edit`,
      'recruitment-job-edit-open': `/recruitment/jobs/${jobs.open.id}/edit`,
      'recruitment-job': applied ? `/recruitment/jobs/${applied.job.id}` : null,
      'recruitment-job-details': applied ? `/recruitment/jobs/${applied.job.id}/details` : null,
      'recruitment-job-history': applied ? `/recruitment/jobs/${applied.job.id}/history` : null,
      'recruitment-application': applied ? `/recruitment/applications/${applied.application.id}` : null,
      'recruitment-application-history': applied ? `/recruitment/applications/${applied.application.id}/history` : null,
      'recruitment-application-employee': hired ? `/recruitment/applications/${hired.id}/employee` : null,
      // The newest month with penalties: the list opens on the current month, empty on its first
      // days (the phone pass records none) — an empty list is a state the skeleton can't know.
      penalties: await penaltiesListPath(api),
      // The newest open month before this one (above): an approved month locks its lateness board
      // and drops its Save button — a state the skeleton can't know.
      lateness: `/lateness?month=${latenessMonth}`,
      payroll: '/payroll',
      'payroll-run': `/payroll/${run.id}`,
      // Every run has entries from its creation (T29), so the History compares its pagination too.
      'payroll-run-history': `/payroll/${run.id}/history`,
      payslip: line ? `/payroll/${run.id}/payslip/${line.id}` : null,
      // §6: the approved run's cash list, when it has someone paid in cash (the seed's guards).
      'payroll-cash-list': approved && (run.paymentSplit?.CASH.employees ?? 0) > 0 ? `/payroll/${run.id}/cash-list` : null,
      // The year of an approved month (its tiles in every state), and that month's statement (§10).
      'payroll-taxes': `/accounting/payroll-taxes?year=${(approved?.month ?? monthOf(new Date())).slice(0, 4)}`,
      'payroll-taxes-month': approved ? `/accounting/payroll-taxes/${approved.month}` : null,
      'accounting-payroll': '/accounting/payroll',
      'accounting-payroll-month': pendingMonth ? `/accounting/payroll/${pendingMonth.month}` : null,
      activity: '/activity',
      users: '/users',
      'user-new': '/users/new',
      'user-edit': `/users/${plain.id}`,
      roles: '/roles',
      'role-new': '/roles/new',
      'role-edit': `/roles/${role.id}`,
      account: '/account',
      'account-notifications': '/account/notifications',
      'settings-school': '/settings?section=school',
      'settings-structure': '/settings?section=structure',
      'settings-lists': '/settings?section=lists',
      'settings-hr-rules': '/settings?section=hrRules',
      'settings-catalogue': '/settings?section=catalogue',
      'settings-contract-templates': '/settings?section=contractTemplates',
      'settings-recruitment': '/settings?section=recruitment',
      'settings-notifications': '/settings?section=notifications',
      'contract-template-new': '/settings/contract-templates/new',
      'contract-template-edit': templates[0] ? `/settings/contract-templates/${templates[0].id}` : null,
    };
  } finally {
    await api.dispose();
  }
}

/**
 * The spec body, shared by the desktop and phone files: one test per screen, each comparing its
 * skeleton with the loaded screen in every language given.
 */
export function defineSkeletonSpecs(locales: readonly Language[]): void {
  for (const name of SKELETON_SCREENS) {
    test(`${name}: the skeleton has the loaded screen's blocks, in order and size`, async ({ page, browser }, info) => {
      const path = (await screenPaths())[name];
      test.skip(path === null, 'no approved payroll run to open (a payslip, a payroll taxes statement, an approved month)');
      await signIn(page, locales[0]!);
      const problems: string[] = [];
      for (const locale of locales) {
        for (const p of await compareScreen(browser, page, locale, { name, path: path! }, info)) problems.push(`[${locale}] ${p}`);
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
