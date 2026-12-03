import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, request, type Page, type TestInfo } from '@playwright/test';
import {
  ApplicationStage,
  JobQuestionType,
  JobStatus,
  RejectionReason,
  WEBSITE_API_BASE,
  type Application,
  type ApplicationsPage,
  type Job,
  type JobsPage,
  type Language,
} from '@school-erp/shared';
import { Api } from './api';
import { env } from './env';
import { t } from './i18n';
import { expectNoHorizontalScroll, settle, shoot } from './ui';

/*
 * A job's applications and an application's page (plan T11). Applications come in as the careers
 * website sends them: a multipart POST on the API's internal listener with the service key
 * (scripts/smoke.sh starts it). Shared by the desktop (EN) and phone (AR) specs.
 */

const CV = readFileSync(join(__dirname, '..', '..', '..', 'api', 'test', 'fixtures', 'cv', 'cv.pdf'));

/** A private address per submission, so the website's per-IP limit never trips across specs. */
function nextIp(): string {
  const n = Math.floor(Math.random() * 250) + 1;
  const m = Math.floor(Math.random() * 250) + 1;
  return `10.${Math.floor(Math.random() * 250) + 1}.${m}.${n}`;
}

/** Posts one application to an Open job, as the website does (answers every question "yes" / "Maths"). */
export async function submitApplication(job: Job, applicant: { fullName: string; email: string; phone: string }): Promise<void> {
  const ctx = await request.newContext({
    baseURL: env.internalApiUrl,
    extraHTTPHeaders: { Authorization: `Service ${env.websiteServiceKey}` },
  });
  try {
    const school = await ctx.get(`${WEBSITE_API_BASE}/school`, { headers: { 'X-Applicant-Ip': nextIp() } });
    if (!school.ok()) throw new Error(`smoke: GET ${WEBSITE_API_BASE}/school → ${school.status()} ${await school.text()}`);
    const version = ((await school.json()) as { data: { privacyNotice: { version: number } } }).data.privacyNotice.version;
    const application = {
      ...applicant,
      answers: job.questions.map((q) => ({ questionId: q.id, value: q.type === JobQuestionType.YES_NO ? true : 'Maths' })),
      consent: true,
      privacyNoticeVersion: version,
      language: 'en',
    };
    const res = await ctx.post(`${WEBSITE_API_BASE}/jobs/${job.publicId}/applications`, {
      headers: { 'X-Applicant-Ip': nextIp() },
      multipart: { application: JSON.stringify(application), cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: CV } },
    });
    if (!res.ok()) throw new Error(`smoke: submitting to ${job.publicId} → ${res.status()} ${await res.text()}`);
  } finally {
    await ctx.dispose();
  }
}

/** An Open job with one yes/no question, made and published through the API. */
async function openJob(api: Api, titleEn: string, titleAr: string): Promise<Job> {
  const [department] = await api.get<{ id: string }[]>('/hr/departments', { limit: 1 });
  const made = await api.post<Job>('/recruitment/jobs', {
    titleEn,
    titleAr,
    departmentId: department?.id ?? null,
    employmentType: 'FULL_TIME',
    openings: 1,
    descriptionEn: 'Teach mathematics.',
    questions: [{ labelEn: 'Can you start in March?', labelAr: 'هل يمكنك البدء في مارس؟', type: JobQuestionType.YES_NO, required: true }],
  });
  return api.post<Job>(`/recruitment/jobs/${made.id}/publish`);
}

// As long as the skeletons' placeholder ("Maths teacher"): a longer title wraps on a phone, in the
// job's header and in the application's "applied to …" line, and the header grows a line.
const SKELETON_APPLICATIONS_JOB = 'Skeleton job';

/**
 * The job and application the skeleton spec opens (`recruitment-job*`, `recruitment-application*`):
 * an Open job with one New application, made once and kept.
 */
export async function skeletonApplication(api: Api): Promise<{ job: Pick<Job, 'id'>; application: { id: string } } | null> {
  let job = (await api.get<JobsPage>('/recruitment/jobs', { search: SKELETON_APPLICATIONS_JOB, status: JobStatus.OPEN, limit: 5 })).items.find(
    (j) => j.titleEn === SKELETON_APPLICATIONS_JOB,
  ) as Job | undefined;
  // Without the key (smoke against dev), no application can be submitted: a job made now would
  // only show its empty state, which the skeletons don't draw — so these screens are skipped.
  if (!job && !env.canSubmitApplications) return null;
  if (!job) job = await openJob(api, SKELETON_APPLICATIONS_JOB, 'وظيفة الهيكل');
  let [application] = (await api.get<ApplicationsPage>(`/recruitment/jobs/${job.id}/applications`, { limit: 1 })).items;
  if (!application) {
    if (!env.canSubmitApplications) return null;
    try {
      await submitApplication(await api.get<Job>(`/recruitment/jobs/${job.id}`), {
        fullName: 'Mona Ahmed Hassan',
        email: 'skeleton.applicant@example.com',
        phone: '01000000999',
      });
    } catch {
      // The key is set but the internal listener isn't reachable: skip these screens too.
      return null;
    }
    [application] = (await api.get<ApplicationsPage>(`/recruitment/jobs/${job.id}/applications`, { limit: 1 })).items;
  }
  return application ? { job, application: { id: application.id } } : null;
}

/**
 * The flow (scenarios 17–21 through the screens): a job with four applications — its Applications
 * tab with the stage tabs and counts; one application opened and moved New → Shortlisted →
 * Interview (the interview dialog); another rejected with a reason; the last two ticked on the list
 * and bulk rejected. Each step is checked against the API.
 */
export async function checkApplications(page: Page, info: TestInfo, locale: Language, tag: string): Promise<void> {
  const stamp = Date.now().toString(36);
  const titleEn = `Science teacher ${stamp}`;
  const titleAr = `معلم علوم ${stamp}`;
  const title = locale === 'ar' ? titleAr : titleEn;
  const api = await Api.asAdmin();
  let jobId: string | null = null;
  try {
    const job = await openJob(api, titleEn, titleAr);
    jobId = job.id;
    const people = ['Nour Hassan', 'Karim Adel', 'Salma Fathy', 'Omar Said'].map((name, i) => ({
      fullName: `${name} ${stamp}`,
      email: `applicant${i}.${stamp}@example.com`,
      phone: `010${String(Date.now()).slice(-6)}${i}${i}`,
    }));
    for (const person of people) await submitApplication(job, person);
    const list = async () => (await api.get<ApplicationsPage>(`/recruitment/jobs/${job.id}/applications`, { limit: 10 })).items;
    const byName = async (fullName: string) => (await list()).find((a) => a.fullName === fullName)!;

    // ── The job's Applications tab ─────────────────────────────────────────
    await page.goto(`/${locale}/recruitment/jobs/${job.id}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.getByTestId('applications-count')).toHaveText(t(locale, 'recruitment.applications.count', { count: 4 }));
    await expect(page.getByRole('navigation', { name: t(locale, 'recruitment.applications.stageTabs.label') })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `job-applications-${tag}`);

    // ── Open one and move it: Shortlist, then Move to interview ─────────────
    const first = people[0]!;
    await page.getByRole('link', { name: first.fullName }).filter({ visible: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: first.fullName })).toBeVisible();
    const actions = page.getByTestId('stage-actions');
    await expect(actions).toBeVisible();
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `application-new-${tag}`);
    await actions.getByRole('button', { name: t(locale, 'recruitment.application.actions.forward.SHORTLISTED'), exact: true }).click();
    await expect.poll(async () => (await byName(first.fullName)).stage).toBe(ApplicationStage.SHORTLISTED);
    await expect(actions.getByRole('button', { name: t(locale, 'recruitment.application.actions.forward.INTERVIEW'), exact: true })).toBeEnabled();
    await actions.getByRole('button', { name: t(locale, 'recruitment.application.actions.forward.INTERVIEW'), exact: true }).click();
    const reference = (await byName(first.fullName)).reference;
    const interview = page.getByRole('dialog', { name: t(locale, 'recruitment.application.interview.titleMove', { reference }) });
    await expect(interview).toBeVisible();
    await interview.getByRole('textbox', { name: t(locale, 'recruitment.application.interview.place') }).fill('Room 12');
    await settle(page);
    await shoot(page, info, `application-interview-dialog-${tag}`);
    await interview.getByRole('button', { name: t(locale, 'recruitment.application.interview.move'), exact: true }).click();
    await expect(interview).toBeHidden();
    await expect.poll(async () => (await byName(first.fullName)).stage).toBe(ApplicationStage.INTERVIEW);
    await expect(page.getByTestId('interview')).toContainText('Room 12');
    const moved = await api.get<Application>(`/recruitment/applications/${(await byName(first.fullName)).id}`);
    expect(moved.interviewPlace).toBe('Room 12');
    await shoot(page, info, `application-interview-${tag}`);

    // ── Reject another from its page, with a reason ─────────────────────────
    const second = await byName(people[1]!.fullName);
    await page.goto(`/${locale}/recruitment/applications/${second.id}`);
    await expect(page.getByRole('heading', { level: 1, name: second.fullName! })).toBeVisible();
    await page.getByTestId('stage-actions').getByRole('button', { name: t(locale, 'recruitment.application.actions.reject'), exact: true }).click();
    const reject = page.getByRole('dialog', { name: t(locale, 'recruitment.reject.titleOne', { reference: second.reference }) });
    await expect(reject).toBeVisible();
    await reject.getByRole('combobox', { name: t(locale, 'recruitment.reject.reason') }).click();
    await page.getByRole('option', { name: t(locale, `recruitment.rejectionReason.${RejectionReason.NOT_A_FIT}`), exact: true }).click();
    await settle(page);
    await shoot(page, info, `application-reject-dialog-${tag}`);
    await reject.getByRole('button', { name: t(locale, 'recruitment.reject.submit'), exact: true }).click();
    await expect(reject).toBeHidden();
    await expect.poll(async () => (await byName(second.fullName!)).stage).toBe(ApplicationStage.REJECTED);
    await expect(page.getByTestId('stage-card')).toContainText(t(locale, `recruitment.rejectionReason.${RejectionReason.NOT_A_FIT}`));
    await shoot(page, info, `application-rejected-${tag}`);

    // ── Bulk reject the last two from the list ──────────────────────────────
    await page.goto(`/${locale}/recruitment/jobs/${job.id}`);
    await expect(page.getByTestId('applications-count')).toBeVisible();
    for (const person of people.slice(2)) {
      const row = await byName(person.fullName);
      await page
        .getByRole('checkbox', { name: t(locale, 'recruitment.applications.columns.selectRow', { reference: row.reference }) })
        .filter({ visible: true })
        .first()
        .check();
    }
    const bar = page.getByTestId('bulk-bar');
    await expect(bar).toContainText(t(locale, 'recruitment.applications.bulk.selected', { count: 2 }));
    await shoot(page, info, `job-applications-ticked-${tag}`);
    await bar.getByRole('button', { name: t(locale, 'recruitment.applications.bulk.reject') }).click();
    const bulk = page.getByRole('dialog', { name: t(locale, 'recruitment.reject.titleMany', { count: 2 }) });
    await expect(bulk).toBeVisible();
    await bulk.getByRole('combobox', { name: t(locale, 'recruitment.reject.reason') }).click();
    await page.getByRole('option', { name: t(locale, `recruitment.rejectionReason.${RejectionReason.POSITION_FILLED}`), exact: true }).click();
    await settle(page);
    await shoot(page, info, `job-applications-bulk-dialog-${tag}`);
    await bulk.getByRole('button', { name: t(locale, 'recruitment.reject.submitMany', { count: 2 }), exact: true }).click();
    await expect(bulk).toBeHidden();
    await expect
      .poll(async () => (await list()).filter((a) => a.stage === ApplicationStage.REJECTED).length)
      .toBe(3);
    await expectNoHorizontalScroll(page);
    await shoot(page, info, `job-applications-after-bulk-${tag}`);
  } finally {
    // Leave nothing open behind: the rest rejected, the job closed and archived.
    if (jobId) {
      const left = (await api.get<ApplicationsPage>(`/recruitment/jobs/${jobId}/applications`, { limit: 50 })).items.filter((a) =>
        ([ApplicationStage.NEW, ApplicationStage.SHORTLISTED, ApplicationStage.INTERVIEW, ApplicationStage.OFFER] as string[]).includes(a.stage),
      );
      if (left.length) {
        await api.post(`/recruitment/jobs/${jobId}/applications/reject`, {
          items: left.map((a) => ({ id: a.id, fromStage: a.stage })),
          reason: RejectionReason.POSITION_FILLED,
        });
      }
      const job = await api.get<Job>(`/recruitment/jobs/${jobId}`);
      if (job.status === JobStatus.OPEN) await api.post(`/recruitment/jobs/${jobId}/close`);
      await api.post(`/recruitment/jobs/${jobId}/archive`);
    }
    await api.dispose();
  }
}
