import { describe, expect, it } from 'vitest';
import {
  APPLICATION_STAGES,
  AUDIT_ACTIONS,
  CV_UPLOAD,
  DECISION_STAGES,
  DEFAULT_PRIVACY_NOTICE,
  IN_PROGRESS_STAGES,
  JOB_PUBLISH_FIELDS,
  jobPublishMissing,
  NOTIFICATION_TYPES,
  PURGEABLE_STAGES,
  RECRUITMENT_LIMITS,
  RecruitmentSettingKey,
  SETTING_DEFAULTS,
  applicationDeleteNowSchema,
  applicationMoveSchema,
  applicationNoteSchema,
  applicationRatingSchema,
  applicationReference,
  applicationRejectSchema,
  applicationSubmitSchema,
  bulkRejectSchema,
  failingFields,
  isJobPublicId,
  jobEditSchema,
  jobInputSchema,
  jobPublishSchema,
  jobReopenSchema,
  normalizeApplicantEmail,
  normalizeApplicantPhone,
  privacyNoticeText,
  recruitmentSettingsSchema,
} from '../src';

/*
 * Recruitment's foundation (plan T1, docs/plans/2026-12-03-recruitment-plan.md): the contact
 * matching forms, references, limits, defaults and the endpoints' schemas. Tests named after the
 * plan's edge cases (E…), the spec's gaps (G-…) and the blind scenarios (S…) cover the part of each
 * that the shared rules decide; the endpoints' tests (T2–T9) cover the rest.
 */

const UUID = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

/** A valid submission (the website's JSON part) with `patch` applied. */
const submission = (patch: Record<string, unknown> = {}) => ({
  fullName: 'Sara Ahmed',
  phone: '01001234567',
  email: 'sara@example.com',
  nationalId: null,
  note: null,
  answers: [{ questionId: UUID(1), value: true }],
  consent: true,
  privacyNoticeVersion: 3,
  language: 'en',
  ...patch,
});

const fieldsOf = (result: { success: boolean; error?: Parameters<typeof failingFields>[0] }) =>
  result.success || !result.error ? [] : failingFields(result.error).sort();

describe('phones are matched in one form (G-10)', () => {
  it('E16 / edge case 31 — 01001234567, +20 100 123 4567, 00201001234567 and 201001234567 are the same phone', () => {
    const forms = ['01001234567', '+20 100 123 4567', '00201001234567', '201001234567', '(010) 0123-4567', '010.0123.4567'];
    expect(new Set(forms.map(normalizeApplicantPhone))).toEqual(new Set(['+201001234567']));
  });

  it('G-10 — a mobile typed without its leading 0 (1001234567) is the same phone as 01001234567', () => {
    expect(normalizeApplicantPhone('1001234567')).toBe('+201001234567');
    expect(normalizeApplicantPhone('100 123 4567')).toBe(normalizeApplicantPhone('01001234567'));
    // Not 10 digits starting with 1: kept as typed digits.
    expect(normalizeApplicantPhone('2001234567')).toBe('+2001234567');
  });

  it('T4 review — a trunk 0 kept after an explicit +20 / 0020 is dropped once', () => {
    for (const typed of ['+20 (0) 100 123 4567', '+2001001234567', '0020 0100 123 4567']) {
      expect(normalizeApplicantPhone(typed)).toBe('+201001234567');
    }
  });

  it('T4 review — invisible direction and format marks are ignored', () => {
    const c = String.fromCharCode;
    expect(normalizeApplicantPhone(`${c(0x200f)}+20 100 123 4567${c(0x200e)}`)).toBe('+201001234567');
    expect(normalizeApplicantPhone(`${c(0x2066)}010${c(0x200b)}0123${c(0x202a)}4567${c(0x2069)}`)).toBe('+201001234567');
  });

  it('Arabic-Indic digits read as the same digits', () => {
    expect(normalizeApplicantPhone('٠١٠٠١٢٣٤٥٦٧')).toBe('+201001234567');
    expect(normalizeApplicantPhone('۰۱۰۰۱۲۳۴۵۶۷')).toBe('+201001234567');
  });

  it('any other +<country> number keeps its + and digits', () => {
    expect(normalizeApplicantPhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizeApplicantPhone('0044 20 7946 0958')).toBe('+442079460958');
    expect(normalizeApplicantPhone('+966 50 123 4567')).toBe('+966501234567');
  });

  it('what is no phone number has no matching form (so it never matches another)', () => {
    for (const raw of ['', '+', 'abc', '12345', '0100-abc-4567', '+1234567890123456']) {
      expect({ raw, norm: normalizeApplicantPhone(raw) }).toEqual({ raw, norm: null });
    }
  });

  it('emails are matched trimmed and lower-cased', () => {
    expect(normalizeApplicantEmail('  Sara.Ahmed@Example.COM ')).toBe('sara.ahmed@example.com');
  });
});

describe('references, public ids, stages and limits', () => {
  it('APP-0001 in order; past 9999 the number grows', () => {
    expect(applicationReference(1)).toBe('APP-0001');
    expect(applicationReference(42)).toBe('APP-0042');
    expect(applicationReference(10_000)).toBe('APP-10000');
    expect(() => applicationReference(0)).toThrow(RangeError);
  });

  it('a public id is 8 lower-case letters and digits', () => {
    expect(isJobPublicId('k3x9qa7m')).toBe(true);
    for (const id of ['K3X9QA7M', 'k3x9qa7', 'k3x9qa7mm', 'k3x9-a7m', 42]) expect(isJobPublicId(id)).toBe(false);
  });

  it('in progress, decided and purgeable stages split the pipeline (G-16, retention)', () => {
    expect([...IN_PROGRESS_STAGES, ...DECISION_STAGES].sort()).toEqual([...APPLICATION_STAGES].sort());
    expect(PURGEABLE_STAGES).toEqual(['REJECTED', 'WITHDRAWN']);
    // Hired is decided but never deleted.
    expect(PURGEABLE_STAGES).not.toContain('HIRED');
  });

  it('G-12 / E23b — the CV limit is 5 × 1024 × 1024 = 5,242,880 bytes; PDF and .docx only', () => {
    expect(CV_UPLOAD.maxBytes).toBe(5_242_880);
    expect(CV_UPLOAD.mimeTypes).toEqual([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
  });
});

describe('settings and the privacy notice (§7, G-13, G-22)', () => {
  it('defaults: notice version 1, no intro, 6 months, CAPTCHA off, 60 / 3 submissions an hour', () => {
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.PRIVACY_NOTICE_VERSION]).toBe(1);
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.CAREERS_INTRO_EN]).toBe('');
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.CAREERS_INTRO_AR]).toBe('');
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.RETENTION_MONTHS]).toBe(6);
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.CAPTCHA_ENABLED]).toBe(false);
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.LIMITS_PER_IP_PER_HOUR]).toBe(60);
    expect(SETTING_DEFAULTS[RecruitmentSettingKey.LIMITS_PER_IP_EMAIL_PER_HOUR]).toBe(3);
    for (const key of Object.values(RecruitmentSettingKey)) expect(key.startsWith('recruitment.')).toBe(true);
  });

  it('the default notice names no school, holds the retention slot in both languages and fills it', () => {
    for (const lang of ['en', 'ar'] as const) {
      const text = SETTING_DEFAULTS[lang === 'en' ? RecruitmentSettingKey.PRIVACY_NOTICE_EN : RecruitmentSettingKey.PRIVACY_NOTICE_AR];
      expect(text).toBe(DEFAULT_PRIVACY_NOTICE[lang]);
      expect(text).toContain('{retentionMonths}');
      expect(text.length).toBeLessThanOrEqual(RECRUITMENT_LIMITS.privacyNoticeMax);
      const shown = privacyNoticeText(text, 6);
      expect(shown).not.toContain('{retentionMonths}');
      expect(shown).toContain('6');
    }
    expect(DEFAULT_PRIVACY_NOTICE.ar).toMatch(/[؀-ۿ]/);
  });

  it('G-22 — the submission limits are settings within 10–1,000 and 1–20 an hour; retention 1–36 months', () => {
    expect(recruitmentSettingsSchema.safeParse({ perIpPerHour: 80, perIpEmailPerHour: 3, retentionMonths: 36 }).success).toBe(true);
    for (const bad of [{ perIpPerHour: 9 }, { perIpPerHour: 1001 }, { perIpEmailPerHour: 0 }, { perIpEmailPerHour: 21 }, { retentionMonths: 0 }, { retentionMonths: 37 }, { retentionMonths: 6.5 }]) {
      expect({ bad, ok: recruitmentSettingsSchema.safeParse(bad).success }).toEqual({ bad, ok: false });
    }
    // A notice can't be emptied.
    expect(fieldsOf(recruitmentSettingsSchema.safeParse({ privacyNoticeEn: '   ' }))).toEqual(['privacyNoticeEn']);
  });
});

describe('job schemas (T2)', () => {
  it('S1 / E2 — a draft saves with the English title only; publishing needs both titles and a description', () => {
    const draft = jobInputSchema.parse({ titleEn: 'Maths teacher' });
    expect(draft).toMatchObject({ titleEn: 'Maths teacher', titleAr: '', departmentId: null, openings: 1, questions: [] });
    const placed = { ...draft, departmentId: UUID(3), employmentType: 'FULL_TIME' };
    expect(fieldsOf(jobPublishSchema.safeParse({ ...placed, descriptionEn: 'Teach maths.' }))).toEqual(['titleAr']);
    expect(fieldsOf(jobPublishSchema.safeParse({ ...placed, titleAr: 'معلم رياضيات' }))).toEqual(['descriptionAr', 'descriptionEn']);
    expect(fieldsOf(jobPublishSchema.safeParse({ ...placed, titleAr: 'معلم رياضيات', descriptionAr: 'تدريس الرياضيات.' }))).toEqual([]);
    expect(fieldsOf(jobPublishSchema.safeParse({ ...placed, titleAr: 'معلم', descriptionEn: 'x', departmentId: null }))).toEqual(['departmentId']);
  });

  it('limits: titles 150, texts 5,000, openings 1–50, at most 10 questions with both labels', () => {
    expect(fieldsOf(jobInputSchema.safeParse({ titleEn: 'x'.repeat(151) }))).toEqual(['titleEn']);
    expect(fieldsOf(jobInputSchema.safeParse({ descriptionAr: 'x'.repeat(5001) }))).toEqual(['descriptionAr']);
    expect(fieldsOf(jobInputSchema.safeParse({ openings: 0 }))).toEqual(['openings']);
    expect(fieldsOf(jobInputSchema.safeParse({ openings: 51 }))).toEqual(['openings']);
    const question = { labelEn: 'Can you start in September?', labelAr: 'هل يمكنك البدء في سبتمبر؟', type: 'YES_NO' };
    expect(jobInputSchema.safeParse({ questions: Array(10).fill(question) }).success).toBe(true);
    expect(fieldsOf(jobInputSchema.safeParse({ questions: Array(11).fill(question) }))).toEqual(['questions']);
    expect(fieldsOf(jobInputSchema.safeParse({ questions: [{ ...question, labelAr: ' ' }] }))).toEqual(['questions.0.labelAr']);
  });

  it('an edit (PATCH) changes only what is sent: no defaults wipe the department or the questions', () => {
    expect(jobEditSchema.parse({ titleEn: 'Maths teacher (Primary)' })).toEqual({ titleEn: 'Maths teacher (Primary)' });
    expect(jobEditSchema.parse({})).toEqual({});
    // Sent explicitly, a field may still be cleared.
    expect(jobEditSchema.parse({ stageId: null, questions: [] })).toEqual({ stageId: null, questions: [] });
    expect(fieldsOf(jobEditSchema.safeParse({ openings: 0 }))).toEqual(['openings']);
    // Create keeps its defaults.
    expect(jobInputSchema.parse({})).toMatchObject({ departmentId: null, openings: 1, questions: [] });
  });

  it('E4 / S4 — reopen takes a deadline or none; a date that isn’t a day is refused', () => {
    expect(jobReopenSchema.safeParse({ deadline: '2027-01-31' }).success).toBe(true);
    expect(jobReopenSchema.safeParse({ deadline: null }).success).toBe(true);
    expect(jobReopenSchema.safeParse({ deadline: '2027-02-30' }).success).toBe(false);
  });
});

describe('application schemas (T4–T7)', () => {
  it('S10 (a) — no phone, a 13-digit national ID, consent false and a "maybe" yes/no are each named', () => {
    const result = applicationSubmitSchema.safeParse(
      submission({ phone: '', nationalId: '1234567890123', consent: false, answers: [{ questionId: UUID(1), value: { maybe: 1 } }] }),
    );
    expect(fieldsOf(result)).toEqual(['answers.0.value', 'consent', 'nationalId', 'phone']);
  });

  it('S10 (c) — a valid submission parses; an empty national ID or note is none', () => {
    const parsed = applicationSubmitSchema.parse(submission({ nationalId: ' ', note: '' }));
    expect(parsed).toMatchObject({ nationalId: null, note: null, consent: true, language: 'en' });
    expect(applicationSubmitSchema.safeParse(submission({ nationalId: '29001011234567' })).success).toBe(true);
  });

  it('E22 — consent must be exactly true (missing, false or "true" is refused)', () => {
    for (const consent of [undefined, false, 'true', 1]) {
      expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ consent })))).toEqual(['consent']);
    }
  });

  it('E21 — an answer twice to the same question is refused; text longer than a long answer too', () => {
    const twice = [
      { questionId: UUID(1), value: true },
      { questionId: UUID(1), value: false },
    ];
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ answers: twice })))).toEqual(['answers.1.questionId']);
    const long = [{ questionId: UUID(1), value: 'x'.repeat(RECRUITMENT_LIMITS.longAnswerMax + 1) }];
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ answers: long })))).toEqual(['answers.0.value']);
  });

  it('name 2–200, email ≤ 254 and an email, a phone that normalises', () => {
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ fullName: 'S' })))).toEqual(['fullName']);
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ email: 'not-an-email' })))).toEqual(['email']);
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ email: `${'a'.repeat(250)}@x.co` })))).toEqual(['email']);
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ phone: 'call me' })))).toEqual(['phone']);
    expect(fieldsOf(applicationSubmitSchema.safeParse(submission({ language: 'fr' })))).toEqual(['language']);
  });

  it('S18 / E28b / G-7 — reject needs a reason; "other" needs a note', () => {
    expect(fieldsOf(applicationRejectSchema.safeParse({ fromStage: 'INTERVIEW' }))).toEqual(['reason']);
    expect(fieldsOf(applicationRejectSchema.safeParse({ fromStage: 'INTERVIEW', reason: 'OTHER', note: '  ' }))).toEqual(['note']);
    expect(applicationRejectSchema.safeParse({ fromStage: 'INTERVIEW', reason: 'NO_SHOW_INTERVIEW', note: 'Called twice' }).success).toBe(true);
    expect(applicationRejectSchema.safeParse({ fromStage: 'INTERVIEW', reason: 'NOT_A_FIT' }).success).toBe(true);
  });

  it('G-5 / S19 — bulk reject: each row with the stage the list showed, one reason for all, "other" needs a note', () => {
    const row = (n: number, fromStage = 'NEW') => ({ id: UUID(n), fromStage });
    const items = Array.from({ length: 201 }, (_, i) => row(i + 1));
    // 201 parses here so the service can answer SELECTION_TOO_LARGE with the count.
    expect(bulkRejectSchema.parse({ items, reason: 'POSITION_FILLED' }).items).toHaveLength(201);
    expect(RECRUITMENT_LIMITS.bulkRejectMax).toBe(200);
    expect(fieldsOf(bulkRejectSchema.safeParse({ items: [], reason: 'POSITION_FILLED' }))).toEqual(['items']);
    expect(fieldsOf(bulkRejectSchema.safeParse({ items: [row(1)], reason: 'OTHER' }))).toEqual(['note']);
    expect(fieldsOf(bulkRejectSchema.safeParse({ items: [{ id: UUID(1) }], reason: 'NOT_A_FIT' }))).toEqual(['items.0.fromStage']);
    // The old shape (ids only) is refused: the server needs each row's stage.
    expect(fieldsOf(bulkRejectSchema.safeParse({ ids: [UUID(1)], reason: 'NOT_A_FIT' }))).toEqual(['items']);
  });

  it('G-5 — the same application twice counts once toward the 200 (the first row is kept)', () => {
    const twice = Array.from({ length: 200 }, (_, i) => ({ id: UUID(i + 1), fromStage: 'NEW' }));
    const parsed = bulkRejectSchema.parse({
      items: [...twice, { id: UUID(1), fromStage: 'SHORTLISTED' }, { id: UUID(2), fromStage: 'NEW' }],
      reason: 'POSITION_FILLED',
    });
    expect(parsed.items).toHaveLength(200);
    expect(parsed.items[0]).toEqual({ id: UUID(1), fromStage: 'NEW' });
  });

  it('E40b / G-23 — Delete now: applicant’s request alone is enough; "other" needs a note; the retention rule isn’t a choice', () => {
    expect(applicationDeleteNowSchema.safeParse({ reason: 'APPLICANT_REQUEST' }).success).toBe(true);
    expect(fieldsOf(applicationDeleteNowSchema.safeParse({ reason: 'OTHER' }))).toEqual(['note']);
    expect(applicationDeleteNowSchema.safeParse({ reason: 'OTHER', note: 'Duplicate of a paper application' }).success).toBe(true);
    expect(fieldsOf(applicationDeleteNowSchema.safeParse({ reason: 'RETENTION_RULE' }))).toEqual(['reason']);
  });

  it('a move names the stage the screen showed and goes only to a pipeline stage (reject and withdraw have their own)', () => {
    expect(fieldsOf(applicationMoveSchema.safeParse({ toStage: 'SHORTLISTED' }))).toEqual(['fromStage']);
    for (const toStage of ['NEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED']) {
      expect({ toStage, ok: applicationMoveSchema.safeParse({ fromStage: 'NEW', toStage }).success }).toEqual({ toStage, ok: true });
    }
    for (const toStage of ['REJECTED', 'WITHDRAWN', 'HIRING']) {
      expect(fieldsOf(applicationMoveSchema.safeParse({ fromStage: 'NEW', toStage }))).toEqual(['toStage']);
    }
  });

  it('interview date and place only with a move to Interview', () => {
    const at = '2027-02-03T10:00:00+02:00';
    expect(applicationMoveSchema.safeParse({ fromStage: 'SHORTLISTED', toStage: 'INTERVIEW', interviewAt: at, interviewPlace: 'Room 12' }).success).toBe(true);
    expect(applicationMoveSchema.safeParse({ fromStage: 'SHORTLISTED', toStage: 'INTERVIEW' }).success).toBe(true);
    expect(fieldsOf(applicationMoveSchema.safeParse({ fromStage: 'INTERVIEW', toStage: 'OFFER', interviewAt: at, interviewPlace: 'Room 12' }))).toEqual([
      'interviewAt',
      'interviewPlace',
    ]);
    // Sent empty, it is nothing.
    expect(applicationMoveSchema.safeParse({ fromStage: 'INTERVIEW', toStage: 'OFFER', interviewAt: null, interviewPlace: '' }).success).toBe(true);
  });

  it('E31 — a rating is 1–5 stars, or null to clear one’s own; a note is 1–2,000', () => {
    expect(applicationRatingSchema.safeParse({ stars: null }).success).toBe(true);
    for (const stars of [0, 6, 3.5]) expect(applicationRatingSchema.safeParse({ stars }).success).toBe(false);
    expect(applicationNoteSchema.safeParse({ text: ' ' }).success).toBe(false);
    expect(applicationNoteSchema.safeParse({ text: 'x'.repeat(2001) }).success).toBe(false);
  });
});

describe('audit and notifications', () => {
  it('application entries are on the application record; the CV opening is an access entry', () => {
    const applicationActions = Object.entries(AUDIT_ACTIONS).filter(([key]) => key.startsWith('recruitment.application.'));
    expect(applicationActions.length).toBe(11);
    for (const [, def] of applicationActions) expect(def.entityType).toBe('recruitment_application');
    expect(AUDIT_ACTIONS['recruitment.application.cv_open'].kind).toBe('access');
    expect(AUDIT_ACTIONS['recruitment.settings.update'].entityType).toBe('recruitment_settings');
  });

  it('the two types are reminders that can be turned off, for whoever manages applications or jobs', () => {
    expect(NOTIFICATION_TYPES['recruitment.application.received']).toMatchObject({
      category: 'reminder',
      canTurnOff: true,
      permission: 'recruitment.applications.manage',
    });
    expect(NOTIFICATION_TYPES['recruitment.job.closed_at_deadline']).toMatchObject({
      category: 'reminder',
      canTurnOff: true,
      permission: 'recruitment.jobs.manage',
    });
  });
});

describe('jobEditSchema (T2 review)', () => {
  const q = { id: '11111111-1111-4111-8111-111111111111', labelEn: 'Years?', labelAr: 'سنوات؟', type: 'SHORT_TEXT' };

  it('a question in an edit must say whether it is required: a label fix never becomes required → optional', () => {
    expect(jobEditSchema.safeParse({ questions: [q] }).success).toBe(false);
    expect(failingFields(jobEditSchema.safeParse({ questions: [q] }).error!)).toEqual(['questions.0.required']);
    expect(jobEditSchema.parse({ questions: [{ ...q, required: true }] }).questions?.[0]?.required).toBe(true);
  });

  it('creating still defaults required to false', () => {
    expect(jobInputSchema.parse({ questions: [q] }).questions[0]?.required).toBe(false);
  });
});

describe('jobPublishMissing — what a draft still needs before Publish (T10)', () => {
  const complete = {
    titleEn: 'Maths teacher',
    titleAr: 'معلم رياضيات',
    departmentId: 'd',
    employmentType: 'FULL_TIME',
    hasDescription: true,
  };

  it('nothing for a complete draft; each gap by name, in order, a blank title counting as missing', () => {
    expect(jobPublishMissing(complete)).toEqual([]);
    expect(
      jobPublishMissing({ titleEn: ' ', titleAr: '', departmentId: null, employmentType: null, hasDescription: false }),
    ).toEqual([...JOB_PUBLISH_FIELDS]);
    expect(jobPublishMissing({ ...complete, hasDescription: false })).toEqual(['description']);
  });
});
