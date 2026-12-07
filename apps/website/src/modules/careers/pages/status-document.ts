import type { SchoolProfile } from '@/lib/erp/school-profile';
import { STATIC_SECURITY_HEADERS } from '@/lib/security/security-headers';
import { COLOR_TOKENS as C } from '@/shared/design/tokens';
import { dirFor, otherLocale, shellTranslator, swapLocaleInPath, type Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';
import { CAREERS_UNAVAILABLE_RETRY_AFTER_SECONDS, careersHome, minutesToWait, retryAfterHeader, sitePath } from '../lib/status';

/*
 * The status pages as whole HTML documents, for a response that must carry its own status: the
 * proxy's 503 "careers unavailable" (no school profile to render a page with — a first start with
 * the ERP down, or the last profile past its hour) and a route handler's 429 / 503 (the apply
 * route, T18). Next can't give a page a 503 or a 429, so these are answered without React's render.
 *
 * Design A1 as `StatusPage` draws it — header, navy band with the eyebrow and heading, a card with
 * the words and one action, the footer — from one inline style block with the A1 tokens. **Self-
 * contained:** no script (the policy below allows none), no web font (system faces; the page must
 * show when nothing else can), no request but the school's logo from this origin. **No school data
 * it doesn't have:** without a profile the header reads "Careers" beside the line-drawn shield.
 * Every text is escaped, the school's name included.
 */

/** What a status document may show of the school: its name and logo, or nothing. */
export type StatusSchool = Pick<SchoolProfile, 'name' | 'logoUrl'> | null;

/** A status response's parts, for `new Response(body, { status, headers })` or a `NextResponse`. */
export interface StatusAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** The document's own policy: nothing runs, nothing loads from anywhere but this origin. */
export const STATUS_DOCUMENT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text or an attribute value, safe inside HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

const BAND_PATTERN =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='72' height='120'%3E%3Cpath d='M8 120V52a28 28 0 0 1 56 0v68' fill='none' stroke='%23C2A26B' stroke-opacity='.16'/%3E%3Cpath d='M0 119.5h72' stroke='%23C2A26B' stroke-opacity='.12'/%3E%3C/svg%3E";

const PAGE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0}
body{display:flex;flex-direction:column;min-height:100dvh;background:${C.background};color:${C.foreground};
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic","Geeza Pro",Tahoma,sans-serif;font-size:16px;line-height:1.55;-webkit-font-smoothing:antialiased}
a{color:inherit}
:focus-visible{outline:2px solid ${C.accent};outline-offset:3px}
.wrap{width:100%;max-width:1160px;margin-inline:auto;padding-inline:32px}
.skip{position:absolute;inset-inline-start:16px;top:-60px;background:${C.card};padding:8px 16px;border-radius:4px;font-weight:600}
.skip:focus{top:16px}
.hd{background:${C.card};border-bottom:1px solid ${C.line}}
.hd .wrap{display:flex;align-items:center;gap:16px;height:72px}
.brand{display:flex;align-items:center;gap:10px;min-width:0;text-decoration:none;color:${C.foreground}}
.brand img{width:38px;height:38px;object-fit:contain}
.brand span{font-family:Georgia,"Times New Roman",serif;font-size:21px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:lang(ar) .brand span{font-family:inherit;font-size:22px;font-weight:700}
.lang{margin-inline-start:auto;display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:6px 14px;border:1px solid ${C.line};border-radius:4px;background:${C.card};font-size:14px;font-weight:600;text-decoration:none;white-space:nowrap}
.lang:hover{background:${C['surface-2']}}
.band{position:relative;overflow:hidden;background-color:${C.primary};background-image:url("${BAND_PATTERN}");background-position:center bottom;box-shadow:inset 0 -3px 0 ${C.accent};color:${C['on-primary']}}
.band::before{content:"";position:absolute;inset:0;background:linear-gradient(to right,${C.primary} 38%,rgba(27,42,71,.55) 70%,rgba(27,42,71,.2))}
[dir=rtl] .band::before{background:linear-gradient(to left,${C.primary} 38%,rgba(27,42,71,.55) 70%,rgba(27,42,71,.2))}
.band .wrap{position:relative;padding-top:48px;padding-bottom:80px}
.eyebrow{display:inline-flex;align-items:center;gap:10px;margin:0;color:${C.gold};font-size:15px;font-weight:500;letter-spacing:.02em}
.eyebrow::before{content:"";width:28px;height:1px;background:${C.gold}}
h1{margin:16px 0 0;font-family:Georgia,"Times New Roman",serif;font-size:clamp(32px,4vw,48px);line-height:1.1;font-weight:500;color:${C['on-primary']};overflow-wrap:anywhere}
:lang(ar) h1{font-family:inherit;line-height:1.35;font-weight:700}
main{flex:1;margin-top:-32px;padding-bottom:64px}
.card{position:relative;background:${C.card};border-radius:6px;padding:40px 24px;box-shadow:0 1px 0 ${C.line},0 18px 40px -28px rgba(18,29,51,.35)}
.card p{margin:0;max-width:56ch}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;margin-top:24px;padding:12px 22px;border-radius:4px;background:${C.accent};color:${C['accent-foreground']};font-weight:600;text-decoration:none}
.btn:hover{background:${C['accent-hover']}}
.ft{margin-top:24px;background:${C['primary-deep']};color:${C['footer-foreground']};box-shadow:inset 0 3px 0 ${C.accent};font-size:14px}
.ft .wrap{padding-top:28px;padding-bottom:28px}
.ft b{font-family:Georgia,"Times New Roman",serif;font-size:18px;font-weight:600;color:${C['on-primary']}}
:lang(ar) .ft b{font-family:inherit;font-weight:700}
@media (max-width:760px){
  .wrap{padding-inline:18px}
  .hd .wrap{height:62px}
  .band::before,[dir=rtl] .band::before{background:${C.primary};opacity:.82}
  .band .wrap{padding-top:32px;padding-bottom:64px}
  .card{padding:40px 20px}
}
`;

/** Design A1's line-drawn shield (`SchoolMark`), in the token colours. */
const SHIELD = `<svg width="34" height="38" viewBox="0 0 34 38" aria-hidden="true" focusable="false"><path d="M17 1 31 5.5V18c0 8.5-5.6 14.6-14 18.5C8.6 32.6 3 26.5 3 18V5.5Z" fill="${C.primary}"/><path d="M17 4.6 28 8.2V18c0 6.8-4.4 11.8-11 15.2C10.4 29.8 6 24.8 6 18V8.2Z" fill="none" stroke-width=".9" stroke="${C.gold}"/><path d="M17 10c2.6 3.4 4.2 5.6 4.2 8.4a4.2 4.2 0 0 1-8.4 0c0-2.8 1.6-5 4.2-8.4Z" fill="${C.gold}"/><path d="M11 26.5c2.2-1 4-1 6 .4 2-1.4 3.8-1.4 6-.4" fill="none" stroke-width="1.1" stroke="${C['on-primary']}"/></svg>`;

const GLOBE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/></svg>`;

/** The same address in the other language, its query kept (the language switch's rule). */
function otherLanguagePath(path: string, locale: Locale): string {
  const at = path.indexOf('?');
  const pathname = at === -1 ? path : path.slice(0, at);
  const search = at === -1 ? '' : path.slice(at);
  return `${swapLocaleInPath(pathname, otherLocale(locale))}${search}`;
}

export interface StatusDocumentInput {
  locale: Locale;
  school: StatusSchool;
  /** The address asked for (path and query): the language switch keeps it. */
  path: string;
  eyebrow: string;
  title: string;
  body: string;
  action: { href: string; label: string };
  testId: string;
}

/** A status page as a whole HTML document (see the file's comment). */
export function statusDocument(input: StatusDocumentInput): string {
  const { locale, school } = input;
  const shell = shellTranslator(locale);
  const target = otherLocale(locale);
  const name = school ? school.name[locale] : null;
  const shown = name ?? shell('site.careers');
  const home = careersHome(locale);
  const path = sitePath(input.path) ?? home;
  const mark =
    school?.logoUrl && name && sitePath(school.logoUrl)
      ? `<img src="${escapeHtml(school.logoUrl)}" alt="${escapeHtml(shell('site.logoAlt', { school: name }))}" width="38" height="38">`
      : SHIELD;
  const homeLabel = name ? ` aria-label="${escapeHtml(shell('site.homeLink', { school: name }))}"` : '';
  const action = sitePath(input.action.href) ?? home;
  return `<!DOCTYPE html>
<html lang="${locale}" dir="${dirFor(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${C.primary}">
<title>${escapeHtml(`${input.title} · ${shown}`)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<a class="skip" href="#main">${escapeHtml(shell('site.skipToContent'))}</a>
<header class="hd"><div class="wrap"><a class="brand" href="${home}"${homeLabel}>${mark}<span data-testid="school-name">${escapeHtml(shown)}</span></a><a class="lang" data-testid="language-switch" href="${escapeHtml(otherLanguagePath(path, locale))}" hreflang="${target}" lang="${target}" aria-label="${escapeHtml(shell('language.switchLabel'))}">${GLOBE}${escapeHtml(shell('language.switchTo'))}</a></div></header>
<section class="band"><div class="wrap"><p class="eyebrow">${escapeHtml(input.eyebrow)}</p><h1>${escapeHtml(input.title)}</h1></div></section>
<main id="main" tabindex="-1" class="wrap" data-testid="${escapeHtml(input.testId)}"><div class="card"><p>${escapeHtml(input.body)}</p><a class="btn" href="${escapeHtml(action)}">${escapeHtml(input.action.label)}</a></div></main>
<footer class="ft"><div class="wrap"><b>${escapeHtml(shown)}</b></div></footer>
</body>
</html>
`;
}

/** The headers every status document goes out with. */
function documentHeaders(retryAfterSeconds: number): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': retryAfterHeader(retryAfterSeconds),
    'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': STATUS_DOCUMENT_CSP,
  };
  for (const { key, value } of STATIC_SECURITY_HEADERS) headers[key] = value;
  return headers;
}

/**
 * 503 "Careers are unavailable right now" with `Retry-After`. `path`: the address asked for — its
 * "Try again" loads it again. `school`: what the caller has of the school, or null (neutral header).
 */
export function careersUnavailableAnswer(input: {
  locale: Locale;
  path: string;
  school?: StatusSchool;
  retryAfterSeconds?: number;
}): StatusAnswer {
  const t = careersTranslator(input.locale);
  const retryAfter = input.retryAfterSeconds ?? CAREERS_UNAVAILABLE_RETRY_AFTER_SECONDS;
  return {
    status: 503,
    headers: documentHeaders(retryAfter),
    body: statusDocument({
      locale: input.locale,
      school: input.school ?? null,
      path: input.path,
      eyebrow: t('careers.unavailable.eyebrow'),
      title: t('careers.unavailable.title'),
      body: t('careers.unavailable.body'),
      action: { href: input.path, label: t('careers.unavailable.retry') },
      testId: 'careers-unavailable',
    }),
  };
}

/**
 * 429 "Too many attempts. Try again in N minutes." with `Retry-After` (seconds). `back`: where its
 * one link goes — the open jobs unless the caller says (the job the form was for, say).
 */
export function tooManyTriesAnswer(input: {
  locale: Locale;
  path: string;
  retryAfterSeconds: number;
  school?: StatusSchool;
  back?: string;
}): StatusAnswer {
  const t = careersTranslator(input.locale);
  return {
    status: 429,
    headers: documentHeaders(input.retryAfterSeconds),
    body: statusDocument({
      locale: input.locale,
      school: input.school ?? null,
      path: input.path,
      eyebrow: t('careers.tooManyTries.eyebrow'),
      title: t('careers.tooManyTries.title'),
      body: t('careers.tooManyTries.body', { count: minutesToWait(input.retryAfterSeconds) }),
      action: { href: input.back ?? careersHome(input.locale), label: t('careers.tooManyTries.action') },
      testId: 'too-many-tries',
    }),
  };
}

/** A status answer as a web `Response` (a route handler's return value). */
export function statusResponse(answer: StatusAnswer, method: string = 'GET'): Response {
  return new Response(method === 'HEAD' ? null : answer.body, { status: answer.status, headers: answer.headers });
}
