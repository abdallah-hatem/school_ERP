import { describe, expect, it } from 'vitest';
import { absoluteUrl, indexingOff, pageAlternates, publicBaseUrl, robotsMeta, robotsTxt } from './seo';

/*
 * The SEO rules (plan T17; spec → The website → SEO): addresses from PUBLIC_BASE_URL only, the
 * hreflang pairs, and when a page is kept out of search engines.
 */

const BASE = { PUBLIC_BASE_URL: 'https://careers.example.com' };

describe('publicBaseUrl', () => {
  it('is the configured address without a trailing slash', () => {
    expect(publicBaseUrl(BASE)).toBe('https://careers.example.com');
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'https://careers.example.com/' })).toBe('https://careers.example.com');
    expect(publicBaseUrl({ PUBLIC_BASE_URL: ' http://127.0.0.1:4182 ' })).toBe('http://127.0.0.1:4182');
    // The later move to <domain>/careers keeps a path prefix.
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'https://school.example.com/jobs/' })).toBe('https://school.example.com/jobs');
  });

  it('is null when unset or not a plain http(s) address — never guessed from the request', () => {
    expect(publicBaseUrl({})).toBeNull();
    expect(publicBaseUrl({ PUBLIC_BASE_URL: '' })).toBeNull();
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'careers.example.com' })).toBeNull();
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'javascript:alert(1)' })).toBeNull();
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'https://user:pw@example.com' })).toBeNull();
    expect(publicBaseUrl({ PUBLIC_BASE_URL: 'https://example.com/?a=1' })).toBeNull();
  });

  it('absoluteUrl joins it with a site path', () => {
    expect(absoluteUrl('https://careers.example.com', '/en/careers')).toBe('https://careers.example.com/en/careers');
    expect(absoluteUrl('https://careers.example.com', 'sitemap.xml')).toBe('https://careers.example.com/sitemap.xml');
  });
});

describe('pageAlternates (canonical and hreflang)', () => {
  const pathFor = (l: 'en' | 'ar') => `/${l}/careers/ab12cd34-maths-teacher`;

  it('the canonical is this language’s address; hreflang names both and x-default the school’s default', () => {
    expect(pageAlternates(BASE, 'ar', 'en', pathFor)).toEqual({
      canonical: 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
      languages: {
        en: 'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
        ar: 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
        'x-default': 'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
      },
    });
    expect(pageAlternates(BASE, 'en', 'ar', pathFor)?.languages).toMatchObject({
      'x-default': 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
    });
  });

  it('a list page keeps its page number in every address', () => {
    const alt = pageAlternates(BASE, 'en', 'en', (l) => `/${l}/careers?page=2`);
    expect(alt?.canonical).toBe('https://careers.example.com/en/careers?page=2');
    expect(alt?.languages).toMatchObject({ ar: 'https://careers.example.com/ar/careers?page=2' });
  });

  it('none without PUBLIC_BASE_URL', () => {
    expect(pageAlternates({}, 'en', 'en', pathFor)).toBeNull();
  });
});

describe('noindex rules', () => {
  it('WEBSITE_NOINDEX=1 (dev, testing) turns indexing off', () => {
    expect(indexingOff({ WEBSITE_NOINDEX: '1' })).toBe(true);
    expect(indexingOff({ WEBSITE_NOINDEX: 'true' })).toBe(true);
    expect(indexingOff({ WEBSITE_NOINDEX: '0' })).toBe(false);
    expect(indexingOff({})).toBe(false);
  });

  it('an open page is indexable; a closed job is noindex (links still followed); everything is noindex while indexing is off', () => {
    expect(robotsMeta({})).toBeUndefined();
    expect(robotsMeta({}, { closed: false })).toBeUndefined();
    expect(robotsMeta({}, { closed: true })).toEqual({ index: false, follow: true });
    expect(robotsMeta({ WEBSITE_NOINDEX: '1' })).toEqual({ index: false, follow: false });
    expect(robotsMeta({ WEBSITE_NOINDEX: '1' }, { closed: true })).toEqual({ index: false, follow: false });
  });

  it('robots.txt: disallow everything while indexing is off; else allow, keep the plumbing out, name the sitemap', () => {
    expect(robotsTxt({ ...BASE, WEBSITE_NOINDEX: '1' })).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    expect(robotsTxt(BASE)).toEqual({
      rules: { userAgent: '*', allow: '/', disallow: ['/health', '/error-reports', '/debug/'] },
      sitemap: 'https://careers.example.com/sitemap.xml',
    });
    expect(robotsTxt({}).sitemap).toBeUndefined();
  });
});
