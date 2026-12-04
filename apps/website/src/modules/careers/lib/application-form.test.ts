import { CV_UPLOAD, RECRUITMENT_LIMITS, applicationSubmitSchema, type WebsiteJobQuestion } from '@school-erp/shared';
import { describe, expect, it } from 'vitest';
import { FORM_RULES } from './form-rules';
import {
  applicationJson,
  checkForm,
  cvProblem,
  EMPTY_VALUES,
  fieldOrder,
  fieldsFromServer,
  fileSize,
  holdBeforeSending,
  newSubmissionId,
  SubmissionSession,
  type FormValues,
} from './application-form';

/*
 * The application form's rules in the browser (plan T18; spec → F2): what it refuses before
 * sending, the CV picker's check (G-12: exactly 5 MB is fine), the JSON it sends (which the shared
 * schema accepts), the server's field names mapped back, the hold before sending and the id.
 */

const Q_SHORT: WebsiteJobQuestion = { id: '11111111-1111-4111-8111-111111111111', label: { en: 'Years teaching?', ar: 'سنوات التدريس؟' }, type: 'SHORT_TEXT', required: true };
const Q_YES: WebsiteJobQuestion = { id: '22222222-2222-4222-8222-222222222222', label: { en: 'Start in February?', ar: 'البدء في فبراير؟' }, type: 'YES_NO', required: true };
const Q_LONG: WebsiteJobQuestion = { id: '33333333-3333-4333-8333-333333333333', label: { en: 'Anything else?', ar: 'شيء آخر؟' }, type: 'LONG_TEXT', required: false };
const QUESTIONS = [Q_SHORT, Q_YES, Q_LONG];

const FILLED: FormValues = {
  fullName: 'Mariam Adel',
  phone: '010 1234 5678',
  email: 'mariam@example.com',
  nationalId: '',
  note: '',
  answers: { [Q_SHORT.id]: '5', [Q_YES.id]: false },
  consent: true,
};
const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
const OK_CV = { meta: { name: 'cv.pdf', size: 1000 }, problem: null };

describe('the form’s rules come from the shared limits', () => {
  it('FORM_RULES = RECRUITMENT_LIMITS and CV_UPLOAD (5 MB = 5,242,880 bytes)', () => {
    expect(FORM_RULES).toEqual({
      fullNameMin: RECRUITMENT_LIMITS.fullNameMin,
      fullNameMax: RECRUITMENT_LIMITS.fullNameMax,
      emailMax: RECRUITMENT_LIMITS.emailMax,
      phoneMax: RECRUITMENT_LIMITS.phoneMax,
      noteMax: RECRUITMENT_LIMITS.applicantNoteMax,
      shortAnswerMax: RECRUITMENT_LIMITS.shortAnswerMax,
      longAnswerMax: RECRUITMENT_LIMITS.longAnswerMax,
      cvMaxBytes: CV_UPLOAD.maxBytes,
    });
    expect(FORM_RULES.cvMaxBytes).toBe(5_242_880);
  });
});

describe('checkForm', () => {
  it('a filled form has no problems', () => {
    expect(checkForm(FILLED, QUESTIONS, OK_CV, FORM_RULES)).toEqual({});
  });

  it('an empty form: every required field, the CV, the required questions and the consent', () => {
    expect(checkForm(EMPTY_VALUES, QUESTIONS, null, FORM_RULES)).toEqual({
      fullName: 'required',
      phone: 'required',
      email: 'required',
      cv: 'required',
      [`answer:${Q_SHORT.id}`]: 'required',
      [`answer:${Q_YES.id}`]: 'required',
      consent: 'required',
    });
  });

  it('wrong values: a one-letter name, a phone with letters, an email without a domain, a 13-digit national ID, too long', () => {
    const errors = checkForm(
      { ...FILLED, fullName: 'M', phone: '010-abc', email: 'mariam@', nationalId: '2990101123456', note: 'x'.repeat(1001), answers: { ...FILLED.answers, [Q_SHORT.id]: 'x'.repeat(201) } },
      QUESTIONS,
      OK_CV,
      FORM_RULES,
    );
    expect(errors).toEqual({ fullName: 'tooShort', phone: 'invalid', email: 'invalid', nationalId: 'invalid', note: 'tooLong', [`answer:${Q_SHORT.id}`]: 'tooLong' });
  });

  it('Arabic digits in the phone and the national ID are fine; "No" is an answer to a yes/no question', () => {
    const errors = checkForm({ ...FILLED, phone: '٠١٠ ١٢٣٤ ٥٦٧٨', nationalId: '٢٩٩٠١٠١١٢٣٤٥٦٧' }, QUESTIONS, OK_CV, FORM_RULES);
    expect(errors).toEqual({});
  });

  it('the CV picker’s own problem is kept', () => {
    expect(checkForm(FILLED, QUESTIONS, { meta: { name: 'cv.exe', size: 10 }, problem: 'cvType' }, FORM_RULES)).toEqual({ cv: 'cvType' });
  });

  it('the fields in the order they appear (details, CV, questions, note, consent)', () => {
    expect(fieldOrder([Q_SHORT])).toEqual(['fullName', 'phone', 'email', 'nationalId', 'cv', `answer:${Q_SHORT.id}`, 'note', 'consent']);
  });
});

describe('cvProblem (the CV picker, F2)', () => {
  it('G-12: exactly 5,242,880 bytes is fine; one byte more is too big', () => {
    expect(cvProblem({ name: 'cv.pdf', size: 5_242_880 }, PDF_HEAD, FORM_RULES)).toBeNull();
    expect(cvProblem({ name: 'cv.pdf', size: 5_242_881 }, PDF_HEAD, FORM_RULES)).toBe('cvSize');
  });

  it('by name: .pdf and .docx only (any case); .doc, .docm, images refused', () => {
    expect(cvProblem({ name: 'CV.PDF', size: 10 }, null, FORM_RULES)).toBeNull();
    expect(cvProblem({ name: 'cv.docx', size: 10 }, new Uint8Array([0x50, 0x4b, 0x03, 0x04]), FORM_RULES)).toBeNull();
    for (const name of ['cv.doc', 'cv.docm', 'cv.png', 'cv', 'cv.pdf.exe']) expect(cvProblem({ name, size: 10 }, null, FORM_RULES)).toBe('cvType');
  });

  it('by content: a renamed file whose first bytes are neither %PDF- nor a ZIP; an empty file', () => {
    expect(cvProblem({ name: 'cv.pdf', size: 10 }, new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), FORM_RULES)).toBe('cvType');
    expect(cvProblem({ name: 'cv.pdf', size: 0 }, new Uint8Array(), FORM_RULES)).toBe('cvType');
  });
});

describe('applicationJson', () => {
  it('what the ERP takes: trimmed, empty optional fields null, the answers given in question order, the notice version and language', () => {
    const json = applicationJson(
      { ...FILLED, fullName: '  Mariam Adel ', nationalId: ' ٢٩٩٠١٠١١٢٣٤٥٦٧ ', answers: { [Q_YES.id]: false, [Q_SHORT.id]: ' 5 ', [Q_LONG.id]: '  ' } },
      QUESTIONS,
      3,
      'ar',
    );
    expect(json).toEqual({
      fullName: 'Mariam Adel',
      phone: '010 1234 5678',
      email: 'mariam@example.com',
      nationalId: '29901011234567',
      note: null,
      answers: [
        { questionId: Q_SHORT.id, value: '5' },
        { questionId: Q_YES.id, value: false },
      ],
      consent: true,
      privacyNoticeVersion: 3,
      language: 'ar',
    });
    expect(applicationSubmitSchema.safeParse(json).success).toBe(true);
  });
});

describe('fieldsFromServer (a 400’s params.fields, F2: shown under each field)', () => {
  it('the details by name, a required answer by its question, a sent answer by its index, the consent and the CV', () => {
    const sent = [{ questionId: Q_SHORT.id }, { questionId: Q_YES.id }];
    expect(fieldsFromServer(['phone', 'email', `answers.${Q_LONG.id}`, 'answers.1.value', 'consent', 'cv', 'privacyNoticeVersion', 'application'], sent)).toEqual({
      phone: 'invalid',
      email: 'invalid',
      [`answer:${Q_LONG.id}`]: 'required',
      [`answer:${Q_YES.id}`]: 'invalid',
      consent: 'required',
      cv: 'cvType',
    });
    expect(fieldsFromServer(['answers.9.value'], sent)).toEqual({});
  });
});

describe('the submit', () => {
  it('holds a submission until 3 s after its token arrived (the time check), never negative', () => {
    expect(holdBeforeSending(1_000, 1_500, 3_250)).toBe(2_750);
    expect(holdBeforeSending(1_000, 9_000, 3_250)).toBe(0);
  });

  it('G-26: a v4 UUID per submit, from randomUUID or else from getRandomValues', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    expect(newSubmissionId({ randomUUID: () => 'from-random-uuid', getRandomValues })).toBe('from-random-uuid');
    const fallback = newSubmissionId({ getRandomValues });
    expect(fallback).toMatch(uuid);
    expect(newSubmissionId(crypto)).toMatch(uuid);
  });

  it('G-26: an edit while a send is in flight is refused and the id kept; after it, a change makes a new id', () => {
    let n = 0;
    const make = () => `id-${++n}`;
    const s = new SubmissionSession();
    expect(s.begin(make)).toBe('id-1');
    expect(s.sending).toBe(true);
    // Mid-send: the edit is blocked and a second submit is refused; the id stays the one on its way.
    expect(s.edit()).toBe(false);
    expect(s.begin(make)).toBeNull();
    s.end();
    // The same answers again (an unavailable ERP, an expired form): the same id.
    expect(s.begin(make)).toBe('id-1');
    s.end();
    // Something changed: a new submit, a new id.
    expect(s.edit()).toBe(true);
    expect(s.begin(make)).toBe('id-2');
  });

  it('a file’s size for people', () => {
    expect(fileSize(5_242_881, 'en')).toBe('5 MB');
    expect(fileSize(6_500_000, 'en')).toBe('6.2 MB');
    expect(fileSize(340 * 1024, 'ar')).toBe('340 KB');
  });
});
