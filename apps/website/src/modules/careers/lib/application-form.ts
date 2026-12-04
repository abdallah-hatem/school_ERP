import type { WebsiteJobQuestion } from '@school-erp/shared';
import type { Locale } from '@/shared/i18n/config';

/*
 * The application form's rules in the browser (plan T18; spec → Entities → Application, F2), pure so
 * they are tested alone (`application-form.test.ts`). They only spare the applicant a round trip:
 * the website's route checks the JSON with the shared schema and the ERP checks everything again.
 * Browser code, so no `@school-erp/shared` values here (its zod would reach the bundle): the limits
 * come in as `FormRules`, from the server page.
 */

/** The limits the form checks (the server page fills them from the shared `RECRUITMENT_LIMITS` / `CV_UPLOAD`). */
export interface FormRules {
  fullNameMin: number;
  fullNameMax: number;
  emailMax: number;
  phoneMax: number;
  noteMax: number;
  shortAnswerMax: number;
  longAnswerMax: number;
  cvMaxBytes: number;
}

export type AnswerValue = string | boolean | undefined;

export interface FormValues {
  fullName: string;
  phone: string;
  email: string;
  nationalId: string;
  note: string;
  answers: Record<string, AnswerValue>;
  consent: boolean;
}

export const EMPTY_VALUES: FormValues = { fullName: '', phone: '', email: '', nationalId: '', note: '', answers: {}, consent: false };

/** What is wrong with a field; the form words it per field. */
export type FieldProblem = 'required' | 'tooShort' | 'tooLong' | 'invalid' | 'cvType' | 'cvSize';

/** A field's key: the applicant's details, `cv`, `consent`, or `answer:<questionId>`. */
export type FieldKey = 'fullName' | 'phone' | 'email' | 'nationalId' | 'note' | 'consent' | 'cv' | `answer:${string}`;

export type FieldErrors = Partial<Record<FieldKey, FieldProblem>>;

/** The order the fields appear in, for focusing the first problem. */
export function fieldOrder(questions: readonly Pick<WebsiteJobQuestion, 'id'>[]): FieldKey[] {
  return ['fullName', 'phone', 'email', 'nationalId', 'cv', ...questions.map((q) => `answer:${q.id}` as const), 'note', 'consent'];
}

/** Arabic-Indic (٠–٩) and Eastern Arabic-Indic (۰–۹) digits read as 0–9. */
export function asciiDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const PHONE_CHARS = /^\+?[\d\s\-().]+$/;

/** A phone the ERP might take: its characters and 7–15 digits (the ERP's own rule decides). */
function phoneLooksRight(phone: string): boolean {
  const ascii = asciiDigits(phone).replace(/[​-‏‪-‮⁦-⁩]/g, '');
  const digits = ascii.replace(/\D/g, '').length;
  return PHONE_CHARS.test(ascii) && digits >= 7 && digits <= 15;
}

/** The CV a visitor picked, as the browser describes it. */
export interface CvMeta {
  name: string;
  size: number;
}

/**
 * The CV picker's check (F2: "the browser refuses other types and > 5 MB at once, with the
 * reason"): a `.pdf` or `.docx` name, not empty, at most `cvMaxBytes` (exactly that is fine) — and,
 * when its first bytes are known, a PDF (`%PDF-`) or a ZIP (`PK\3\4`, every .docx is one).
 */
export function cvProblem(cv: CvMeta, head: Uint8Array | null, rules: Pick<FormRules, 'cvMaxBytes'>): 'cvType' | 'cvSize' | null {
  if (!/\.(pdf|docx)$/i.test(cv.name.trim())) return 'cvType';
  if (cv.size > rules.cvMaxBytes) return 'cvSize';
  if (cv.size === 0) return 'cvType';
  if (head) {
    const pdf = [0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => head[i] === b);
    const zip = [0x50, 0x4b, 0x03, 0x04].every((b, i) => head[i] === b);
    if (!pdf && !zip) return 'cvType';
  }
  return null;
}

/** Every problem in the form, before sending. */
export function checkForm(
  values: FormValues,
  questions: readonly WebsiteJobQuestion[],
  cv: { meta: CvMeta; problem: 'cvType' | 'cvSize' | null } | null,
  rules: FormRules,
): FieldErrors {
  const errors: FieldErrors = {};
  const name = values.fullName.trim();
  if (!name) errors.fullName = 'required';
  else if (name.length < rules.fullNameMin) errors.fullName = 'tooShort';
  else if (name.length > rules.fullNameMax) errors.fullName = 'tooLong';

  const phone = values.phone.trim();
  if (!phone) errors.phone = 'required';
  else if (phone.length > rules.phoneMax || !phoneLooksRight(phone)) errors.phone = 'invalid';

  const email = values.email.trim();
  if (!email) errors.email = 'required';
  else if (email.length > rules.emailMax || !EMAIL.test(email)) errors.email = 'invalid';

  const nationalId = asciiDigits(values.nationalId.trim());
  if (nationalId && !/^\d{14}$/.test(nationalId)) errors.nationalId = 'invalid';

  if (!cv) errors.cv = 'required';
  else if (cv.problem) errors.cv = cv.problem;

  for (const q of questions) {
    const value = values.answers[q.id];
    const key = `answer:${q.id}` as const;
    if (q.type === 'YES_NO') {
      if (q.required && typeof value !== 'boolean') errors[key] = 'required';
      continue;
    }
    const text = typeof value === 'string' ? value.trim() : '';
    const max = q.type === 'SHORT_TEXT' ? rules.shortAnswerMax : rules.longAnswerMax;
    if (q.required && !text) errors[key] = 'required';
    else if (text.length > max) errors[key] = 'tooLong';
  }

  if (values.note.trim().length > rules.noteMax) errors.note = 'tooLong';
  if (!values.consent) errors.consent = 'required';
  return errors;
}

/** The application's JSON part (the ERP's `ApplicationSubmit`): trimmed, empty optional fields as null. */
export function applicationJson(values: FormValues, questions: readonly WebsiteJobQuestion[], noticeVersion: number, language: Locale) {
  const answers = questions.flatMap((q): { questionId: string; value: string | boolean }[] => {
    const value = values.answers[q.id];
    if (typeof value === 'boolean') return [{ questionId: q.id, value }];
    const text = typeof value === 'string' ? value.trim() : '';
    return text ? [{ questionId: q.id, value: text }] : [];
  });
  const nationalId = asciiDigits(values.nationalId.trim());
  const note = values.note.trim();
  return {
    fullName: values.fullName.trim(),
    phone: values.phone.trim(),
    email: values.email.trim(),
    nationalId: nationalId || null,
    note: note || null,
    answers,
    consent: true as const,
    privacyNoticeVersion: noticeVersion,
    language,
  };
}

/**
 * The fields the server named (`params.fields` of a 400: `fullName`, `answers.<questionId>` for a
 * required answer missing, `answers.<index>.value` for one of the answers sent) as the form's keys.
 * `sent` is the `answers` array that was sent, to find the question an index means. A name the
 * form has no field for is dropped (the summary still says to check the form).
 */
export function fieldsFromServer(fields: readonly string[], sent: readonly { questionId: string }[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of fields) {
    const [head, second] = field.split('.');
    if (head === 'answers' && second !== undefined) {
      const byIndex = /^\d+$/.test(second) ? sent[Number(second)]?.questionId : second;
      if (byIndex) errors[`answer:${byIndex}`] = /^\d+$/.test(second) ? 'invalid' : 'required';
      continue;
    }
    if (head === 'consent') errors.consent = 'required';
    else if (head === 'cv') errors.cv = 'cvType';
    else if (head === 'fullName' || head === 'phone' || head === 'email' || head === 'nationalId' || head === 'note') errors[head] = 'invalid';
  }
  return errors;
}

/** How long to hold a submission so it leaves at least `minAgeMs` after its token arrived (the time check). */
export function holdBeforeSending(tokenReceivedAt: number, now: number, minAgeMs: number): number {
  return Math.max(0, tokenReceivedAt + minAgeMs - now);
}

/**
 * A submission id (G-26): a version 4 UUID, made once per form submit and kept for its retries.
 * `crypto.randomUUID` where the page is a secure context; otherwise from `getRandomValues`.
 */
export function newSubmissionId(c: Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string }): string {
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * One submit's id and whether its request is on its way (G-26). While a send is in flight the
 * answers can't change (the form's inputs are locked too) and the id is never reset, so every
 * retry of that request carries the id it went with; after it, a change to any answer makes the next
 * submit a new one, and the same answers sent again keep the id.
 */
export class SubmissionSession {
  private id: string | null = null;
  private inFlight = false;

  /** Whether a send is in flight. */
  get sending(): boolean {
    return this.inFlight;
  }

  /** An answer is about to change: refused (false) while a send is in flight; else the id is dropped. */
  edit(): boolean {
    if (this.inFlight) return false;
    this.id = null;
    return true;
  }

  /** A send starts: the id it carries (the last one, or `make()` after a change); null if one is in flight. */
  begin(make: () => string): string | null {
    if (this.inFlight) return null;
    this.inFlight = true;
    this.id ??= make();
    return this.id;
  }

  /** The send is over (answered, or given up). */
  end(): void {
    this.inFlight = false;
  }
}

/** A file's size for people: `1.2 MB`, `340 KB`. */
export function fileSize(bytes: number, locale: Locale): string {
  const fmt = (n: number, digits: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { maximumFractionDigits: digits }).format(n);
  if (bytes >= 1024 * 1024) return `${fmt(bytes / (1024 * 1024), 1)} MB`;
  return `${fmt(Math.max(1, Math.round(bytes / 1024)), 0)} KB`;
}
