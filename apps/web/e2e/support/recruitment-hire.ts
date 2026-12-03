import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  ApplicationStage,
  JobQuestionType,
  JobStatus,
  MOVE_TARGET_STAGES,
  type Application,
  type ApplicationsPage,
  type Job,
  type JobsPage,
  type Language,
} from '@school-erp/shared';
import { Api } from './api';
import { env } from './env';
import { t } from './i18n';
import { submitApplication } from './recruitment-applications';
import { expectNoHorizontalScroll, settle, shoot } from './ui';

/*
 * Hired → employee through the screens (plan T12, scenario 26): a hired application's "Create
 * employee record" opens HR's Add employee form pre-filled (the name in its script's field, the
 * job's stage, department and job title), HR completes it, Save creates the employee and links it,
 * and the application shows the record. Set-up (the job, the application, its moves to Hired) goes
 * through the API, as the website and HR's clicks would.
 */

/** An Open job with a stage, a department and a job title — all three pre-fill the employee form. */
async function hireJob(api: Api, titleEn: string, titleAr: string): Promise<Job> {
  const [department] = await api.get<{ id: string }[]>('/hr/departments', { limit: 1 });
  const [stage] = await api.get<{ id: string }[]>('/stages', { limit: 1 });
  const [jobTitle] = await api.get<{ id: string }[]>('/hr/job-titles', { limit: 1 });
  const made = await api.post<Job>('/recruitment/jobs', {
    titleEn,
    titleAr,
    departmentId: department?.id ?? null,
    stageId: stage?.id ?? null,
    jobTitleId: jobTitle?.id ?? null,
    employmentType: 'FULL_TIME',
    openings: 1,
    descriptionEn: 'Teach mathematics.',
    questions: [{ labelEn: 'Can you start in March?', labelAr: 'هل يمكنك البدء في مارس؟', type: JobQuestionType.YES_NO, required: true }],
  });
  return api.post<Job>(`/recruitment/jobs/${made.id}/publish`);
}

/** New → Shortlisted → Interview → Offer → Hired, one step at a time, as HR's buttons move it. */
async function moveToHired(api: Api, id: string): Promise<void> {
  let from: ApplicationStage = ApplicationStage.NEW;
  for (const to of MOVE_TARGET_STAGES.slice(MOVE_TARGET_STAGES.indexOf(ApplicationStage.SHORTLISTED))) {
    await api.post(`/recruitment/applications/${id}/move`, { fromStage: from, toStage: to });
    from = to;
    if (to === ApplicationStage.HIRED) break;
  }
}

/** One application on `job`, submitted as the website does and moved to Hired. */
async function hiredApplication(api: Api, job: Job, applicant: { fullName: string; email: string; phone: string }): Promise<Application> {
  await submitApplication(await api.get<Job>(`/recruitment/jobs/${job.id}`), applicant);
  const [item] = (await api.get<ApplicationsPage>(`/recruitment/jobs/${job.id}/applications`, { limit: 1, search: applicant.email })).items;
  if (!item) throw new Error(`smoke: the application by ${applicant.email} didn't arrive`);
  await moveToHired(api, item.id);
  return api.get<Application>(`/recruitment/applications/${item.id}`);
}

// As long as the skeleton's placeholder ("Mona Ahmed Hassan"): the header's "From APP-… · name" line
// wraps where the skeleton's does.
const SKELETON_HIRE_JOB = 'Skeleton hire job';

/** A field's label as a pattern that matches it literally ("Basic monthly salary (net)" has brackets). */
const named = (label: string) => new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/**
 * The hired application the skeleton spec opens Create employee record for
 * (`recruitment-application-employee`): an Open job with one Hired application without a record,
 * made once and kept. None without the website's key (smoke against dev): that screen is skipped.
 */
export async function skeletonHiredApplication(api: Api): Promise<{ id: string } | null> {
  const job = (await api.get<JobsPage>('/recruitment/jobs', { search: SKELETON_HIRE_JOB, status: JobStatus.OPEN, limit: 5 })).items.find(
    (j) => j.titleEn === SKELETON_HIRE_JOB,
  ) as Job | undefined;
  if (job) {
    const [kept] = (await api.get<ApplicationsPage>(`/recruitment/jobs/${job.id}/applications`, { stage: ApplicationStage.HIRED, limit: 1 })).items;
    if (kept) {
      const full = await api.get<Application>(`/recruitment/applications/${kept.id}`);
      if (!full.employeeId) return { id: kept.id };
    }
  }
  if (!env.canSubmitApplications) return null;
  try {
    const made = job ?? (await hireJob(api, SKELETON_HIRE_JOB, 'وظيفة تعيين الهيكل'));
    const app = await hiredApplication(api, made, {
      fullName: 'Mona Ahmed Hassan',
      email: `skeleton.hire.${Date.now().toString(36)}@example.com`,
      phone: `011${String(Date.now()).slice(-8)}`,
    });
    return { id: app.id };
  } catch {
    // The key is set but the internal listener isn't reachable: skip the screen.
    return null;
  }
}

/** Picks a day in a date field's calendar: the year from its menu, the month by its place, the day. */
async function pickDate(page: Page, locale: Language, field: string, date: { year: number; monthIndex: number; day: number }) {
  await page.getByRole('button', { name: named(t(locale, field)) }).click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('combobox', { name: t(locale, 'ui.form.year') }).click();
  await page.getByRole('option', { name: String(date.year), exact: true }).click();
  await picker.getByRole('combobox', { name: t(locale, 'ui.form.month') }).click();
  await page.getByRole('option').nth(date.monthIndex).click();
  await picker.getByRole('grid').getByText(String(date.day), { exact: true }).click();
  await expect(picker).toBeHidden();
}

/**
 * The flow (scenario 26 through the screens): a hired application shows "Hired — employee record not
 * created yet" with Create employee record; the form opens pre-filled — the applicant's name in the
 * field of its script (Arabic in Arabic, the other empty), phone, email, the job's stage, department
 * and job title — with the hire-date note; HR fills the rest and saves; the page is back on the
 * application, which shows "EMP-… · name · Active". Checked against the API.
 */
export async function checkHire(page: Page, info: TestInfo, locale: Language, tag: string): Promise<void> {
  const stamp = Date.now().toString(36);
  const api = await Api.asAdmin();
  let jobId: string | null = null;
  try {
    const job = await hireJob(api, `Hire teacher ${stamp}`, `معلم تعيين ${stamp}`);
    jobId = job.id;
    // The applicant's name in the page's script: it lands in that field, the other left to type.
    const fullName = locale === 'ar' ? `ليلى مصطفى ${stamp}` : `Laila Mostafa ${stamp}`;
    const other = locale === 'ar' ? `Laila Mostafa ${stamp}` : `ليلى مصطفى ${stamp}`;
    const app = await hiredApplication(api, job, {
      fullName,
      email: `hire.${stamp}@example.com`,
      phone: `012${String(Date.now()).slice(-8)}`,
    });

    // ── The hired application: not created yet, and the button ─────────────
    await page.goto(`/${locale}/recruitment/applications/${app.id}`);
    await expect(page.getByRole('heading', { level: 1, name: fullName })).toBeVisible();
    const hire = page.getByTestId('hire');
    await expect(hire).toContainText(t(locale, 'recruitment.application.employee.notYet'));
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `hire-hired-${tag}`);

    // ── Create employee record: HR's form, pre-filled ───────────────────────
    await hire.getByRole('link', { name: t(locale, 'recruitment.application.employee.create'), exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: t(locale, 'recruitment.application.employee.formTitle') })).toBeVisible();
    const nameEn = page.getByRole('textbox', { name: named(t(locale, 'employees.fields.nameEn')) });
    const nameAr = page.getByRole('textbox', { name: named(t(locale, 'employees.fields.nameAr')) });
    await expect(locale === 'ar' ? nameAr : nameEn).toHaveValue(fullName);
    await expect(locale === 'ar' ? nameEn : nameAr).toHaveValue('');
    await expect(page.getByText(t(locale, 'recruitment.application.employee.hireDateHint'))).toBeVisible();
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `hire-form-${tag}`);

    // HR completes the rest (§3): the other name, gender, birth and hire dates, salary, bank account.
    await (locale === 'ar' ? nameEn : nameAr).fill(other);
    await page.getByRole('combobox', { name: named(t(locale, 'employees.fields.gender')) }).click();
    await page.getByRole('option', { name: t(locale, 'common.enums.gender.FEMALE'), exact: true }).click();
    await pickDate(page, locale, 'employees.fields.dateOfBirth', { year: 1992, monthIndex: 3, day: 15 });
    await pickDate(page, locale, 'employees.fields.hireDate', { year: new Date().getFullYear() - 1, monthIndex: 0, day: 15 });
    await page.getByRole('textbox', { name: named(t(locale, 'employees.fields.basicSalary')) }).fill('8000');
    await page.getByRole('textbox', { name: named(t(locale, 'employees.fields.bankAccountNumber')) }).fill('1234567890');
    await page.getByRole('button', { name: t(locale, 'employees.create.submit'), exact: true }).click();

    // ── Back on the application: the employee record, linked ────────────────
    await expect(page).toHaveURL(new RegExp(`/recruitment/applications/${app.id}$`));
    const record = page.getByTestId('employee-record');
    await expect(record).toBeVisible();
    await expect.poll(async () => (await api.get<Application>(`/recruitment/applications/${app.id}`)).employee?.code ?? null).not.toBeNull();
    const linked = (await api.get<Application>(`/recruitment/applications/${app.id}`)).employee!;
    await expect(record).toContainText(linked.code);
    await expect(record).toContainText(t(locale, 'recruitment.application.employee.status.ACTIVE'));
    await expect(record.getByRole('link')).toHaveAttribute('href', `/${locale}/employees/${linked.id}`);
    // Back to offer stays greyed once the record exists (the API says so too).
    await expect(page.getByTestId('stage-actions').getByRole('button', { name: t(locale, 'recruitment.application.actions.back.OFFER'), exact: true })).toBeDisabled();
    await settle(page);
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `hire-linked-${tag}`);
  } finally {
    // Leave nothing open behind: every hired application has its record, so the job closes and archives.
    if (jobId) {
      const job = await api.get<Job>(`/recruitment/jobs/${jobId}`).catch(() => null);
      if (job?.status === JobStatus.OPEN) await api.post(`/recruitment/jobs/${jobId}/close`).catch(() => undefined);
      await api.post(`/recruitment/jobs/${jobId}/archive`).catch(() => undefined);
    }
    await api.dispose();
  }
}
