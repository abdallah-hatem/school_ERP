import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_SCHOOL_PROFILE, type SchoolProfile } from '@/lib/erp/school-profile';
import { CareersUnavailablePage } from './careers-unavailable-page';
import { PrivacyPage } from './privacy-page';
import { TooManyTriesPage } from './too-many-tries-page';

/*
 * The privacy page (T19): the ERP's current notice in the page's language, or the other one
 * marked, as plain text (never markup), with its version. And the in-page 429 / 503.
 */

const school = (notice: Partial<SchoolProfile['privacyNotice']> = {}): SchoolProfile => ({
  ...PLACEHOLDER_SCHOOL_PROFILE,
  name: { en: 'Nile Valley School', ar: 'مدرسة وادي النيل' },
  privacyNotice: {
    en: 'How we use your application.\n\n- Only recruitment staff see it\n- Deleted 6 months after the decision',
    ar: 'كيف نستخدم طلبك.',
    version: 3,
    retentionMonths: 6,
    ...notice,
  },
});

describe('PrivacyPage', () => {
  it('the notice in the page’s language: paragraphs, bullets, the version, the way back to the jobs', () => {
    const html = renderToStaticMarkup(<PrivacyPage locale="en" school={school()} />);
    expect(html).toContain('<h1 id="privacy-title"');
    expect(html).toContain('Privacy notice');
    expect(html).toContain('How Nile Valley School uses the details and CV you send');
    expect(html).toContain('<p class="m-0 whitespace-pre-line">How we use your application.</p>');
    expect(html).toContain('<li>Deleted 6 months after the decision</li>');
    expect(html).toContain('Notice version 3');
    expect(html).toContain('href="/en/careers"');
    expect(html).not.toContain('كيف نستخدم');
  });

  it('Arabic page, Arabic notice', () => {
    const html = renderToStaticMarkup(<PrivacyPage locale="ar" school={school()} />);
    expect(html).toContain('كيف نستخدم طلبك.');
    expect(html).toContain('إصدار الإشعار 3');
    expect(html).not.toContain('How we use');
  });

  it('the page’s language left empty: the other one, marked, in its own language and direction', () => {
    const html = renderToStaticMarkup(<PrivacyPage locale="ar" school={school({ ar: '  ' })} />);
    expect(html).toContain('مكتوب بالإنجليزية فقط');
    expect(html).toContain('lang="en" dir="ltr"');
    expect(html).toContain('How we use your application.');
  });

  it('markup in the notice shows as the characters it is', () => {
    const html = renderToStaticMarkup(<PrivacyPage locale="en" school={school({ en: '<b>bold</b><script>x</script>' })} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });
});

describe('the in-page status pages', () => {
  it('careers unavailable: noindex, the words, the retry link when given', () => {
    const html = renderToStaticMarkup(<CareersUnavailablePage locale="en" retryHref="/en/careers" />);
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain('data-testid="careers-unavailable"');
    expect(html).toContain('Careers are unavailable right now');
    expect(html).toContain('href="/en/careers"');
  });

  it('too many attempts: the wait in minutes, the link to the open jobs', () => {
    const html = renderToStaticMarkup(<TooManyTriesPage locale="ar" retryAfterSeconds={150} />);
    expect(html).toContain('data-testid="too-many-tries"');
    expect(html).toContain('بعد 3 دقائق');
    expect(html).toContain('href="/ar/careers"');
  });
});
