import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_HEADER } from '@/lib/request-locale';
import { defaultLanguage } from '@/lib/school-profile';
import { contentSecurityPolicy, createNonce, NONCE_HEADER, strictTransportSecurity } from '@/lib/security-headers';
import { indexingOff } from '@/lib/seo';
import { visitorIp } from '@/lib/visitor-ip';
import { FALLBACK_LOCALE, pathHasLocale, routeLocale } from '@/shared/i18n/config';

/**
 * Every page request (Next 16's `proxy`): a fresh CSP nonce, then the language routing
 * (`routeLocale`: `/` → `/<default>/careers`, an address without a language → under the default).
 * The policy goes on the request too — Next reads the nonce from it for its own scripts — and on the
 * response, where the browser enforces it. No cookie is read or set: the address carries the language.
 *
 * The school's default language is asked for only when the address has no language, and comes from
 * the profile's own cache (`lib/school-profile.ts`): the ERP is reached at most once a minute however
 * many requests come in, scanners' included; an unavailable ERP means the fallback language.
 */
export async function proxy(req: NextRequest): Promise<NextResponse> {
  const nonce = createNonce();
  const csp = contentSecurityPolicy({ nonce, dev: process.env.NODE_ENV === 'development' });

  const { pathname, search } = req.nextUrl;
  const fallback = pathHasLocale(pathname) ? FALLBACK_LOCALE : await defaultLanguage(visitorIp(req.headers));
  const route = routeLocale(pathname, fallback);

  let res: NextResponse;
  if (route.kind === 'redirect') {
    res = NextResponse.redirect(new URL(`${route.to}${search}`, req.url));
  } else {
    const headers = new Headers(req.headers);
    headers.set('content-security-policy', csp);
    headers.set(NONCE_HEADER, nonce);
    headers.set(LOCALE_HEADER, route.locale);
    res = NextResponse.next({ request: { headers } });
  }
  res.headers.set('Content-Security-Policy', csp);
  const hsts = strictTransportSecurity(process.env.PUBLIC_BASE_URL);
  if (hsts) res.headers.set('Strict-Transport-Security', hsts);
  // Dev and testing (`WEBSITE_NOINDEX=1`): no page of theirs is indexed, whatever a crawler reads.
  if (indexingOff(process.env)) res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

export const config = {
  // Pages only. Not Next's own files or the site's icon (`app/icon.svg`, also answered at
  // `/favicon.ico` — next.config.ts), nor the website's routes that live outside the language:
  // `/health`, `/health/erp`, the error-report tunnel (`/error-reports`), the logo
  // (`/school-logo-<version>.png`), the debug routes, `/sitemap.xml`, `/robots.txt` and the
  // application form's JSON routes (`/careers/api/…`: its token and its submission). Any other
  // address comes through, so its 404 is the language's not-found page under the nonce CSP.
  matcher: ['/((?!_next/|favicon\\.ico$|icon\\.svg$|health$|health/erp$|error-reports$|careers/api/form-token$|careers/api/jobs/[^/]+/apply$|school-logo-[^/]+\\.png$|school-logo/[^/]+$|debug/errors/[^/]+$|sitemap\\.xml$|robots\\.txt$).*)'],
};
