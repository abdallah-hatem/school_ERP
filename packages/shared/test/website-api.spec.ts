import { describe, expect, it } from 'vitest';
import {
  APPLICANT_IP_HEADER,
  CV_UPLOAD,
  WEBSITE_API_BASE,
  WEBSITE_APPLICATION_UPLOAD,
  WEBSITE_JOBS_PAGE,
  jobSlug,
  websiteApiErrorSchema,
  websiteApiSuccessSchema,
  websiteApplicationReceivedSchema,
  websiteJobDetailSchema,
  websiteJobsPageSchema,
  websiteJobsQuerySchema,
  websiteJobSummarySchema,
  websiteSchoolProfileSchema,
} from '../src';

/*
 * The careers website's contract (recruitment plan T9): the website validates every ERP answer with
 * these, so they must accept exactly the contract — and refuse an answer carrying anything more.
 */

const summary = {
  publicId: 'k3m9x2qa',
  slug: 'maths-teacher',
  title: { en: 'Maths teacher', ar: 'معلم رياضيات' },
  department: { en: 'Science', ar: 'العلوم' },
  stage: null,
  otherStages: [{ en: 'Preparatory', ar: 'الإعدادية' }],
  employmentType: 'FULL_TIME',
  openings: 2,
  deadline: '2027-03-31',
  publishedAt: '2027-03-02T07:00:00.000Z',
};

const detail = {
  ...summary,
  status: 'OPEN',
  description: { en: null, ar: 'تدريس الرياضيات.' },
  requirements: { en: 'A degree.', ar: null },
  questions: [
    { id: '7b0a8a52-5d55-4c0a-9a43-2d3c1f8f2a11', label: { en: 'Start in March?', ar: 'البدء في مارس؟' }, type: 'YES_NO', required: true },
  ],
  closedAt: null,
};

const profile = {
  name: { en: 'Example School', ar: 'مدرسة المثال' },
  defaultLanguage: 'en',
  logo: { version: '1a2b3c4d' },
  address: { en: null, ar: null },
  careersIntro: { en: 'Join us', ar: null },
  privacyNotice: { en: 'We keep it 6 months.', ar: 'نحتفظ بها 6 أشهر.', version: 1, retentionMonths: 6 },
  captcha: { enabled: false },
  limits: { submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 },
};

describe('the website API contract (T9)', () => {
  it('the transport constants', () => {
    expect(WEBSITE_API_BASE).toBe('/internal/website/v1');
    expect(APPLICANT_IP_HEADER).toBe('x-applicant-ip');
    expect(WEBSITE_JOBS_PAGE).toEqual({ maxLimit: 50, defaultLimit: 20, maxPage: 1000 });
    expect(WEBSITE_APPLICATION_UPLOAD).toEqual({
      applicationPart: 'application',
      cvPart: 'cv',
      applicationMaxBytes: 65_536,
      bodyMaxBytes: CV_UPLOAD.maxBytes + 65_536,
    });
  });

  it('accepts the contract’s answers', () => {
    expect(websiteJobSummarySchema.parse(summary)).toEqual(summary);
    expect(websiteJobsPageSchema.parse({ items: [summary], total: 1, page: 1, limit: 20 }).items).toHaveLength(1);
    expect(websiteJobDetailSchema.parse(detail)).toEqual(detail);
    expect(websiteSchoolProfileSchema.parse(profile)).toEqual(profile);
    expect(websiteSchoolProfileSchema.parse({ ...profile, logo: null }).logo).toBeNull();
    expect(websiteApplicationReceivedSchema.parse({ received: true })).toEqual({ received: true });
  });

  it('an answer from an ERP without other stages (before 2026-12-05) still parses, with none', () => {
    const old = Object.fromEntries(Object.entries(summary).filter(([key]) => key !== 'otherStages'));
    expect(websiteJobSummarySchema.parse(old).otherStages).toEqual([]);
  });

  it('refuses an answer carrying anything the contract doesn’t name (nothing internal slips through)', () => {
    expect(websiteJobSummarySchema.safeParse({ ...summary, id: 'uuid' }).success).toBe(false);
    expect(websiteJobDetailSchema.safeParse({ ...detail, applications: { total: 4 } }).success).toBe(false);
    expect(websiteJobDetailSchema.safeParse({ ...detail, questions: [{ ...detail.questions[0], sortOrder: 1 }] }).success).toBe(false);
    expect(websiteJobSummarySchema.safeParse({ ...summary, department: { ...summary.department, id: 'uuid' } }).success).toBe(false);
    expect(websiteSchoolProfileSchema.safeParse({ ...profile, logo: { version: 'x', url: '/files/logo/a.png' } }).success).toBe(false);
    expect(websiteApplicationReceivedSchema.safeParse({ received: true, reference: 'APP-0001' }).success).toBe(false);
  });

  it('CLOSED needs closedAt, OPEN has none', () => {
    expect(websiteJobDetailSchema.safeParse({ ...detail, status: 'CLOSED' }).success).toBe(false);
    expect(websiteJobDetailSchema.safeParse({ ...detail, status: 'CLOSED', closedAt: '2027-03-31T21:59:59.999Z' }).success).toBe(true);
    expect(websiteJobDetailSchema.safeParse({ ...detail, closedAt: '2027-03-31T21:59:59.999Z' }).success).toBe(false);
    expect(websiteJobDetailSchema.safeParse({ ...detail, status: 'DRAFT' }).success).toBe(false);
  });

  it('the list query: page 1–1000, limit 1–50 (51 refused), default 20', () => {
    expect(websiteJobsQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(websiteJobsQuerySchema.parse({ page: '2', limit: '50' })).toEqual({ page: 2, limit: 50 });
    expect(websiteJobsQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(websiteJobsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(websiteJobsQuerySchema.safeParse({ page: '1000' }).success).toBe(true);
    expect(websiteJobsQuerySchema.safeParse({ page: '1001' }).success).toBe(false);
  });

  it('the envelopes', () => {
    const ok = websiteApiSuccessSchema(websiteJobsPageSchema).parse({
      success: true,
      statusCode: 200,
      message: 'Data retrieved successfully',
      data: { items: [], total: 0, page: 1, limit: 20 },
      timestamp: '2027-03-10T08:00:00.000Z',
    });
    expect(ok.data.total).toBe(0);
    const err = websiteApiErrorSchema.parse({
      success: false,
      statusCode: 429,
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many requests',
      params: { count: 30 },
    });
    expect(err.params?.count).toBe(30);
  });
});

describe('jobSlug — cosmetic, from the English title', () => {
  it.each([
    ['Maths teacher', 'maths-teacher'],
    ['  KG  Assistant (Part-time) ', 'kg-assistant-part-time'],
    ['Café Manager', 'cafe-manager'],
    ['C++ / C# Developer', 'c-c-developer'],
    ['معلم رياضيات', 'job'],
    ['', 'job'],
  ])('%s → %s', (title, slug) => {
    expect(jobSlug(title)).toBe(slug);
  });

  it('at most 60 characters, cut at a dash; one endless word is cut too', () => {
    const long = jobSlug('Head of the department of mathematics and natural sciences for the secondary stage');
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(jobSlug('a'.repeat(80))).toBe('a'.repeat(60));
  });
});
