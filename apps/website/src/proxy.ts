import { NextResponse, type NextRequest } from 'next/server';
import { errorTrackingOrigin } from '@/lib/error-tracking';
import { LOCALE_HEADER } from '@/lib/request-locale';
import { getSchoolProfile } from '@/lib/school-profile';
import { contentSecurityPolicy, createNonce, NONCE_HEADER, strictTransportSecurity } from '@/lib/security-headers';
import { routeLocale } from '@/shared/i18n/config';

/**
 * Every page request (Next 16's `proxy`): a fresh CSP nonce, then the language routing
 * (`routeLocale`: `/` → `/<default>/careers`, an address without a language → under the default).
 * The policy goes on the request too — Next reads the nonce from it for its own scripts — and on the
 * response, where the browser enforces it. No cookie is read or set: the address carries the language.
 */
export async function proxy(req: NextRequest): Promise<NextResponse> {
  const nonce = createNonce();
  const csp = contentSecurityPolicy({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    errorTrackingOrigin: errorTrackingOrigin(process.env.NEXT_PUBLIC_SENTRY_DSN),
  });

  const { pathname, search } = req.nextUrl;
  const route = routeLocale(pathname, (await getSchoolProfile()).defaultLanguage);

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
  return res;
}

export const config = {
  // Pages only: not Next's own files or the site's icon (`app/icon.svg`, also answered at
  // `/favicon.ico` — next.config.ts). Any other address comes through, so its 404 is the language's
  // not-found page under the nonce CSP.
  matcher: ['/((?!_next/|favicon\\.ico$|icon\\.svg$).*)'],
};
