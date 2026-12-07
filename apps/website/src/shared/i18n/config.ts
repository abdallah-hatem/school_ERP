/*
 * The website's languages and its address scheme (docs/ARCHITECTURE.md → Public website → i18n):
 * every page lives under `/<lang>/…`, `en` or `ar` (`dir="rtl"`). The address carries the language
 * — no cookie remembers it. `/` (and any address without a language) goes to the school's default
 * language.
 *
 * Kept free of the `@school-erp/shared` barrel (which builds zod schemas, a `new Function` probe the
 * CSP would report in the browser); `i18n.test.ts` checks this list against the shared `LANGUAGES`.
 */

export const LOCALES = ['en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];

/** When the school has said nothing (the stub profile, `lib/erp/school-profile.ts`). */
export const FALLBACK_LOCALE: Locale = 'en';

/** The first page of the website today: the careers list. Home, about and news come later. */
export const HOME_SECTION = 'careers';

/** The privacy notice applicants agree to (`/<lang>/privacy`): the footer and the form's consent line link it. */
export function privacyPath(locale: Locale): string {
  return `/${locale}/privacy`;
}

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

export function dirFor(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'ar' ? 'en' : 'ar';
}

/** Where a request goes: on to the page in `locale`, or redirected to `to` (path only). */
export type LocaleRoute = { kind: 'page'; locale: Locale } | { kind: 'redirect'; to: string };

/**
 * The language routing of every page request (`src/proxy.ts`), pure so it is tested alone:
 * - `/` and `/<lang>` → `/<lang>/careers` (the default language for `/`);
 * - an address without a language (`/careers/x`) → the same address under the default language;
 * - `/<lang>/…` → that page. An unknown page under a language renders that language's 404.
 * Trailing slashes are dropped. The query string is the caller's to keep.
 *
 * **Never an open redirect:** the path is rebuilt from its segments — empty, `.` and `..` segments
 * dropped, `\` read as `/` — so every redirect target is `/<lang>/…` with single slashes: never
 * `//host`, `/\host` or a path that climbs out of the language (`i18n.test.ts` pins this).
 */
export function routeLocale(pathname: string, defaultLocale: Locale): LocaleRoute {
  const segments = pathname
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.' && s !== '..');
  const canonical = `/${segments.join('/')}`;
  const [first = '', ...rest] = segments;
  if (!isLocale(first)) {
    const tail = segments.length === 0 ? `/${HOME_SECTION}` : canonical;
    return { kind: 'redirect', to: `/${defaultLocale}${tail}` };
  }
  if (rest.length === 0) return { kind: 'redirect', to: `/${first}/${HOME_SECTION}` };
  if (canonical !== pathname) return { kind: 'redirect', to: canonical };
  return { kind: 'page', locale: first };
}

/**
 * Whether the address starts with a language (`/en/…`), so `routeLocale` won't need the school's
 * default language — the proxy then doesn't ask for the school's profile.
 */
export function pathHasLocale(pathname: string): boolean {
  const first = pathname
    .replace(/\\/g, '/')
    .split('/')
    .find((s) => s !== '' && s !== '.' && s !== '..');
  return first !== undefined && isLocale(first);
}

/** The same page in another language: `/ar/careers/x?y=1` → `/en/careers/x?y=1`. */
export function swapLocaleInPath(pathname: string, locale: Locale): string {
  const parts = pathname.split('/');
  if (parts[1] && isLocale(parts[1])) parts[1] = locale;
  else parts.splice(1, 0, locale);
  const joined = parts.join('/');
  return joined.endsWith('/') && joined.length > 1 ? joined.slice(0, -1) : joined;
}
