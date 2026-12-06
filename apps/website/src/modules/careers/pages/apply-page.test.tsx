import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PLACEHOLDER_SCHOOL_PROFILE } from '@/lib/erp/school-profile';
import { aJob } from '../lib/fixtures.test-util';
import { ApplyPage } from './apply-page';
import { ThanksPage } from './thanks-page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

/*
 * The apply page and the confirmation (plan T18): the form's parts, the job's questions in the
 * page's language, the consent's notice link, the hidden honeypot; a closed job without a form;
 * the confirmation with and without the job's title, and no reference number (spec).
 */

const QUESTIONS = [
  { id: '11111111-1111-4111-8111-111111111111', label: { en: 'Years teaching?', ar: 'سنوات التدريس؟' }, type: 'SHORT_TEXT' as const, required: true },
  { id: '22222222-2222-4222-8222-222222222222', label: { en: 'Start in February?', ar: 'البدء في فبراير؟' }, type: 'YES_NO' as const, required: false },
];

const render = (job = aJob(), locale: 'en' | 'ar' = 'en') =>
  renderToStaticMarkup(<ApplyPage job={job} locale={locale} school={PLACEHOLDER_SCHOOL_PROFILE} />);

describe('ApplyPage', () => {
  it('open, no questions: details, CV and anything else (3 parts), the consent linking the notice, Send application', () => {
    const html = render();
    expect(html).toContain('Applying for Maths teacher');
    expect(html).toContain('href="/en/careers/ab12cd34-maths-teacher"');
    for (const part of ['apply-details', 'apply-cv', 'apply-more']) expect(html).toContain(`data-testid="${part}"`);
    expect(html).not.toContain('data-testid="apply-questions"');
    expect(html).toContain('href="/en/privacy"');
    expect(html).toContain('I agree that School name may use my details and CV');
    expect(html).toContain('Send application');
    expect(html).toContain('accept=".pdf,.docx,');
    // The honeypot is off-screen and hidden from assistive tech and the keyboard.
    const honeypot = /<div aria-hidden="true"[^>]*><label[^>]*>Leave this empty<\/label>(<input[^>]*>)/.exec(html)?.[1] ?? '';
    expect(honeypot).toContain('name="hp_url"');
    expect(honeypot).toMatch(/tabindex="-1"/i);
    expect(honeypot).toMatch(/autocomplete="off"/i);
  });

  it('with questions: a fourth part with each label in the page’s language; an optional one says so', () => {
    const html = render(aJob({ questions: QUESTIONS }), 'ar');
    expect(html).toContain('data-testid="apply-questions"');
    expect(html).toContain('سنوات التدريس؟');
    expect(html).toContain('البدء في فبراير؟');
    expect(html).toContain('type="radio"');
    expect(html).toContain('href="/ar/privacy"');
    expect(html).toContain('التقديم على معلم رياضيات');
  });

  it('closed (E59 on arrival): when it stopped accepting and the open jobs, no form', () => {
    const html = render(aJob({ status: 'CLOSED', closedAt: '2026-12-03T14:07:00.000Z' }));
    expect(html).toContain('data-testid="apply-closed"');
    expect(html).toContain('It stopped accepting applications on 3 Dec 2026, 4:07\u00a0PM.');
    expect(html).toContain('href="/en/careers"');
    expect(html).not.toContain('data-testid="apply-form"');
  });
});

describe('ThanksPage', () => {
  it('the job’s title, what happens next, the open jobs; no reference number', () => {
    const html = renderToStaticMarkup(<ThanksPage job={aJob()} locale="en" />);
    expect(html).toContain('Application received');
    expect(html).toContain('Thank you — we received your application for Maths teacher.');
    expect(html).toContain('If you’re shortlisted, we’ll contact you by phone or email.');
    expect(html).toContain('href="/en/careers"');
    expect(html).not.toMatch(/reference/i);
  });

  it('without the job (no longer answered): the same words without its title', () => {
    const html = renderToStaticMarkup(<ThanksPage job={null} locale="ar" />);
    expect(html).toContain('شكرًا لك — استلمنا طلبك.');
  });
});
