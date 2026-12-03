import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CV_UPLOAD, ErrorCode, JobQuestionType, JobStatus, normalizeApplicantPhone } from '@school-erp/shared';
import { detectDocumentType } from '../../../core/settings';
import {
  addDays,
  answerProblems,
  checkSubmission,
  cvVerdict,
  jobGoneFromWebsite,
  newApplicationGroupKey,
  sameApplicant,
  type IntakeQuestion,
} from './intake.pure';

/*
 * Intake's pure rules (plan T4): the job as a submission sees it, the fields and answers, the CV, the
 * matching forms, the notification group. Named after the plan's edge cases (E15–E23b) and the blind
 * scenarios (S10–S13, S28). Fixed instants in Cairo time; real CV files from `test/fixtures/cv`.
 */

const FIXTURES = join(__dirname, '../../../../test/fixtures/cv');
const fixture = (name: string) => readFileSync(join(FIXTURES, name));

const YES_NO = '11111111-1111-4111-8111-111111111111';
const SHORT = '22222222-2222-4222-8222-222222222222';
const LONG = '33333333-3333-4333-8333-333333333333';
const OTHER_JOBS = '44444444-4444-4444-8444-444444444444';

const QUESTIONS: IntakeQuestion[] = [
  { id: YES_NO, type: JobQuestionType.YES_NO, required: true },
  { id: SHORT, type: JobQuestionType.SHORT_TEXT, required: false },
  { id: LONG, type: JobQuestionType.LONG_TEXT, required: false },
];

const valid = (over: Record<string, unknown> = {}) => ({
  fullName: 'Nour Hassan',
  phone: '01001234567',
  email: 'Nour@Mail.com',
  nationalId: null,
  note: null,
  answers: [{ questionId: YES_NO, value: true }],
  consent: true,
  privacyNoticeVersion: 3,
  language: 'en',
  ...over,
});

/** A Cairo wall-clock time in winter (UTC+2). */
const cairo = (iso: string) => new Date(`${iso}+02:00`);

describe('intake rules', () => {
  describe('the job (G-11)', () => {
    const open = { status: JobStatus.OPEN, deadline: '2027-01-14', closedAt: null };

    it('E49 — a draft or an archived job is not named to the website', () => {
      expect(jobGoneFromWebsite({ ...open, status: JobStatus.DRAFT }, cairo('2027-01-10T10:00:00'))).toBe(true);
      expect(jobGoneFromWebsite({ ...open, status: JobStatus.ARCHIVED }, cairo('2027-01-10T10:00:00'))).toBe(true);
      expect(jobGoneFromWebsite(open, cairo('2027-01-10T10:00:00'))).toBe(false);
    });

    it('G-11 — closed by hand on 1 Jul: still answered (409) through 31 Jul, gone (404) from 1 Aug', () => {
      const closed = { status: JobStatus.CLOSED, deadline: null, closedAt: new Date('2027-07-01T09:00:00Z') };
      expect(jobGoneFromWebsite(closed, new Date('2027-07-31T20:59:00Z'))).toBe(false); // 31 Jul 23:59 Cairo (summer)
      expect(jobGoneFromWebsite(closed, new Date('2027-07-31T21:00:01Z'))).toBe(true); // 1 Aug 00:00:01 Cairo
    });

    it('G-11 — an Open job past its deadline counts as closed at the deadline day’s end', () => {
      expect(jobGoneFromWebsite(open, cairo('2027-02-13T12:00:00'))).toBe(false); // 30th day after 14 Jan
      expect(jobGoneFromWebsite(open, cairo('2027-02-14T00:00:01'))).toBe(true);
    });

    it('addDays crosses months and leap days', () => {
      expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
      expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
      expect(addDays('2027-07-01', 30)).toBe('2027-07-31');
    });
  });

  describe('fields and answers', () => {
    it('S10 (a) — no phone, a 13-digit national ID, consent false and "maybe" for yes/no: all four named at once', () => {
      const result = checkSubmission(
        valid({ phone: '', nationalId: '1234567890123', consent: false, answers: [{ questionId: YES_NO, value: 'maybe' }] }),
        QUESTIONS,
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.fields).toEqual(expect.arrayContaining(['phone', 'nationalId', 'consent', `answers.${YES_NO}`]));
    });

    it('S10 (c) — a valid submission: answers to store, email and phone in matching form', () => {
      const result = checkSubmission(valid({ answers: [{ questionId: YES_NO, value: false }, { questionId: SHORT, value: '  ok  ' }] }), QUESTIONS);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.emailNorm).toBe('nour@mail.com');
      expect(result.phoneNorm).toBe('+201001234567');
      expect(result.answers).toEqual([
        { questionId: YES_NO, valueText: null, valueBool: false },
        { questionId: SHORT, valueText: 'ok', valueBool: null },
      ]);
    });

    it('E21 — a required question unanswered', () => {
      expect(answerProblems(QUESTIONS, [])).toEqual([`answers.${YES_NO}`]);
    });

    it('E21 — an answer to another job’s question', () => {
      expect(answerProblems(QUESTIONS, [{ questionId: YES_NO, value: true }, { questionId: OTHER_JOBS, value: 'x' }])).toEqual([
        `answers.${OTHER_JOBS}`,
      ]);
    });

    it('E21 — text for yes/no, and true/false for a text question', () => {
      expect(answerProblems(QUESTIONS, [{ questionId: YES_NO, value: 'yes' }, { questionId: LONG, value: true }])).toEqual([
        `answers.${YES_NO}`,
        `answers.${LONG}`,
      ]);
    });

    it('a short answer over 200 characters is refused; a long one up to 2,000 is fine', () => {
      expect(
        answerProblems(QUESTIONS, [
          { questionId: YES_NO, value: true },
          { questionId: SHORT, value: 'x'.repeat(201) },
          { questionId: LONG, value: 'x'.repeat(2000) },
        ]),
      ).toEqual([`answers.${SHORT}`]);
    });

    it('an empty text is no answer (not stored, and a required text left empty is missing)', () => {
      const required: IntakeQuestion[] = [{ id: SHORT, type: JobQuestionType.SHORT_TEXT, required: true }];
      expect(answerProblems(required, [{ questionId: SHORT, value: '   ' }])).toEqual([`answers.${SHORT}`]);
      const result = checkSubmission(valid({ answers: [{ questionId: YES_NO, value: true }, { questionId: SHORT, value: '' }] }), QUESTIONS);
      expect(result.ok && result.answers.map((a) => a.questionId)).toEqual([YES_NO]);
    });

    it('E22 — consent missing', () => {
      const result = checkSubmission(valid({ consent: undefined }), QUESTIONS);
      expect(result.ok ? [] : result.fields).toEqual(['consent']);
    });

    it('a body that is no object names its fields instead of throwing', () => {
      const result = checkSubmission('nonsense', QUESTIONS);
      expect(result.ok).toBe(false);
    });
  });

  describe('matching forms (G-10)', () => {
    it.each([
      ['01001234567'],
      ['+20 100 123 4567'],
      ['00201001234567'],
      ['201001234567'],
      ['1001234567'],
      ['(0100) 123-4567'],
      ['٠١٠٠١٢٣٤٥٦٧'],
      ['+20 (0) 100 123 4567'],
      ['+2001001234567'],
      [String.fromCharCode(0x200f) + '+20 100 123 4567' + String.fromCharCode(0x200e)],
      [[0x2066, '010', 0x200b, '0123', 0x202a, '4567', 0x2069].map((p) => (typeof p === 'number' ? String.fromCharCode(p) : p)).join('')],
    ])('S12 / E16 — %s is +201001234567', (typed) => {
      expect(normalizeApplicantPhone(typed)).toBe('+201001234567');
    });

    it('another country keeps its own code; nonsense is no phone', () => {
      expect(normalizeApplicantPhone('+44 20 7946 0958')).toBe('+442079460958');
      expect(normalizeApplicantPhone('abc')).toBeNull();
    });

    it('S12 — an email matches lower-cased and trimmed', () => {
      const result = checkSubmission(valid({ email: '  NOUR@mail.COM ' }), QUESTIONS);
      expect(result.ok && result.emailNorm).toBe('nour@mail.com');
    });

    it('G-3 / G-6 — a contact is the applicant by email or by phone; a missing one never matches', () => {
      const applicant = { emailNorm: 'nour@mail.com', phoneNorm: '+201001234567' };
      expect(sameApplicant({ emailNorm: 'nour@mail.com', phoneNorm: null }, applicant)).toBe(true);
      expect(sameApplicant({ emailNorm: null, phoneNorm: '+201001234567' }, applicant)).toBe(true);
      expect(sameApplicant({ emailNorm: null, phoneNorm: null }, applicant)).toBe(false);
      expect(sameApplicant({ emailNorm: 'a@b.c', phoneNorm: '+20111' }, applicant)).toBe(false);
    });
  });

  describe('the CV (S11, E19, E23b)', () => {
    const verdict = (buffer: Buffer) => cvVerdict(buffer.length, detectDocumentType(buffer));

    it('S11 (a) / (g) — a real PDF and a real .docx are taken', () => {
      expect(verdict(fixture('cv.pdf'))).toEqual({ ok: true, type: 'pdf' });
      expect(verdict(fixture('cv.docx'))).toEqual({ ok: true, type: 'docx' });
    });

    it('S11 (c) / E19 — a Windows program renamed cv.pdf → INVALID_FILE_TYPE', () => {
      expect(verdict(fixture('program.exe.pdf'))).toEqual({ ok: false, code: ErrorCode.INVALID_FILE_TYPE });
    });

    it('S11 (d) / E19 — a .docx with macros → INVALID_FILE_TYPE', () => {
      expect(verdict(fixture('macros.docx'))).toEqual({ ok: false, code: ErrorCode.INVALID_FILE_TYPE });
    });

    it('S11 (e) — an old .doc → INVALID_FILE_TYPE', () => {
      expect(verdict(fixture('old.doc'))).toEqual({ ok: false, code: ErrorCode.INVALID_FILE_TYPE });
    });

    it('S11 (f) / E19 — a ZIP bomb → INVALID_FILE_TYPE, from its directory', () => {
      expect(verdict(fixture('bomb.docx'))).toEqual({ ok: false, code: ErrorCode.INVALID_FILE_TYPE });
    });

    it('E23b / G-12 — exactly 5,242,880 bytes is taken; 5,242,881 → FILE_TOO_LARGE', () => {
      const pdf = (size: number) => Buffer.concat([fixture('cv.pdf'), Buffer.alloc(size - fixture('cv.pdf').length, 0x20)]);
      expect(CV_UPLOAD.maxBytes).toBe(5_242_880);
      expect(verdict(pdf(5_242_880))).toEqual({ ok: true, type: 'pdf' });
      expect(verdict(pdf(5_242_881))).toEqual({ ok: false, code: ErrorCode.FILE_TOO_LARGE });
    });

    it('an image is not a CV, and no file at all is a missing field', () => {
      expect(cvVerdict(100, 'png')).toEqual({ ok: false, code: ErrorCode.INVALID_FILE_TYPE });
      expect(cvVerdict(0, null)).toEqual({ ok: false, code: ErrorCode.VALIDATION_FAILED });
    });
  });

  describe('the notification group (S28, G-4)', () => {
    it('one group per job per school day (Cairo): 23:59 and 00:01 are two days', () => {
      expect(newApplicationGroupKey('job-1', cairo('2027-03-08T09:00:00'))).toBe('job-1:2027-03-08');
      expect(newApplicationGroupKey('job-1', cairo('2027-03-08T23:59:00'))).toBe('job-1:2027-03-08');
      expect(newApplicationGroupKey('job-1', cairo('2027-03-09T00:01:00'))).toBe('job-1:2027-03-09');
      expect(newApplicationGroupKey('job-2', cairo('2027-03-08T09:00:00'))).not.toBe(newApplicationGroupKey('job-1', cairo('2027-03-08T09:00:00')));
    });
  });
});
