import { describe, expect, it } from 'vitest';
import { createTranslator, getBaseMessages, hasMessage, mergeMessages, type Locale } from '@/shared/lib/i18n';
import { auditMessages } from '../messages';
import { actorName, changeRows, fileChangeText, formatAuditValue, isMoneyField } from './entry-text';

const NBSP = ' ';

function deps(locale: Locale) {
  const messages = mergeMessages(getBaseMessages(locale), auditMessages(locale));
  return { t: createTranslator(messages, locale), has: (k: string) => hasMessage(messages, k), locale };
}

/** A value of an employee's entry as the timeline reads it in `locale`. */
function employeeValue(field: string, value: unknown, locale: Locale): string {
  const { t, has } = deps(locale);
  return formatAuditValue(field, value, t, has, locale, 'employee');
}

describe('formatAuditValue: employee fields read as the record shows them, never raw', () => {
  it('insurance status reads as its label, not the enum', () => {
    expect(employeeValue('insuranceStatus', 'NOT_INSURED', 'en')).toBe('Not insured');
    expect(employeeValue('insuranceStatus', 'INSURED', 'en')).toBe('Insured');
    expect(employeeValue('insuranceStatus', 'NOT_INSURED', 'ar')).toBe('غير مؤمَّن عليه');
    expect(employeeValue('insuranceStatus', 'INSURED', 'ar')).toBe('مؤمَّن عليه');
  });

  it('insured salary reads as money, not piastres', () => {
    expect(isMoneyField('insuredSalary')).toBe(true);
    expect(employeeValue('insuredSalary', 650000, 'en')).toBe(`EGP${NBSP}6,500.00`);
    expect(employeeValue('insuredSalary', 650000, 'ar')).toBe(`6,500.00${NBSP}ج.م`);
    // Not insured: no insured salary.
    expect(employeeValue('insuredSalary', null, 'en')).toBe('—');
  });

  it('basic salary as text reads as money too', () => {
    expect(employeeValue('basicSalary', 1300000, 'en')).toBe(`EGP${NBSP}13,000.00`);
  });

  it('highest degree reads as its label, not the enum', () => {
    expect(employeeValue('highestDegree', 'BACHELOR', 'en')).toBe("Bachelor's degree");
    expect(employeeValue('highestDegree', 'MASTER', 'ar')).toBe('ماجستير');
    expect(employeeValue('highestDegree', null, 'en')).toBe('—');
  });

  it('the insurance registration date reads as a date', () => {
    expect(employeeValue('insuranceRegistrationDate', '2026-11-01', 'en')).toBe('1 Nov 2026');
  });

  it('the rest of the record: enums, a yes/no, a stage by name', () => {
    expect(employeeValue('gender', 'FEMALE', 'en')).toBe('Female');
    expect(employeeValue('workSystem', 'FULL_TIME', 'en')).toBe('Full-time');
    expect(employeeValue('status', 'INACTIVE', 'en')).toBe('Inactive');
    expect(employeeValue('usesBus', true, 'en')).toBe('Yes');
    expect(employeeValue('stageId', { nameEn: 'Primary', nameAr: 'الابتدائية' }, 'ar')).toBe('الابتدائية');
  });
});

describe('formatAuditValue: a contract entry reads its values, never the stored enums (spec 2026-11-24)', () => {
  const contractValue = (field: string, value: unknown, locale: Locale) => {
    const { t, has } = deps(locale);
    return formatAuditValue(field, value, t, has, locale, 'employee_contract');
  };

  it('status, who did not renew, the timing, the early termination and the end reason', () => {
    expect(contractValue('status', 'RENEWED', 'en')).toBe('Renewed');
    expect(contractValue('status', 'NOT_RENEWED', 'ar')).toBe('لن يُجدد');
    expect(contractValue('nonRenewalBy', 'EMPLOYEE', 'en')).toBe("The employee's notice");
    expect(contractValue('noticeTiming', 'LATE', 'en')).toBe('Late');
    expect(contractValue('earlyTerminationTiming', 'CALENDAR_NOT_SET', 'en')).toBe('Calendar not set');
    expect(contractValue('earlyTermination', 'REJECTED', 'en')).toBe('Rejected');
    expect(contractValue('endReason', 'ARTICLE_148', 'en')).toBe('Dismissal (Article 148)');
    expect(contractValue('endsOn', '2027-05-31', 'en')).toBe('31 May 2027');
  });

  it('a contract document never shows its stored path', () => {
    const { t } = deps('en');
    expect(fileChangeText('document', null, '/files/contract-documents/a.pdf', t)).toBe('Document attached');
    expect(contractValue('document', '/files/contract-documents/a.pdf', 'en')).toBe('Uploaded');
  });
});

describe('changeRows: an insurance edit', () => {
  it('keeps one line per changed field, labelled in the screen language', () => {
    const changes = [
      { field: 'insuranceStatus', before: 'NOT_INSURED', after: 'INSURED' },
      { field: 'insuredSalary', before: null, after: 650000 },
    ];
    const en = deps('en');
    expect(changeRows(changes, en.t, en.has, 'en', 'employee').map((r) => r.label)).toEqual([
      'Insurance status',
      'Insured salary',
    ]);
    const ar = deps('ar');
    expect(changeRows(changes, ar.t, ar.has, 'ar', 'employee').map((r) => r.label)).toEqual([
      'حالة التأمين',
      'الأجر التأميني',
    ]);
  });
});

describe('changeRows: a backdated approval’s recount entry', () => {
  // `hr.penalty.recount` (penalty-records.service): which penalty moved, its level / days, and the
  // penalty whose approval moved it. The first label names a field, like the record's own "Date",
  // never a dangling "Penalty of" (dry run 2026-11-20 b).
  const changes = [
    { field: 'penaltyDate', before: null, after: '2026-11-16' },
    { field: 'level', before: 3, after: 4 },
    { field: 'days', before: 1, after: 2 },
    { field: 'recountedAfter', before: null, after: '2026-11-05' },
  ];

  it.each([
    ['en', ['Penalty date', 'Occurrence', 'Days', 'Raised by approving the penalty dated']],
    ['ar', ['تاريخ الجزاء', 'المرة', 'الأيام', 'ارتفعت مرته باعتماد جزاء بتاريخ']],
  ] as const)('%s: labels read as fields, never "Penalty of"', (locale, labels) => {
    const d = deps(locale);
    const rows = changeRows(changes, d.t, d.has, locale, 'penalty', 'hr.penalty.recount');
    expect(rows.map((r) => r.label)).toEqual(labels);
    expect(rows.map((r) => r.label).join(' ')).not.toMatch(/Penalty of|جزاء يوم/);
  });
});

describe('stored files read in words, never their file names', () => {
  const PHOTO = '/files/employee-photos/37af9816-ca92-4608-89d2-be9666bc1289.jpg';
  const NEW_PHOTO = '/files/employee-photos/70df5c73-e190-4881-aa0b-188ba94c1e6a.jpg';
  const LOGO = '/files/school/logo-1a2b.png';

  it.each([
    ['en', null, PHOTO, 'Photo added'],
    ['en', PHOTO, NEW_PHOTO, 'Photo changed'],
    ['en', PHOTO, null, 'Photo removed'],
    ['ar', null, PHOTO, 'أُضيفت صورة'],
    ['ar', PHOTO, NEW_PHOTO, 'تغيّرت الصورة'],
    ['ar', PHOTO, '', 'حُذفت الصورة'],
  ] as const)('photo (%s): %s → %s reads "%s"', (locale, before, after, text) => {
    const { t, has } = deps(locale);
    expect(fileChangeText('photoUrl', before, after, t)).toBe(text);
    const rows = changeRows([{ field: 'photoUrl', before, after }], t, has, locale, 'employee');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text).toBe(text);
  });

  it.each([
    ['en', null, LOGO, 'School logo added'],
    ['en', LOGO, '/files/school/logo-9z.png', 'School logo changed'],
    ['en', LOGO, null, 'School logo removed'],
    ['ar', null, LOGO, 'أُضيف شعار المدرسة'],
    ['ar', LOGO, '/files/school/logo-9z.png', 'تغيّر شعار المدرسة'],
    ['ar', LOGO, null, 'حُذف شعار المدرسة'],
  ] as const)('school logo (%s): %s → %s reads "%s"', (locale, before, after, text) => {
    const { t, has } = deps(locale);
    const rows = changeRows([{ field: 'school.logoUrl', before, after }], t, has, locale, 'school_settings');
    expect(rows.map((r) => r.text)).toEqual([text]);
  });

  it('a new employee with a photo: "Photo added" among the other lines; no file name anywhere', () => {
    const { t, has } = deps('en');
    const rows = changeRows(
      [
        { field: 'code', before: null, after: 'EMP-0001' },
        { field: 'photoUrl', before: null, after: PHOTO },
      ],
      t,
      has,
      'en',
      'employee',
    );
    expect(rows.map((r) => r.text ?? r.label)).toEqual(['Code', 'Photo added']);
    expect(formatAuditValue('photoUrl', PHOTO, t, has, 'en', 'employee')).toBe('Uploaded');
    expect(formatAuditValue('school.logoUrl', LOGO, t, has, 'en')).not.toContain('logo-1a2b');
  });

  it('no file on either side writes no line; other fields are not file fields', () => {
    const { t, has } = deps('en');
    expect(fileChangeText('photoUrl', null, '', t)).toBeNull();
    expect(fileChangeText('phone', null, '011', t)).toBeNull();
    expect(changeRows([{ field: 'photoUrl', before: null, after: null }], t, has, 'en', 'employee')).toEqual([]);
  });
});

describe('formatAuditValue: times read 12-hour with AM/PM (ص/م), never 24-hour', () => {
  it('the school work hours (stored HH:mm) and an instant (school time)', () => {
    const en = deps('en');
    const ar = deps('ar');
    expect(formatAuditValue('school.workStart', '07:30', en.t, en.has, 'en')).toBe(`7:30${NBSP}AM`);
    expect(formatAuditValue('school.workEnd', '15:00', en.t, en.has, 'en')).toBe(`3:00${NBSP}PM`);
    expect(formatAuditValue('school.workEnd', '15:00', ar.t, ar.has, 'ar')).toBe(`3:00${NBSP}م`);
    expect(formatAuditValue('transferredAt', '2026-11-20T14:07:00.000Z', en.t, en.has, 'en')).toBe(
      `20 Nov 2026, 4:07${NBSP}PM`,
    );
  });
});

describe('penalty actions in the timeline (spec 2026-11-25)', () => {
  const penalty = (field: string, value: unknown, locale: Locale) => {
    const { t, has } = deps(locale);
    return formatAuditValue(field, value, t, has, locale, 'penalty');
  };

  it('S67 + edge case 26: old entries holding DEDUCT_DAYS etc. still read through the kept locale keys', () => {
    expect(penalty('action', 'DEDUCT_DAYS', 'en')).toBe('Deduct days');
    expect(penalty('action', 'INVESTIGATION', 'ar')).toBe('إحالة للتحقيق');
  });

  it('new entries: the action by its names as then, its effect, its percent and fixed amount', () => {
    expect(penalty('action', { nameEn: 'Salary deduction %', nameAr: 'خصم نسبة من الراتب' }, 'ar')).toBe('خصم نسبة من الراتب');
    expect(penalty('effect', 'DEDUCT_PERCENT', 'en')).toBe('Deduct a % of salary');
    expect(penalty('percentBase', 'BASIC_SALARY', 'en')).toBe('Basic salary');
    expect(penalty('percent', 2.5, 'en')).toBe('2.5%');
    expect(penalty('fixedAmount', 30000, 'en')).toBe(`EGP${NBSP}300.00`);
  });
});

describe('actorName: who did it (recruitment T8, scenario 34)', () => {
  const mona = { id: 'u1', name: 'Mona', employeeId: null };

  it('an entry made with the website’s key reads "Careers website" / "موقع الوظائف"', () => {
    expect(actorName({ actor: null, service: 'website' }, deps('en').t)).toBe('Careers website');
    expect(actorName({ actor: null, service: 'website' }, deps('ar').t)).toBe('موقع الوظائف');
  });

  it('a person by their name; nobody → "System"', () => {
    expect(actorName({ actor: mona }, deps('en').t)).toBe('Mona');
    expect(actorName({ actor: null, service: null }, deps('en').t)).toBe('System');
    expect(actorName({ actor: null }, deps('ar').t)).toBe('النظام');
  });
});

describe('formatAuditValue: recruitment entries read in words, never codes (T22 dry run)', () => {
  const value = (field: string, v: unknown, locale: Locale, type: 'recruitment_application' | 'recruitment_job') => {
    const { t, has } = deps(locale);
    return formatAuditValue(field, v, t, has, locale, type);
  };

  it("an application's stage and reasons", () => {
    expect(value('stage', 'SHORTLISTED', 'en', 'recruitment_application')).toBe('Shortlisted');
    expect(value('stage', 'HIRED', 'ar', 'recruitment_application')).toBe('تم التعيين');
    expect(value('decidedFromStage', 'SHORTLISTED', 'ar', 'recruitment_application')).toBe('القائمة المختصرة');
    expect(value('rejectionReason', 'NOT_A_FIT', 'ar', 'recruitment_application')).toBe('غير مناسب');
    expect(value('rejectionReason', 'NOT_A_FIT', 'en', 'recruitment_application')).toBe('Not a fit');
    expect(value('deletionReason', 'APPLICANT_REQUEST', 'en', 'recruitment_application')).toBe('The applicant’s request');
  });

  it("a job's status, how it closed and its employment type", () => {
    expect(value('status', 'OPEN', 'en', 'recruitment_job')).toBe('Open');
    expect(value('status', 'DRAFT', 'ar', 'recruitment_job')).toBe('مسودة');
    expect(value('employmentType', 'FULL_TIME', 'ar', 'recruitment_job')).toBe('دوام كامل');
    expect(value('employmentType', 'FULL_TIME', 'en', 'recruitment_job')).toBe('Full-time');
  });

  it('the marks for text the log never keeps', () => {
    expect(value('interviewPlace', 'set', 'en', 'recruitment_application')).toBe('Set');
    expect(value('interviewPlace', 'changed', 'en', 'recruitment_application')).toBe('Changed');
    expect(value('interviewAt', 'set', 'ar', 'recruitment_application')).toBe('حُدِّد');
    expect(value('interviewPlace', 'changed', 'ar', 'recruitment_application')).toBe('تغيّر');
    expect(value('rejectionNote', 'added', 'ar', 'recruitment_application')).toBe('أُضيفت');
    expect(value('deletionNote', 'added', 'en', 'recruitment_application')).toBe('Added');
    expect(value('descriptionEn', '#0123456789ab', 'en', 'recruitment_job')).toBe('Text (not kept in the log)');
    expect(value('requirementsAr', '#0123456789ab', 'ar', 'recruitment_job')).toBe('نص (لا يُحفظ في السجل)');
  });

  it("an interview round's result, type, place and note in words (owner, 2026-12-05)", () => {
    expect(value('roundResult', 'PASSED', 'en', 'recruitment_application')).toBe('Passed');
    expect(value('roundResult', 'NO_SHOW', 'en', 'recruitment_application')).toBe('Didn’t attend');
    expect(value('roundResult', 'SCHEDULED', 'ar', 'recruitment_application')).not.toBe('SCHEDULED');
    expect(value('roundType', { nameEn: 'Technical', nameAr: 'فنية' }, 'ar', 'recruitment_application')).toBe('فنية');
    expect(value('roundPlace', 'set', 'en', 'recruitment_application')).toBe('Set');
    expect(value('roundNote', 'changed', 'ar', 'recruitment_application')).toBe('تغيّر');
    expect(value('roundCancelled', true, 'en', 'recruitment_application')).toBe('Yes');
  });

  it("leaves another record's fields alone", () => {
    expect(value('titleEn', 'Set', 'en', 'recruitment_job')).toBe('Set');
    // Only the fields that hold a mark or a fingerprint read as one: a title "set" or "#…" stays as typed.
    expect(value('titleEn', 'set', 'en', 'recruitment_job')).toBe('set');
    expect(value('titleAr', '#0123456789ab', 'ar', 'recruitment_job')).toBe('#0123456789ab');
    expect(value('reference', 'added', 'en', 'recruitment_application')).toBe('added');
    const { t, has } = deps('en');
    expect(formatAuditValue('stage', 'NEW', t, has, 'en', 'employee')).toBe('NEW');
  });
});
