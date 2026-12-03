import { expect, type Page, type TestInfo } from '@playwright/test';
import { JobStatus, type Job, type JobsPage, type Language } from '@school-erp/shared';
import { Api } from './api';
import { t } from './i18n';
import { expectNoHorizontalScroll, searchField, settle, shoot } from './ui';

/*
 * Recruitment → Jobs and the job form (plan T10). Reached by URL: the menu entry comes with T14.
 * Shared by the desktop (EN) and phone (AR) specs.
 */

const SKELETON_JOB = 'Skeleton check job';
const SKELETON_OPEN_JOB = 'Skeleton check open job';

/**
 * The jobs the skeleton spec opens (`recruitment-job-edit`, `recruitment-job-edit-open`): a draft and
 * an Open job, no questions, no deadline — each form's loaded shape is the one its skeleton draws
 * (the route's layout tells the skeleton the status). Made once through the API and kept.
 */
export async function skeletonJobs(api: Api): Promise<{ draft: Pick<Job, 'id'>; open: Pick<Job, 'id'> }> {
  const find = async (title: string, status: JobStatus) =>
    (await api.get<JobsPage>('/recruitment/jobs', { search: title, status, limit: 5 })).items.find(
      (j) => j.titleEn === title,
    );
  const draft =
    (await find(SKELETON_JOB, JobStatus.DRAFT)) ??
    (await api.post<Job>('/recruitment/jobs', { titleEn: SKELETON_JOB, titleAr: 'وظيفة فحص الهيكل', openings: 1 }));
  let open = await find(SKELETON_OPEN_JOB, JobStatus.OPEN);
  if (!open) {
    const [department] = await api.get<{ id: string }[]>('/hr/departments', { limit: 1 });
    const made = await api.post<Job>('/recruitment/jobs', {
      titleEn: SKELETON_OPEN_JOB,
      titleAr: 'وظيفة فحص الهيكل المفتوحة',
      departmentId: department?.id ?? null,
      employmentType: 'FULL_TIME',
      openings: 1,
      descriptionEn: 'Kept for the skeleton check.',
    });
    open = await api.post<Job>(`/recruitment/jobs/${made.id}/publish`);
  }
  return { draft, open };
}

/** A job row's ⋯ menu ("Actions for <title>"), on the table or its phone card — whichever shows. */
function rowMenu(page: Page, locale: Language, title: string) {
  return page.getByRole('button', { name: t(locale, 'ui.table.actionsFor', { name: title }), exact: true }).filter({ visible: true }).first();
}

/**
 * The flow (scenario 1, `job_publish_validates_fields_and_deadline`, through the screens): the list,
 * New job, Publish with nothing filled — every gap under its field, nothing sent — then the titles,
 * department, employment type, a description and a question, and Publish: the job is Open on the
 * list with its days left. Then Close from the row's ⋯, confirmed: Closed, and Reopen is offered.
 */
export async function checkJobs(page: Page, info: TestInfo, locale: Language, tag: string): Promise<void> {
  const stamp = Date.now().toString(36);
  const titleEn = `Maths teacher ${stamp}`;
  const titleAr = `معلم رياضيات ${stamp}`;
  const title = locale === 'ar' ? titleAr : titleEn;
  const api = await Api.asAdmin();
  try {
    // ── The list ────────────────────────────────────────────────────────────
    await page.goto(`/${locale}/recruitment/jobs`);
    await expect(page.getByRole('heading', { level: 1, name: t(locale, 'recruitment.jobs.title') })).toBeVisible();
    await expect(page.getByTestId('jobs-count')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `jobs-list-${tag}`);

    // ── New job: Publish with nothing filled shows every gap, sends nothing ──
    await page.getByRole('link', { name: t(locale, 'recruitment.jobs.add') }).first().click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/recruitment/jobs/new$`));
    await expect(page.getByRole('heading', { level: 1, name: t(locale, 'recruitment.jobs.form.newTitle') })).toBeVisible();
    await shoot(page, info, `job-new-${tag}`);
    const before = (await api.get<JobsPage>('/recruitment/jobs', { limit: 1 })).total;
    await page.getByRole('button', { name: t(locale, 'recruitment.jobs.form.publish'), exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: t(locale, 'recruitment.jobs.form.errors.fixBelow') })).toBeVisible();
    await expect(page.getByText(t(locale, 'ui.form.required')).first()).toBeVisible();
    await expect(page.getByText(t(locale, 'recruitment.jobs.form.errors.description')).first()).toBeVisible();
    await expect(page).toHaveURL(/\/new$/);
    expect((await api.get<JobsPage>('/recruitment/jobs', { limit: 1 })).total).toBe(before);
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `job-new-errors-${tag}`);

    // ── Fill what publishing needs, add a question, publish ─────────────────
    await page.getByRole('textbox', { name: t(locale, 'recruitment.jobs.form.fields.titleEn') }).fill(titleEn);
    await page.getByRole('textbox', { name: t(locale, 'recruitment.jobs.form.fields.titleAr') }).fill(titleAr);
    await page.getByRole('combobox', { name: t(locale, 'recruitment.jobs.form.fields.department'), exact: true }).click();
    await page.getByRole('option').first().click();
    await page.getByRole('combobox', { name: t(locale, 'recruitment.jobs.form.fields.employmentType'), exact: true }).click();
    await page.getByRole('option', { name: t(locale, 'common.enums.workSystem.FULL_TIME'), exact: true }).click();
    await page
      .getByRole('textbox', { name: t(locale, 'recruitment.jobs.form.fields.descriptionEn') })
      .fill('We are looking for a maths teacher.\n\n- A degree in mathematics\n- Two years of teaching');
    await page.getByRole('button', { name: t(locale, 'recruitment.jobs.form.preview.show') }).click();
    await expect(page.getByTestId('job-preview').getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: t(locale, 'recruitment.jobs.form.questions.add') }).click();
    await page.getByRole('textbox', { name: t(locale, 'recruitment.jobs.form.questions.labelEn') }).fill('Do you hold a teaching licence?');
    await page.getByRole('textbox', { name: t(locale, 'recruitment.jobs.form.questions.labelAr') }).fill('هل لديك رخصة تدريس؟');
    await settle(page);
    await shoot(page, info, `job-new-filled-${tag}`);
    await page.getByRole('button', { name: t(locale, 'recruitment.jobs.form.publish'), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/recruitment/jobs$`));

    // ── On the list: Open, found by its title ───────────────────────────────
    await searchField(page, t(locale, 'recruitment.jobs.list.searchLabel')).fill(stamp);
    await expect(page).toHaveURL(new RegExp(`search=${stamp}`));
    await expect(page.getByTestId('jobs-count')).toHaveText(t(locale, 'recruitment.jobs.list.count', { count: 1 }));
    await expect(page.getByText(title, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(t(locale, 'recruitment.jobStatus.OPEN'), { exact: true }).filter({ visible: true }).first()).toBeVisible();
    const [saved] = (await api.get<JobsPage>('/recruitment/jobs', { search: stamp })).items;
    expect(saved?.status).toBe(JobStatus.OPEN);
    const job = await api.get<Job>(`/recruitment/jobs/${saved!.id}`);
    expect(job.questions).toHaveLength(1);

    // ── Close it from the row's ⋯, confirmed ────────────────────────────────
    await rowMenu(page, locale, title).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText([
      t(locale, 'recruitment.jobs.actions.edit'),
      t(locale, 'recruitment.jobs.actions.close'),
      t(locale, 'recruitment.jobs.actions.copy'),
    ]);
    await menu.getByRole('menuitem', { name: t(locale, 'recruitment.jobs.actions.close') }).click();
    const dialog = page.getByRole('dialog', { name: t(locale, 'recruitment.jobs.confirm.closeTitle', { title }) });
    await expect(dialog).toBeVisible();
    await settle(page);
    await shoot(page, info, `job-close-confirm-${tag}`);
    await dialog.getByRole('button', { name: t(locale, 'recruitment.jobs.confirm.close'), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(t(locale, 'recruitment.jobStatus.CLOSED'), { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await rowMenu(page, locale, title).click();
    await expect(page.getByRole('menu').getByRole('menuitem', { name: t(locale, 'recruitment.jobs.actions.reopen') })).toBeVisible();
    await page.keyboard.press('Escape');
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `jobs-list-closed-${tag}`);
  } finally {
    // Leave nothing open behind (dev isn't littered with smoke jobs): this run's job, closed then
    // archived through the API, whatever step the flow stopped at. A draft left by a failed run is deleted.
    for (const job of (await api.get<JobsPage>('/recruitment/jobs', { search: stamp, limit: 10 })).items) {
      if (job.status === JobStatus.DRAFT) {
        await api.delete(`/recruitment/jobs/${job.id}`);
        continue;
      }
      if (job.status === JobStatus.OPEN) await api.post(`/recruitment/jobs/${job.id}/close`);
      if (job.status !== JobStatus.ARCHIVED) await api.post(`/recruitment/jobs/${job.id}/archive`);
    }
    await api.dispose();
  }
}
