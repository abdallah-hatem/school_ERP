'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type ReactNode } from 'react';
import type { WebsiteJobQuestion } from '@school-erp/shared';
import { APPLY_PARTS } from '../apply/apply-contract';
import { fetchFormToken, postApplication } from '../apply/application-client';
import { PRIMARY_BUTTON } from '@/shared/components/status-page';
import { Checkbox, ChoicePill, HiddenFileInput } from '@/shared/components/ui/controls';
import { dirFor, type Locale } from '@/shared/i18n/config';
import { careersTranslator } from '../i18n';
import {
  applicationJson,
  checkForm,
  cvProblem,
  EMPTY_VALUES,
  fieldsFromServer,
  fileSize,
  holdBeforeSending,
  newSubmissionId,
  SubmissionSession,
  type AnswerValue,
  type CvMeta,
  type FieldErrors,
  type FieldKey,
  type FieldProblem,
  type FormRules,
  type FormValues,
} from '../lib/application-form';
import { AlertIcon, FileIcon, UploadIcon } from './icons';

/**
 * The application form (design A1 "Apply"; spec → F2; plan T18): four numbered parts — your
 * details, your CV, the job's questions (when it has any), anything else with the consent — and
 * **Send application**. Everything the applicant typed stays in the page whatever goes wrong; only
 * a reload loses the chosen file.
 *
 * - The form token is fetched when the form opens (`GET /careers/api/form-token`) and sent back; a
 *   submission leaves no sooner than 3 s after the token arrived, so a quick person is never taken
 *   for a bot (the server's time check).
 * - One submission id per submit (G-26), kept for retries of the same answers (an unavailable ERP,
 *   an expired form) and made afresh once anything is changed. While a send is on its way every
 *   input is locked and the id can't change (`SubmissionSession`).
 * - The job closed → Send stays disabled: there is nothing left to send to.
 * - The CV picker refuses another type or more than 5 MB at once, with the reason (by the file's
 *   name, size and first bytes).
 * - Failures (F2): field problems under each field; the job closed → "stopped accepting" with a link
 *   to the open jobs; the notice changed → the new notice shown, consent unticked; too many attempts
 *   → the minutes to wait; expired → a fresh token, "press Send application again"; anything else →
 *   "We couldn't send your application right now".
 */

type Banner =
  | { kind: 'check' }
  | { kind: 'expired' }
  | { kind: 'tooMany'; minutes: number }
  | { kind: 'closed' }
  | { kind: 'unavailable' }
  | { kind: 'noticeChanged' };

interface PickedCv {
  file: File;
  meta: CvMeta;
  problem: 'cvType' | 'cvSize' | null;
}

/** A little over the server's 3,000 ms, for the clocks' and the network's sake. */
const TOKEN_MIN_AGE_MS = 3_250;
const PHONE_EXAMPLE = '010 1234 5678';
const EMAIL_EXAMPLE = 'name@example.com';
const CV_ACCEPT = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A message holding the phone or email example: the example isolated left to right (in Arabic it would otherwise reorder). */
function withLtrExample(text: string): ReactNode {
  for (const example of [PHONE_EXAMPLE, EMAIL_EXAMPLE]) {
    const at = text.indexOf(example);
    if (at >= 0) {
      return (
        <>
          {text.slice(0, at)}
          <bdi dir="ltr">{example}</bdi>
          {text.slice(at + example.length)}
        </>
      );
    }
  }
  return text;
}

export interface ApplicationFormProps {
  locale: Locale;
  publicId: string;
  schoolName: string;
  questions: WebsiteJobQuestion[];
  noticeVersion: number;
  rules: FormRules;
  privacyHref: string;
  thanksHref: string;
  listHref: string;
}

const INPUT =
  'border-input-border bg-card focus:border-primary focus:outline-primary-soft block h-[50px] w-full rounded-sm border px-3.5 text-base text-foreground focus:outline-[3px] focus:outline-offset-0';
const INPUT_ERROR =
  'aria-invalid:border-danger aria-invalid:bg-danger-soft/40 aria-invalid:shadow-[inset_3px_0_0_var(--danger)] rtl:aria-invalid:shadow-[inset_-3px_0_0_var(--danger)]';

export function ApplicationForm(props: ApplicationFormProps) {
  const { locale, publicId, schoolName, questions, rules } = props;
  const t = careersTranslator(locale);
  const router = useRouter();
  const ids = useId();
  const domId = (name: string) => `${ids}-${name}`;

  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [cv, setCv] = useState<PickedCv | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [sending, setSending] = useState(false);
  const [closed, setClosed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<{ version: number; text: string | null }>({ version: props.noticeVersion, text: null });
  const token = useRef<{ value: string; receivedAt: number } | null>(null);
  const session = useRef(new SubmissionSession());
  const bannerRef = useRef<HTMLDivElement>(null);

  // The form token, as soon as the form is on screen.
  useEffect(() => {
    let live = true;
    void fetchFormToken(publicId).then((answer) => {
      if (live && 'token' in answer) token.current = { value: answer.token, receivedAt: Date.now() };
    });
    return () => {
      live = false;
    };
  }, [publicId]);

  useEffect(() => {
    if (banner) bannerRef.current?.focus();
  }, [banner]);

  /**
   * Any change to the answers: a later submit is a new one (G-26), and that field's problem goes.
   * False — and nothing may change — while a send is in flight.
   */
  const changed = (key: FieldKey): boolean => {
    if (!session.current.edit()) return false;
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
    return true;
  };

  const set = (key: 'fullName' | 'phone' | 'email' | 'nationalId' | 'note') => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    if (!changed(key)) return;
    setValues((v) => ({ ...v, [key]: value }));
  };

  const setAnswer = (questionId: string, value: AnswerValue) => {
    if (!changed(`answer:${questionId}`)) return;
    setValues((v) => ({ ...v, answers: { ...v.answers, [questionId]: value } }));
  };

  const pickCv = async (file: File | null | undefined) => {
    if (!changed('cv')) return;
    if (!file) {
      setCv(null);
      return;
    }
    const meta = { name: file.name, size: file.size };
    let head: Uint8Array | null = null;
    try {
      head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    } catch {
      head = null;
    }
    const problem = cvProblem(meta, head, rules);
    setCv({ file, meta, problem });
    if (problem) setErrors((e) => ({ ...e, cv: problem }));
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    if (session.current.sending) return;
    void pickCv(e.dataTransfer.files[0]);
  };

  const ensureToken = async (): Promise<boolean> => {
    if (token.current) return true;
    const answer = await fetchFormToken(publicId);
    if ('token' in answer) {
      token.current = { value: answer.token, receivedAt: Date.now() };
      return true;
    }
    setBanner(answer.result === 'too-many' ? { kind: 'tooMany', minutes: answer.minutes } : { kind: 'unavailable' });
    return false;
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending || closed) return;
    const honeypot = (new FormData(e.currentTarget).get(APPLY_PARTS.honeypot) as string | null) ?? '';
    const problems = checkForm(values, questions, cv ? { meta: cv.meta, problem: cv.problem } : null, rules);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      setBanner({ kind: 'check' });
      return;
    }
    // From here until the answer the inputs are locked and the id fixed (G-26).
    const submissionId = session.current.begin(() => newSubmissionId(crypto));
    if (submissionId === null) return;
    setSending(true);
    setBanner(null);
    let done = false;
    try {
      if (!(await ensureToken())) return;
      const hold = holdBeforeSending(token.current!.receivedAt, Date.now(), TOKEN_MIN_AGE_MS);
      if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));

      const application = applicationJson(values, questions, notice.version, locale);
      const body = new FormData();
      body.append(APPLY_PARTS.application, JSON.stringify(application));
      body.append(APPLY_PARTS.cv, cv!.file, cv!.file.name);
      body.append(APPLY_PARTS.formToken, token.current!.value);
      body.append(APPLY_PARTS.submissionId, submissionId);
      body.append(APPLY_PARTS.honeypot, honeypot);

      const answer = await postApplication(publicId, body);
      session.current.end();
      switch (answer.result) {
        case 'received':
          // Stays "Sending…" until the confirmation is on screen.
          done = true;
          router.push(props.thanksHref);
          return;
        case 'form-expired':
          token.current = answer.token ? { value: answer.token, receivedAt: Date.now() } : null;
          setBanner({ kind: 'expired' });
          break;
        case 'fields':
          setErrors(fieldsFromServer(answer.fields, application.answers));
          setBanner({ kind: 'check' });
          break;
        case 'cv':
          setErrors({ cv: answer.problem === 'size' ? 'cvSize' : 'cvType' });
          setBanner({ kind: 'check' });
          break;
        case 'notice-changed':
          // The consent is unticked: whatever is sent next is a new submit.
          session.current.edit();
          setNotice({ version: answer.notice.version, text: answer.notice[locale] });
          setValues((v) => ({ ...v, consent: false }));
          setBanner({ kind: 'noticeChanged' });
          break;
        case 'closed':
          setClosed(true);
          setBanner({ kind: 'closed' });
          break;
        case 'too-many':
          setBanner({ kind: 'tooMany', minutes: answer.minutes });
          break;
        default:
          setBanner({ kind: 'unavailable' });
      }
    } finally {
      if (!done) {
        session.current.end();
        setSending(false);
      }
    }
  };

  const message = (key: FieldKey, problem: FieldProblem): string => {
    if (key === 'cv') {
      if (problem === 'required') return t('careers.apply.errors.cvRequired');
      if (problem === 'cvSize') {
        return cv ? t('careers.apply.errors.cvSize', { size: fileSize(cv.meta.size, locale) }) : t('careers.apply.errors.cvSizeServer');
      }
      return t('careers.apply.errors.cvType');
    }
    if (key === 'consent') return t('careers.apply.errors.consentRequired');
    if (key.startsWith('answer:')) {
      const q = questions.find((x) => `answer:${x.id}` === key);
      if (problem === 'tooLong') return t('careers.apply.errors.tooLong', { max: q?.type === 'SHORT_TEXT' ? rules.shortAnswerMax : rules.longAnswerMax });
      return problem === 'required' ? t('careers.apply.errors.answerRequired') : t('careers.apply.errors.answerInvalid');
    }
    switch (key) {
      case 'fullName':
        if (problem === 'required') return t('careers.apply.errors.nameRequired');
        if (problem === 'tooShort') return t('careers.apply.errors.nameShort', { min: rules.fullNameMin });
        return problem === 'tooLong' ? t('careers.apply.errors.tooLong', { max: rules.fullNameMax }) : t('careers.apply.errors.nameRequired');
      case 'phone':
        return problem === 'required' ? t('careers.apply.errors.phoneRequired') : t('careers.apply.errors.phoneInvalid', { example: PHONE_EXAMPLE });
      case 'email':
        return problem === 'required' ? t('careers.apply.errors.emailRequired') : t('careers.apply.errors.emailInvalid', { example: EMAIL_EXAMPLE });
      case 'nationalId':
        return t('careers.apply.errors.nationalIdInvalid');
      default:
        return t('careers.apply.errors.tooLong', { max: rules.noteMax });
    }
  };

  /** A field's error line (`aria-describedby` points here), or nothing. */
  const errorLine = (key: FieldKey) => {
    const problem = errors[key];
    if (!problem) return null;
    return (
      <p id={domId(`${key}-error`)} data-testid={`error-${key.replace(':', '-')}`} className="text-danger m-0 mt-[7px] flex items-start gap-1.5 text-[13.5px] font-semibold">
        <AlertIcon className="mt-0.5" />
        <span>{withLtrExample(message(key, problem))}</span>
      </p>
    );
  };

  const described = (key: FieldKey, hint?: string) => [errors[key] ? domId(`${key}-error`) : null, hint ?? null].filter(Boolean).join(' ') || undefined;

  const fieldLabel = (htmlFor: string, text: string, optional = false, invalid = false) => (
    <label htmlFor={htmlFor} className={`mb-1.5 flex items-baseline gap-2 text-[14.5px] font-semibold ${invalid ? 'text-danger' : ''}`}>
      {text}
      {optional ? <span className="text-muted-foreground text-[13px] font-medium">{t('careers.apply.optional')}</span> : null}
    </label>
  );

  const textField = (key: 'fullName' | 'phone' | 'email' | 'nationalId', label: string, extra: { hint?: string; optional?: boolean; input: Record<string, unknown> }) => (
    <div className="mb-[18px]">
      {fieldLabel(domId(key), label, extra.optional, !!errors[key])}
      <input
        id={domId(key)}
        name={key}
        value={values[key]}
        onChange={set(key)}
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={described(key, extra.hint ? domId(`${key}-hint`) : undefined)}
        className={`${INPUT} ${INPUT_ERROR}`}
        data-testid={`field-${key}`}
        {...extra.input}
      />
      {extra.hint ? (
        <p id={domId(`${key}-hint`)} className="text-muted-foreground m-0 mt-1.5 text-[13px]">
          {extra.hint}
        </p>
      ) : null}
      {errorLine(key)}
    </div>
  );

  let step = 0;
  const legend = (text: string) => {
    step += 1;
    return (
      <legend className="font-display float-start mb-[18px] flex w-full items-center gap-3 p-0 text-[22px] font-semibold rtl:font-bold">
        <i
          aria-hidden="true"
          className="border-gold text-primary grid size-[30px] shrink-0 place-items-center border font-display text-base not-italic"
        >
          {step}
        </i>
        {text}
      </legend>
    );
  };

  // `disabled` locks every input inside while a send is on its way (G-26).
  const fieldset = (children: ReactNode, testId: string) => (
    <fieldset disabled={sending} data-testid={testId} className="border-line m-0 border-0 border-b px-0 pt-7 pb-1 last-of-type:border-b-0 [&>legend+*]:clear-both">
      {children}
    </fieldset>
  );

  const bannerText = (b: Banner): string => {
    switch (b.kind) {
      case 'check':
        return t('careers.apply.errors.check');
      case 'expired':
        return t('careers.apply.errors.expired');
      case 'tooMany':
        return t('careers.apply.errors.tooMany', { count: b.minutes });
      case 'closed':
        return t('careers.apply.errors.closed');
      case 'noticeChanged':
        return t('careers.apply.errors.noticeChanged');
      default:
        return t('careers.apply.errors.unavailable');
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => void onSubmit(e)}
      data-testid="apply-form"
      aria-busy={sending || undefined}
      className="bg-card shadow-card relative mx-auto -mt-6 max-w-[760px] rounded-md px-9 pt-2 pb-8 max-md:px-[18px] max-md:pt-1 max-md:pb-6"
    >
      {banner ? (
        <div
          ref={bannerRef}
          tabIndex={-1}
          role="alert"
          data-testid="apply-banner"
          data-kind={banner.kind}
          className="border-danger bg-danger-soft text-danger mt-6 flex items-start gap-2.5 rounded-sm border-s-[3px] px-3.5 py-3 text-[14.5px] font-semibold outline-none"
        >
          <AlertIcon className="mt-0.5" />
          <div>
            <span>{bannerText(banner)}</span>
            {banner.kind === 'closed' ? (
              <Link href={props.listHref} data-testid="apply-closed-link" className="text-accent ms-1.5 underline underline-offset-2">
                {t('careers.apply.errors.closedAction')}
              </Link>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground m-0 mt-6 text-[14.5px]">{t('careers.apply.intro')}</p>
      )}

      {fieldset(
        <>
          {legend(t('careers.apply.steps.details'))}
          {textField('fullName', t('careers.apply.fullName'), { input: { autoComplete: 'name', maxLength: rules.fullNameMax + 20 } })}
          <div className="grid grid-cols-2 gap-x-4 max-md:grid-cols-1">
            {textField('phone', t('careers.apply.phone'), {
              hint: t('careers.apply.phoneHint'),
              input: { type: 'tel', inputMode: 'tel', autoComplete: 'tel', dir: 'ltr', placeholder: PHONE_EXAMPLE, maxLength: rules.phoneMax, className: `${INPUT} ${INPUT_ERROR} text-start` },
            })}
            {textField('email', t('careers.apply.email'), {
              input: { type: 'email', inputMode: 'email', autoComplete: 'email', dir: 'ltr', maxLength: rules.emailMax, className: `${INPUT} ${INPUT_ERROR} text-start` },
            })}
          </div>
          {textField('nationalId', t('careers.apply.nationalId'), {
            optional: true,
            hint: t('careers.apply.nationalIdHint'),
            input: { inputMode: 'numeric', autoComplete: 'off', dir: 'ltr', maxLength: 14, className: `${INPUT} ${INPUT_ERROR} text-start` },
          })}
        </>,
        'apply-details',
      )}

      {fieldset(
        <>
          {legend(t('careers.apply.steps.cv'))}
          <div className="mb-[18px]">
            <label
              htmlFor={domId('cv')}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              data-testid="cv-drop"
              className={`bg-surface-2 peer-focus-visible:outline-accent relative flex cursor-pointer has-disabled:cursor-progress items-center gap-4 rounded-md border-[1.5px] border-dashed px-5 py-[26px] max-md:flex-col max-md:px-4 max-md:py-[22px] max-md:text-center ${
                errors.cv ? 'border-danger' : dragging ? 'border-primary' : 'border-input-border'
              } has-focus-visible:outline-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2`}
            >
              <HiddenFileInput
                id={domId('cv')}
                name={APPLY_PARTS.cv}
                accept={CV_ACCEPT}
                data-testid="field-cv"
                aria-invalid={errors.cv ? true : undefined}
                aria-describedby={described('cv', domId('cv-rules'))}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void pickCv(file);
                }}
              />
              <span className="border-gold text-primary grid size-[52px] shrink-0 place-items-center rounded-full border">
                {cv ? <FileIcon /> : <UploadIcon />}
              </span>
              <span className="min-w-0">
                {cv ? (
                  <>
                    <b data-testid="cv-name" dir="auto" className="block text-base [overflow-wrap:anywhere]">
                      {cv.meta.name}
                    </b>
                    <span className="text-muted-foreground text-sm">
                      <bdi dir="ltr">{fileSize(cv.meta.size, locale)}</bdi> · <u className="text-accent font-bold decoration-2 underline-offset-[3px]">{t('careers.apply.cvChange')}</u>
                    </span>
                  </>
                ) : (
                  <>
                    <b className="block text-base">{t('careers.apply.cvDrop')}</b>
                    <span className="text-muted-foreground text-sm">
                      {t('careers.apply.cvOr')} <u className="text-accent font-bold decoration-2 underline-offset-[3px]">{t('careers.apply.cvBrowse')}</u>
                    </span>
                  </>
                )}
                <span id={domId('cv-rules')} className="text-muted-foreground mt-0.5 block text-[13px]">
                  {t('careers.apply.cvRules')}
                </span>
              </span>
            </label>
            {cv ? (
              <button
                type="button"
                onClick={() => void pickCv(null)}
                className="text-muted-foreground mt-2 inline-flex min-h-10 items-center text-sm font-semibold underline underline-offset-2"
              >
                {t('careers.apply.cvRemove')}
              </button>
            ) : null}
            {errorLine('cv')}
          </div>
        </>,
        'apply-cv',
      )}

      {questions.length > 0
        ? fieldset(
            <>
              {legend(t('careers.apply.steps.questions'))}
              {questions.map((q) => {
                const key = `answer:${q.id}` as const;
                const label = q.label[locale];
                const value = values.answers[q.id];
                if (q.type === 'YES_NO') {
                  return (
                    <div key={q.id} className="mb-[18px]" role="radiogroup" aria-labelledby={domId(`${q.id}-label`)} aria-describedby={described(key)} data-testid="question">
                      <span id={domId(`${q.id}-label`)} className={`mb-1.5 flex items-baseline gap-2 text-[14.5px] font-semibold ${errors[key] ? 'text-danger' : ''}`}>
                        {label}
                        {q.required ? null : <span className="text-muted-foreground text-[13px] font-medium">{t('careers.apply.optional')}</span>}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <ChoicePill name={domId(q.id)} checked={value === true} onChange={() => setAnswer(q.id, true)}>
                          {t('careers.apply.yes')}
                        </ChoicePill>
                        <ChoicePill name={domId(q.id)} checked={value === false} onChange={() => setAnswer(q.id, false)}>
                          {t('careers.apply.no')}
                        </ChoicePill>
                      </div>
                      {errorLine(key)}
                    </div>
                  );
                }
                const common = {
                  id: domId(q.id),
                  value: typeof value === 'string' ? value : '',
                  onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setAnswer(q.id, e.target.value),
                  'aria-invalid': errors[key] ? true : undefined,
                  'aria-describedby': described(key),
                  'data-testid': 'question-input',
                };
                return (
                  <div key={q.id} className="mb-[18px]" data-testid="question">
                    {fieldLabel(domId(q.id), label, !q.required, !!errors[key])}
                    {q.type === 'LONG_TEXT' ? (
                      <textarea {...common} maxLength={rules.longAnswerMax} className={`${INPUT} ${INPUT_ERROR} h-[110px] resize-y py-3`} />
                    ) : (
                      <input {...common} maxLength={rules.shortAnswerMax} className={`${INPUT} ${INPUT_ERROR}`} />
                    )}
                    {errorLine(key)}
                  </div>
                );
              })}
            </>,
            'apply-questions',
          )
        : null}

      {fieldset(
        <>
          {legend(t('careers.apply.steps.more'))}
          <div className="mb-[18px]">
            {fieldLabel(domId('note'), t('careers.apply.note'), true, !!errors.note)}
            <textarea
              id={domId('note')}
              name="note"
              value={values.note}
              onChange={set('note')}
              maxLength={rules.noteMax}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby={described('note', domId('note-hint'))}
              data-testid="field-note"
              className={`${INPUT} ${INPUT_ERROR} h-[110px] resize-y py-3`}
            />
            <p id={domId('note-hint')} className="text-muted-foreground m-0 mt-1.5 text-[13px]">
              {t('careers.apply.noteHint', { max: locale === 'en' ? rules.noteMax.toLocaleString('en-GB') : rules.noteMax })}
            </p>
            {errorLine('note')}
          </div>

          {notice.text ? (
            <section
              data-testid="apply-notice"
              aria-labelledby={domId('notice-title')}
              className="scrollbar-clean border-line bg-surface-2 mb-3 max-h-72 overflow-y-auto rounded-sm border p-4 text-[14.5px]"
            >
              <h3 id={domId('notice-title')} className="m-0 mb-2 text-base font-semibold">
                {t('careers.apply.noticeTitle')}
              </h3>
              <p className="m-0 whitespace-pre-line" dir={dirFor(locale)}>
                {notice.text}
              </p>
            </section>
          ) : null}

          <div className="mt-2 mb-[22px]">
            <label
              data-testid="consent"
              className={`bg-surface-2 flex items-start gap-3 rounded-sm p-3.5 text-[14.5px] ${errors.consent ? 'ring-danger ring-1' : ''}`}
            >
              <Checkbox
                name="consent"
                checked={values.consent}
                onChange={(e) => {
                  const checked = e.target.checked;
                  if (!changed('consent')) return;
                  setValues((v) => ({ ...v, consent: checked }));
                }}
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={described('consent')}
                data-testid="field-consent"
              />
              <span>
                {t('careers.apply.consentBefore', { school: schoolName })}
                <Link href={props.privacyHref} target="_blank" prefetch={false} data-testid="consent-notice-link" className="text-accent font-bold">
                  {t('careers.apply.consentLink')}
                </Link>
                {t('careers.apply.consentAfter')}
              </span>
            </label>
            {errorLine('consent')}
          </div>

          {/* The honeypot (spec → Abuse): off-screen, hidden from assistive tech and the keyboard. */}
          <div aria-hidden="true" className="absolute -start-[10000px] top-auto size-px overflow-hidden">
            <label htmlFor={domId('hp')}>{t('careers.apply.honeypot')}</label>
            <input id={domId('hp')} name={APPLY_PARTS.honeypot} tabIndex={-1} autoComplete="off" defaultValue="" />
          </div>

          <button
            type="submit"
            disabled={sending || closed}
            data-testid="apply-submit"
            className={`${PRIMARY_BUTTON} w-full disabled:opacity-80 ${closed ? 'disabled:cursor-not-allowed' : 'disabled:cursor-progress'}`}
          >
            {sending ? t('careers.apply.sending') : t('careers.apply.submit')}
          </button>
        </>,
        'apply-more',
      )}
    </form>
  );
}
