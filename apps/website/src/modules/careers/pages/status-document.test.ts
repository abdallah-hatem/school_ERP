import { describe, expect, it } from 'vitest';
import { careersUnavailableAnswer, escapeHtml, statusResponse, tooManyTriesAnswer } from './status-document';

/*
 * The status pages as whole documents (T19): the proxy's 503 and a route handler's 429 / 503 —
 * status, headers, the words in the address's language, no school data they weren't given, and
 * every text escaped.
 */

const school = { name: { en: 'Nile <Valley> & Sons', ar: 'مدرسة وادي النيل' }, logoUrl: '/school-logo-v3.png' };

describe('careersUnavailableAnswer', () => {
  it('503 with Retry-After, noindex, no-store, a no-script policy and the static security headers', () => {
    const a = careersUnavailableAnswer({ locale: 'en', path: '/en/careers' });
    expect(a.status).toBe(503);
    expect(a.headers['Retry-After']).toBe('60');
    expect(a.headers['X-Robots-Tag']).toBe('noindex');
    expect(a.headers['Cache-Control']).toBe('no-store');
    expect(a.headers['Content-Security-Policy']).toMatch(/^default-src 'none'; /);
    expect(a.headers['Content-Security-Policy']).not.toContain('script-src');
    expect(a.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(a.headers['X-Frame-Options']).toBe('DENY');
    expect(a.body).not.toContain('<script');
  });

  it('without a profile: a neutral header and footer — "Careers" by the shield, no name, no logo', () => {
    const { body } = careersUnavailableAnswer({ locale: 'en', path: '/en/careers' });
    expect(body).toContain('<span data-testid="school-name">Careers</span>');
    expect(body).toContain('<footer class="ft"><div class="wrap"><b>Careers</b></div></footer>');
    expect(body).toContain('<svg width="34" height="38"');
    expect(body).not.toContain('<img');
    expect(body).toContain('<title>Careers are unavailable right now · Careers</title>');
  });

  it('with what the caller has of the school: its name (escaped) and its logo from this origin', () => {
    const { body } = careersUnavailableAnswer({ locale: 'en', path: '/en/careers', school });
    expect(body).toContain('Nile &lt;Valley&gt; &amp; Sons');
    expect(body).not.toContain('<Valley>');
    expect(body).toContain('<img src="/school-logo-v3.png" alt="Nile &lt;Valley&gt; &amp; Sons logo"');
    // A logo address that isn't on this site is never drawn.
    expect(careersUnavailableAnswer({ locale: 'en', path: '/en/careers', school: { ...school, logoUrl: '//evil.example/x.png' } }).body).not.toContain('<img');
  });

  it('Arabic: right to left, the Arabic words; the language switch keeps the path and its query', () => {
    const { body } = careersUnavailableAnswer({ locale: 'ar', path: '/ar/careers?page=2' });
    expect(body).toContain('<html lang="ar" dir="rtl">');
    expect(body).toContain('صفحة الوظائف غير متاحة الآن');
    expect(body).toContain('حاول مرة أخرى');
    expect(body).toContain('href="/en/careers?page=2" hreflang="en" lang="en"');
    expect(body).toContain('class="btn" href="/ar/careers?page=2"');
  });

  it('a path that would leave the site is never linked: the careers page instead', () => {
    for (const path of ['//evil.example/x', '/\\evil.example', 'https://evil.example/', 'javascript:alert(1)']) {
      const { body } = careersUnavailableAnswer({ locale: 'en', path });
      expect(body, path).not.toContain('evil.example');
      expect(body, path).not.toContain('javascript:');
      expect(body, path).toContain('class="btn" href="/en/careers"');
    }
  });

  it('a path with markup in it is escaped', () => {
    const { body } = careersUnavailableAnswer({ locale: 'en', path: '/en/x"><script>alert(1)</script>' });
    expect(body).not.toContain('<script>');
    expect(body).toContain('/en/x&quot;&gt;&lt;script&gt;');
  });
});

describe('tooManyTriesAnswer', () => {
  it('429 with Retry-After in seconds and the wait in whole minutes, rounded up', () => {
    const a = tooManyTriesAnswer({ locale: 'en', path: '/en/careers/ab12cd34-maths', retryAfterSeconds: 61 });
    expect(a.status).toBe(429);
    expect(a.headers['Retry-After']).toBe('61');
    expect(a.body).toContain('Try again in 2 minutes.');
    expect(tooManyTriesAnswer({ locale: 'en', path: '/en/careers', retryAfterSeconds: 20 }).body).toContain('Try again in 1 minute.');
  });

  it('its link goes to the open jobs, or where the caller says; Arabic plural forms', () => {
    expect(tooManyTriesAnswer({ locale: 'en', path: '/en/careers', retryAfterSeconds: 60 }).body).toContain('class="btn" href="/en/careers"');
    expect(
      tooManyTriesAnswer({ locale: 'en', path: '/en/careers', retryAfterSeconds: 60, back: '/en/careers/ab12cd34-maths' }).body,
    ).toContain('class="btn" href="/en/careers/ab12cd34-maths"');
    expect(tooManyTriesAnswer({ locale: 'ar', path: '/ar/careers', retryAfterSeconds: 120 }).body).toContain('بعد دقيقتين');
    expect(tooManyTriesAnswer({ locale: 'ar', path: '/ar/careers', retryAfterSeconds: 300 }).body).toContain('بعد 5 دقائق');
  });
});

describe('statusResponse', () => {
  it('a Response with the status, headers and body; HEAD without a body', async () => {
    const a = tooManyTriesAnswer({ locale: 'en', path: '/en/careers', retryAfterSeconds: 90 });
    const res = statusResponse(a);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('90');
    expect(await res.text()).toBe(a.body);
    expect(await statusResponse(a, 'HEAD').text()).toBe('');
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters that matter', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});
