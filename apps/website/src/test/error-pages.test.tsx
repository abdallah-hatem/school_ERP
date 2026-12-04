import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GlobalError from '@/app/global-error';
import LocaleError from '@/app/[locale]/error';

/*
 * The error boundaries (T19): an `ErpError` for an unavailable ERP reaches the browser as its digest
 * alone, and both pages then say "careers unavailable"; any other digest gets the generic words and
 * its reference code.
 */

const nav = vi.hoisted(() => ({ locale: 'en', pathname: '/en/careers' }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ locale: nav.locale }),
  usePathname: () => nav.pathname,
  useRouter: () => ({ refresh: () => undefined }),
}));

const failure = (digest: string) => Object.assign(new Error('An error occurred in the Server Components render.'), { digest });
const reset = () => undefined;

describe('app/[locale]/error.tsx', () => {
  it('the ERP unavailable: "careers unavailable", a retry, no reference code', () => {
    nav.locale = 'en';
    const html = renderToStaticMarkup(<LocaleError error={failure('ERP_UNAVAILABLE;stale')} reset={reset} />);
    expect(html).toContain('data-testid="careers-unavailable"');
    expect(html).toContain('Careers are unavailable right now');
    expect(html).toContain('Try again');
    expect(html).not.toContain('Something went wrong');
    expect(html).not.toContain('Reference');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('the digest alone (as ErpError sends it), in Arabic', () => {
    nav.locale = 'ar';
    const html = renderToStaticMarkup(<LocaleError error={failure('ERP_UNAVAILABLE')} reset={reset} />);
    expect(html).toContain('صفحة الوظائف غير متاحة الآن');
  });

  it('any other error: the generic words and its reference', () => {
    nav.locale = 'en';
    const html = renderToStaticMarkup(<LocaleError error={failure('3620033312')} reset={reset} />);
    expect(html).toContain('data-testid="page-error"');
    expect(html).toContain('Something went wrong');
    expect(html).toContain('3620033312');
    expect(html).not.toContain('Careers are unavailable');
  });
});

describe('app/global-error.tsx', () => {
  it('the ERP unavailable: "careers unavailable", noindex, no reference code', () => {
    nav.pathname = '/en/careers';
    const html = renderToStaticMarkup(<GlobalError error={failure('ERP_UNAVAILABLE;stale')} />);
    expect(html).toContain('Careers are unavailable right now');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).not.toContain('Something went wrong');
    expect(html).not.toContain('<code>');
  });

  it('any other error: the generic words and its reference, in the address’s language', () => {
    nav.pathname = '/ar/careers';
    const html = renderToStaticMarkup(<GlobalError error={failure('3620033312')} />);
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('حدث خطأ');
    expect(html).toContain('<code>3620033312</code>');
    expect(html).not.toContain('صفحة الوظائف غير متاحة');
  });
});
