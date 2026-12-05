import {
  DEFAULT_PRIVACY_NOTICE,
  JobQuestionType,
  JobStatus,
  appIconVersion,
  websiteJobDetailSchema,
  websiteJobSummarySchema,
  websiteSchoolProfileSchema,
} from '@school-erp/shared';
import { jobDetail, jobSummary, parseSubmissionId, schoolProfile, type JobDetailSource, type SchoolProfileSource } from './website-api.pure';

/*
 * What the website sees of a job and of the school (plan T9; spec → The internal API contract;
 * scenarios 7–9, E49, E50). "Now" is a real Cairo instant: summer time (UTC+3) from 30 Apr to
 * 28 Oct 2027, winter (UTC+2) otherwise.
 */

const summer = (iso: string) => new Date(`${iso}+03:00`);
const winter = (iso: string) => new Date(`${iso}+02:00`);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const QUESTION_ID = '7b0a8a52-5d55-4c0a-9a43-2d3c1f8f2a11';

function job(over: Partial<JobDetailSource> = {}): JobDetailSource {
  return {
    publicId: 'k3m9x2qa',
    titleEn: 'Maths teacher',
    titleAr: 'معلم رياضيات',
    employmentType: 'FULL_TIME',
    openings: 2,
    deadline: day('2027-03-31'),
    publishedAt: winter('2027-03-02T09:00:00'),
    department: { nameEn: 'Science', nameAr: 'العلوم' },
    stage: { nameEn: 'Primary', nameAr: 'ابتدائي', isNoStage: false },
    otherStages: [],
    status: JobStatus.OPEN,
    closedAt: null,
    descriptionEn: null,
    descriptionAr: 'تدريس الرياضيات.',
    requirementsEn: 'A degree.',
    requirementsAr: 'شهادة جامعية.',
    questions: [{ id: QUESTION_ID, labelEn: 'Can you start in March?', labelAr: 'هل يمكنك البدء في مارس؟', type: JobQuestionType.YES_NO, required: true }],
    ...over,
  };
}

const SUMMARY_KEYS = ['deadline', 'department', 'employmentType', 'openings', 'otherStages', 'publicId', 'publishedAt', 'slug', 'stage', 'title'];
const DETAIL_KEYS = [...SUMMARY_KEYS, 'closedAt', 'description', 'questions', 'requirements', 'status'].sort();

describe('a job in the website’s list (scenario 7, E50)', () => {
  it('website_job_summary_has_exactly_the_contract_keys_and_names_not_ids', () => {
    const item = jobSummary(job())!;
    expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
    expect(item).toEqual({
      publicId: 'k3m9x2qa',
      slug: 'maths-teacher',
      title: { en: 'Maths teacher', ar: 'معلم رياضيات' },
      department: { en: 'Science', ar: 'العلوم' },
      stage: { en: 'Primary', ar: 'ابتدائي' },
      otherStages: [],
      employmentType: 'FULL_TIME',
      openings: 2,
      deadline: '2027-03-31',
      publishedAt: '2027-03-02T07:00:00.000Z',
    });
    expect(websiteJobSummarySchema.parse(item)).toEqual(item);
  });

  it('no stage, or the "no stage" entry → stage null (the whole school)', () => {
    expect(jobSummary(job({ stage: null }))!.stage).toBeNull();
    expect(jobSummary(job({ stage: { nameEn: 'No stage', nameAr: 'بدون', isNoStage: true } }))!.stage).toBeNull();
  });

  it('a row that can’t be described (no department, type or publication) is never shown', () => {
    expect(jobSummary(job({ department: null }))).toBeNull();
    expect(jobSummary(job({ employmentType: null }))).toBeNull();
    expect(jobSummary(job({ publishedAt: null }))).toBeNull();
  });

  it('a row with more columns than the contract still answers only the contract’s keys', () => {
    const row = { ...job(), id: 'internal-uuid', createdBy: { name: 'Hana' }, searchText: 'x', applications: 4 } as JobDetailSource;
    expect(Object.keys(jobSummary(row)!).sort()).toEqual(SUMMARY_KEYS);
    expect(Object.keys(jobDetail(row, winter('2027-03-10T10:00:00'))!).sort()).toEqual(DETAIL_KEYS);
    expect(JSON.stringify(jobDetail(row, winter('2027-03-10T10:00:00')))).not.toMatch(/internal-uuid|Hana|applications/);
  });
});

describe('one job’s page (scenarios 8, 9; G-11; E49)', () => {
  it('website_job_page_language_fallback_and_openings: an Arabic-only description comes as { en: null, ar }', () => {
    const detail = jobDetail(job(), winter('2027-03-10T10:00:00'))!;
    expect(Object.keys(detail).sort()).toEqual(DETAIL_KEYS);
    expect(detail).toMatchObject({
      status: 'OPEN',
      closedAt: null,
      openings: 2,
      description: { en: null, ar: 'تدريس الرياضيات.' },
      requirements: { en: 'A degree.', ar: 'شهادة جامعية.' },
      questions: [{ id: QUESTION_ID, label: { en: 'Can you start in March?', ar: 'هل يمكنك البدء في مارس؟' }, type: 'YES_NO', required: true }],
    });
    expect(Object.keys(detail.questions[0]).sort()).toEqual(['id', 'label', 'required', 'type']);
    expect(websiteJobDetailSchema.parse(detail)).toEqual(detail);
  });

  it('empty texts are no text', () => {
    const detail = jobDetail(job({ descriptionEn: '  ', requirementsAr: '' }), winter('2027-03-10T10:00:00'))!;
    expect(detail.description.en).toBeNull();
    expect(detail.requirements.ar).toBeNull();
  });

  it('the deadline day is open to its last instant (23:59:59 Cairo), closed from 00:00 the next day — before the nightly close, with closedAt the day’s end', () => {
    expect(jobDetail(job(), winter('2027-03-31T23:59:59'))!.status).toBe('OPEN');
    const after = jobDetail(job(), winter('2027-04-01T00:00:01'))!;
    expect(after).toMatchObject({ status: 'CLOSED', closedAt: '2027-03-31T21:59:59.999Z' });
    expect(websiteJobDetailSchema.parse(after)).toEqual(after);
  });

  it('website_closed_job_page_kept_30_days_then_gone: closed 1 Jul → answered 15 and 31 Jul, 404 from 1 Aug', () => {
    const closedAt = summer('2027-07-01T10:00:00');
    const closed = job({ status: JobStatus.CLOSED, closedAt, deadline: null });
    for (const at of ['2027-07-01T10:00:01', '2027-07-15T12:00:00', '2027-07-31T23:59:59']) {
      expect([at, jobDetail(closed, summer(at))]).toEqual([at, expect.objectContaining({ status: 'CLOSED', closedAt: closedAt.toISOString() })]);
    }
    for (const at of ['2027-08-01T00:00:00', '2027-08-05T09:00:00']) {
      expect([at, jobDetail(closed, summer(at))]).toEqual([at, null]);
    }
  });

  it('a reopened job is Open again with no closedAt (a later close starts a new 30 days)', () => {
    const reopened = job({ status: JobStatus.OPEN, closedAt: null, deadline: null });
    expect(jobDetail(reopened, summer('2027-07-10T09:00:00'))).toMatchObject({ status: 'OPEN', closedAt: null });
  });

  it('an Open job whose deadline passed more than 30 days ago (the nightly close never ran) is gone too', () => {
    expect(jobDetail(job(), summer('2027-04-30T23:00:00'))).not.toBeNull();
    expect(jobDetail(job(), summer('2027-05-01T00:30:00'))).toBeNull();
  });

  it('E49 — draft and archived are never shown; a closed job without its closing instant isn’t either', () => {
    expect(jobDetail(job({ status: JobStatus.DRAFT }), winter('2027-03-10T10:00:00'))).toBeNull();
    expect(jobDetail(job({ status: JobStatus.ARCHIVED, closedAt: winter('2027-03-09T10:00:00') }), winter('2027-03-10T10:00:00'))).toBeNull();
    expect(jobDetail(job({ status: JobStatus.CLOSED, closedAt: null }), winter('2027-03-10T10:00:00'))).toBeNull();
  });
});

describe('the school profile', () => {
  const source: SchoolProfileSource = {
    nameEn: 'Example School',
    nameAr: 'مدرسة المثال',
    defaultLanguage: 'ar',
    logoUrl: '/files/logo/3f2a.png',
    addressEn: '1 Nile St',
    addressAr: '',
    careersIntroEn: '',
    careersIntroAr: 'انضم إلينا',
    privacyNoticeEn: DEFAULT_PRIVACY_NOTICE.en,
    privacyNoticeAr: DEFAULT_PRIVACY_NOTICE.ar,
    privacyNoticeVersion: 3,
    retentionMonths: 12,
    captchaEnabled: false,
    perIpPerHour: 60,
    perIpEmailPerHour: 3,
  };

  it('website_school_profile_has_exactly_the_contract_keys: the notice with its months filled, the logo by its version', () => {
    const profile = schoolProfile(source);
    expect(Object.keys(profile).sort()).toEqual(['address', 'captcha', 'careersIntro', 'defaultLanguage', 'limits', 'logo', 'name', 'privacyNotice']);
    expect(profile).toMatchObject({
      name: { en: 'Example School', ar: 'مدرسة المثال' },
      defaultLanguage: 'ar',
      logo: { version: appIconVersion('/files/logo/3f2a.png') },
      address: { en: '1 Nile St', ar: null },
      careersIntro: { en: null, ar: 'انضم إلينا' },
      privacyNotice: { version: 3, retentionMonths: 12 },
      captcha: { enabled: false },
      limits: { submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 },
    });
    expect(profile.privacyNotice.en).toContain('12 months');
    expect(profile.privacyNotice.en).not.toContain('{retentionMonths}');
    expect(profile.privacyNotice.ar).not.toContain('{retentionMonths}');
    expect(JSON.stringify(profile)).not.toContain('/files/logo');
    expect(websiteSchoolProfileSchema.parse(profile)).toEqual(profile);
  });

  it('no logo → null', () => {
    expect(schoolProfile({ ...source, logoUrl: null }).logo).toBeNull();
  });
});

describe('the submission id (Idempotency-Key, G-26)', () => {
  it('absent → none; one UUID → it, lower-cased; anything else → refused', () => {
    expect(parseSubmissionId(undefined)).toBeNull();
    expect(parseSubmissionId(' 3F2504E0-4F89-41D3-9A0C-0305E82C3301 ')).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    for (const bad of ['', 'abc', '3f2504e0-4f89-41d3-9a0c-0305e82c330', ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']]) {
      expect(parseSubmissionId(bad)).toBe(false);
    }
  });
});
