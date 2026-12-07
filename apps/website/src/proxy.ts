import { NextResponse, type NextRequest } from 'next/server';
import { isErpError } from '@/lib/erp/erp';
import { LOCALE_HEADER } from '@/shared/lib/request-locale';
import { defaultLanguage, getSchoolProfile } from '@/lib/erp/school-profile';
import { contentSecurityPolicy, createNonce, NONCE_HEADER, strictTransportSecurity } from '@/lib/security/security-headers';
import { indexingOff } from '@/shared/lib/seo';
import { visitorIp } from '@/lib/security/visitor-ip';
// The status door, not the module's index: it carries no server-only ERP reads into the proxy.
import { careersUnavailableAnswer } from '@/modules/careers/status-pages';
import { FALLBACK_LOCALE, pathHasLocale, routeLocale, type Locale } from '@/shared/i18n/config';

/**
 * Every page request (Next 16's `proxy`): a fresh CSP nonce, then the language routing
 * (`routeLocale`: `/` → `/<default>/careers`, an address without a language → under the default).
 * The policy goes on the request too — Next reads the nonce from it for its own scripts — and on the
 * response, where the browser enforces it. No cookie is read or set: the address carries the language.
 *
 * The school's default language is asked for only when the address has no language, and comes from
 * the profile's own cache (`lib/erp/school-profile.ts`): the ERP is reached at most once a minute however
 * many requests come in, scanners' included; an unavailable ERP means the fallback language.
 *
 * **Careers unavailable (T19):** every page needs the school's profile (its header, at least). When
 * the profile can't be had — the ERP down on a first start, or its last answer older than the hour
 * the profile may be served for — a page read (GET, HEAD) is answered here with **503** "careers
 * unavailable", `Retry-After` and `noindex`, a whole document with a neutral header (no school data
 * it doesn't have). Next can't give a rendered page a 503, and the page would otherwise fail with a
 * 500. Other methods (a form's POST) go on to their route handler, which answers for itself.
 *
 * **Its own memo:** the proxy is bundled apart from the pages, so it holds its own copy of the
 * profile memo (`lib/erp/school-profile.ts`) — about one extra profile call to the ERP a minute per
 * site, never one per request, and never a wait while a profile can be served (stale-while-
 * revalidate). The two memos may briefly disagree around an outage's edge: the proxy lets a page
 * through that then finds no profile (a neutral header and the error page, a 500). Accepted: it
 * lasts until the next minute's refresh.
 */
export async function proxy(req: NextRequest): Promise<NextResponse> {
  const nonce = createNonce();
  const csp = contentSecurityPolicy({ nonce, dev: process.env.NODE_ENV === 'development' });

  const { pathname, search } = req.nextUrl;
  const ip = visitorIp(req.headers);
  const fallback = pathHasLocale(pathname) ? FALLBACK_LOCALE : await defaultLanguage(ip);
  const route = routeLocale(pathname, fallback);

  let res: NextResponse;
  if (route.kind === 'redirect') {
    res = NextResponse.redirect(new URL(`${route.to}${search}`, req.url));
  } else if ((req.method === 'GET' || req.method === 'HEAD') && (await careersUnavailable(ip))) {
    res = unavailableResponse(route.locale, `${pathname}${search}`, req.method);
  } else {
    const headers = new Headers(req.headers);
    headers.set('content-security-policy', csp);
    headers.set(NONCE_HEADER, nonce);
    headers.set(LOCALE_HEADER, route.locale);
    res = NextResponse.next({ request: { headers } });
  }
  // The 503 document keeps its own, stricter policy (it runs no script at all).
  if (!res.headers.has('Content-Security-Policy')) res.headers.set('Content-Security-Policy', csp);
  const hsts = strictTransportSecurity(process.env.PUBLIC_BASE_URL);
  if (hsts) res.headers.set('Strict-Transport-Security', hsts);
  // Dev and testing (`WEBSITE_NOINDEX=1`): no page of theirs is indexed, whatever a crawler reads.
  if (indexingOff(process.env)) res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

/** Whether the school's profile can't be had: the ERP unavailable and nothing recent to serve. */
async function careersUnavailable(ip: string | null): Promise<boolean> {
  try {
    await getSchoolProfile(ip);
    return false;
  } catch (e) {
    // Only the ERP being unavailable. Any other failure (another ERP answer, a bug) is left to the
    // page, which meets it and reports it.
    return isErpError(e) && e.code === 'ERP_UNAVAILABLE';
  }
}

function unavailableResponse(locale: Locale, path: string, method: string): NextResponse {
  const answer = careersUnavailableAnswer({ locale, path, school: null });
  return new NextResponse(method === 'HEAD' ? null : answer.body, { status: answer.status, headers: answer.headers });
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
