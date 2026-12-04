import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { jobSlug, SEED_ADMIN_EMAIL } from '@school-erp/shared';

/*
 * The careers website's smoke jobs (plan T17), made through the ERP's own API as the seeded HR
 * admin — the way HR posts them — before any spec runs (`global-setup.ts`), so the website's 60 s
 * cache never holds a list from before they existed. Every run makes its own, titled with a tag
 * unique to the run, and never reuses an earlier run's: the date of the run can't matter. Both
 * Playwright projects of a run share them. `pnpm smoke` sets API_URL and SEED_ADMIN_PASSWORD.
 */

export interface SmokeJob {
  key: 'open' | 'long' | 'closed';
  publicId: string;
  slug: string;
  titleEn: string;
  titleAr: string;
}

/** Where the specs read the jobs from (set by global-setup for the workers). */
export const SMOKE_JOBS_ENV = 'WEBSITE_SMOKE_JOBS';

/** The smoke jobs, from global-setup; empty when the run has no ERP (a website run alone). */
export function smokeJobs(): Record<SmokeJob['key'], SmokeJob> | null {
  const raw = process.env[SMOKE_JOBS_ENV];
  return raw ? (JSON.parse(raw) as Record<SmokeJob['key'], SmokeJob>) : null;
}

/** `/<lang>/careers/<publicId>-<slug>`. */
export const jobUrl = (locale: 'en' | 'ar', job: SmokeJob) => `/${locale}/careers/${job.publicId}-${job.slug}`;

/** `YYYY-MM-DD` on the school's clock, `days` from today. */
function schoolDay(days: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );
  const [y = 0, m = 1, d = 1] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const SPECS: Array<{ key: SmokeJob['key']; status: 'OPEN' | 'CLOSED'; body: Record<string, unknown> }> = [
  {
    key: 'open',
    status: 'OPEN',
    body: {
      titleEn: 'Mathematics Teacher, IGCSE',
      titleAr: 'معلم/ة رياضيات – IGCSE',
      employmentType: 'FULL_TIME',
      openings: 2,
      deadlineDays: 20,
      descriptionEn:
        'You will teach mathematics to Grades 9 and 10 in our IGCSE section: two classes of 24 students each.\n\nYou will work with a team of four mathematics teachers and a head of department who observes and coaches every term.\n\n- Plan and teach 22 lessons a week.\n- Assess every half-term and share progress with parents.\n- Support students who need extra help.',
      descriptionAr:
        'ستدرّس الرياضيات للصفين التاسع والعاشر في قسم IGCSE: فصلان في كل منهما 24 طالبًا.\n\n- تخطيط وتدريس 22 حصة أسبوعيًا.\n- تقييم الطلاب كل نصف فصل ومشاركة التقدّم مع أولياء الأمور.',
      requirementsEn:
        '- A degree in mathematics or education.\n- At least 2 years of teaching IGCSE.\n- Writes <b>clear</b> reports <script>alert(1)</script>.',
      requirementsAr: '- شهادة جامعية في الرياضيات أو التربية.\n- خبرة سنتين على الأقل في تدريس IGCSE.',
      // The application form's questions (T18): a short answer and a yes / no, both required.
      questions: [
        {
          labelEn: 'How many years have you taught IGCSE mathematics?',
          labelAr: 'كم سنة درّست رياضيات IGCSE؟',
          type: 'SHORT_TEXT',
          required: true,
        },
        { labelEn: 'Can you start in February?', labelAr: 'هل يمكنك البدء في فبراير؟', type: 'YES_NO', required: true },
      ],
    },
  },
  {
    key: 'long',
    status: 'OPEN',
    body: {
      titleEn: 'Head of Learning Support and Special Educational Needs Coordinator for the Primary and Preparatory Stages',
      titleAr: 'رئيس/ة قسم دعم التعلّم ومنسّق/ة الاحتياجات التعليمية الخاصة للمرحلتين الابتدائية والإعدادية',
      employmentType: 'PART_TIME_3',
      openings: 1,
      deadlineDays: 5,
      descriptionEn: null,
      descriptionAr: 'نبحث عن منسّق/ة لدعم التعلّم يعمل مع المعلمين وأولياء الأمور.\n\n- وضع خطط فردية للطلاب.\n- متابعة التقدّم كل شهر.',
    },
  },
  {
    key: 'closed',
    status: 'CLOSED',
    body: {
      titleEn: 'School Nurse',
      titleAr: 'ممرض/ة المدرسة',
      employmentType: 'PART_TIME_4',
      openings: 1,
      deadlineDays: null,
      descriptionEn: 'Run the school clinic during the school day.',
      descriptionAr: 'إدارة عيادة المدرسة خلال اليوم الدراسي.',
    },
  },
];

async function data<T>(res: APIResponse, what: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: T } | null;
  if (!res.ok() || !body?.success) throw new Error(`website smoke setup: ${what} → ${res.status()} ${JSON.stringify(body)}`);
  return body.data as T;
}

type Listed = { id: string; publicId: string; titleEn: string; titleAr: string; status: string };

/** A tag unique to this run, for the smoke jobs' titles: `smoke <time><random>` in base 36. */
function runTag(): string {
  return `smoke ${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 3).toString(36)}`;
}

/** Makes this run's three smoke jobs: two open, one closed. */
export async function createSmokeJobs(apiUrl: string, password: string): Promise<Record<SmokeJob['key'], SmokeJob>> {
  const api: APIRequestContext = await request.newContext({ baseURL: apiUrl, extraHTTPHeaders: { 'Accept-Language': 'en' } });
  try {
    await data(await api.post('/auth/login', { data: { email: SEED_ADMIN_EMAIL, password } }), 'POST /auth/login');
    const [department] = await data<Array<{ id: string }>>(await api.get('/hr/departments'), 'GET /hr/departments');
    const [stage] = await data<Array<{ id: string }>>(await api.get('/stages'), 'GET /stages');
    const out = {} as Record<SmokeJob['key'], SmokeJob>;
    // This run's own jobs, never an earlier run's (dev keeps its data): the tag makes each title
    // unique, so the run's date — a deadline that passed, a job closed over 30 days ago — never matters.
    const tag = runTag();
    for (const spec of SPECS) {
      const { deadlineDays, ...fields } = spec.body as { deadlineDays: number | null } & Record<string, unknown>;
      const titleEn = `${fields.titleEn as string} (${tag})`;
      const titleAr = `${fields.titleAr as string} (${tag})`;
      const job = await data<Listed>(
        await api.post('/recruitment/jobs', {
          data: {
            ...fields,
            titleEn,
            titleAr,
            departmentId: department?.id ?? null,
            stageId: spec.key === 'open' ? (stage?.id ?? null) : null,
            deadline: deadlineDays === null ? null : schoolDay(deadlineDays),
          },
        }),
        'POST /recruitment/jobs',
      );
      await data(await api.post(`/recruitment/jobs/${job.id}/publish`), 'publish');
      if (spec.status === 'CLOSED') await data(await api.post(`/recruitment/jobs/${job.id}/close`), 'close');
      out[spec.key] = { key: spec.key, publicId: job.publicId, slug: jobSlug(titleEn), titleEn, titleAr: job.titleAr };
    }
    return out;
  } finally {
    await api.dispose();
  }
}
