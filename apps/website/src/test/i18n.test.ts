import { LANGUAGES } from '@school-erp/shared';
import { describe, expect, it } from 'vitest';
import { CAREERS_MESSAGES } from '@/modules/careers/i18n';
import { createTranslator, dirFor, isLocale, LOCALES, otherLocale, routeLocale, SHELL_MESSAGES, swapLocaleInPath, type MessageTree } from '@/shared/i18n';

/*
 * The website's languages (docs/ARCHITECTURE.md → Public website → i18n): `/<lang>/…` routing, the
 * language switch's address, identical key sets in `en` and `ar`, and the plural forms.
 */

describe('languages', () => {
  it('are the ERP’s languages, Arabic right-to-left', () => {
    expect([...LOCALES].sort()).toEqual([...LANGUAGES].sort());
    expect(dirFor('ar')).toBe('rtl');
    expect(dirFor('en')).toBe('ltr');
    expect(otherLocale('ar')).toBe('en');
    expect(otherLocale('en')).toBe('ar');
    expect(isLocale('fr')).toBe(false);
    expect(isLocale('EN')).toBe(false);
  });
});

describe('routeLocale (the proxy’s language routing)', () => {
  it('`/` goes to the careers page in the school’s default language', () => {
    expect(routeLocale('/', 'en')).toEqual({ kind: 'redirect', to: '/en/careers' });
    expect(routeLocale('/', 'ar')).toEqual({ kind: 'redirect', to: '/ar/careers' });
  });

  it('a language alone goes to its careers page', () => {
    expect(routeLocale('/ar', 'en')).toEqual({ kind: 'redirect', to: '/ar/careers' });
    expect(routeLocale('/en/', 'ar')).toEqual({ kind: 'redirect', to: '/en/careers' });
  });

  it('an address without a language goes under the default one, path kept', () => {
    expect(routeLocale('/careers', 'en')).toEqual({ kind: 'redirect', to: '/en/careers' });
    expect(routeLocale('/careers/teacher-1', 'ar')).toEqual({ kind: 'redirect', to: '/ar/careers/teacher-1' });
    // An unknown language is not a language: it becomes a path under the default (→ its 404).
    expect(routeLocale('/fr/careers', 'en')).toEqual({ kind: 'redirect', to: '/en/fr/careers' });
  });

  it('a page under a language passes, in that language', () => {
    expect(routeLocale('/ar/careers', 'en')).toEqual({ kind: 'page', locale: 'ar' });
    expect(routeLocale('/en/careers/teacher-1', 'ar')).toEqual({ kind: 'page', locale: 'en' });
    expect(routeLocale('/en/no-such-page', 'en')).toEqual({ kind: 'page', locale: 'en' });
  });

  it('never redirects off the site: every target is /en/… or /ar/… on the same host', () => {
    const base = 'https://careers.example.com';
    for (const path of ['//evil.com', '/%2F%2Fevil.com', '/\\evil.com', '/en/..//evil.com/', '/en//evil.com', '/./..//evil.com', '/\\/evil.com']) {
      for (const locale of LOCALES) {
        const route = routeLocale(path, locale);
        if (route.kind === 'page') continue; // rendered in place, no redirect
        expect(route.to, path).toMatch(/^\/(en|ar)\//);
        expect(route.to, path).not.toMatch(/\/\/|\\/);
        expect(new URL(route.to, base).host, path).toBe('careers.example.com');
        expect(new URL(`${route.to}?q=1`, base).pathname.startsWith(`/${route.to.split('/')[1]}/`), path).toBe(true);
      }
    }
    expect(routeLocale('//evil.com', 'en')).toEqual({ kind: 'redirect', to: '/en/evil.com' });
    expect(routeLocale('/en/..//evil.com/', 'ar')).toEqual({ kind: 'redirect', to: '/en/evil.com' });
  });

  it('a trailing slash is dropped', () => {
    expect(routeLocale('/en/careers/', 'en')).toEqual({ kind: 'redirect', to: '/en/careers' });
    expect(routeLocale('/careers/', 'ar')).toEqual({ kind: 'redirect', to: '/ar/careers' });
  });
});

describe('swapLocaleInPath (the language switch)', () => {
  it('keeps the page', () => {
    expect(swapLocaleInPath('/en/careers', 'ar')).toBe('/ar/careers');
    expect(swapLocaleInPath('/ar/careers/teacher-1', 'en')).toBe('/en/careers/teacher-1');
    expect(swapLocaleInPath('/careers', 'ar')).toBe('/ar/careers');
  });
});

/** Every key path of a message tree; a plural message counts as one key (its forms checked below). */
function keys(tree: MessageTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' || typeof v.other === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

function plurals(tree: MessageTree, prefix = ''): Array<[string, MessageTree]> {
  return Object.entries(tree).flatMap(([k, v]): Array<[string, MessageTree]> =>
    typeof v === 'string' ? [] : typeof v.other === 'string' ? [[`${prefix}${k}`, v]] : plurals(v, `${prefix}${k}.`),
  );
}

const MESSAGE_SETS: Record<string, Record<'en' | 'ar', MessageTree>> = { shell: SHELL_MESSAGES, careers: CAREERS_MESSAGES };

describe.each(Object.entries(MESSAGE_SETS))('%s messages', (_name, set) => {
  it('have identical keys in English and Arabic', () => {
    expect(keys(set.ar).sort()).toEqual(keys(set.en).sort());
  });

  it('have no empty message', () => {
    for (const locale of LOCALES) {
      const empty = keys(set[locale]).filter((k) => {
        const v = k.split('.').reduce<string | MessageTree>((n, part) => (n as MessageTree)[part]!, set[locale]);
        return typeof v === 'string' && v.trim() === '';
      });
      expect(empty, locale).toEqual([]);
    }
  });

  it('plural messages: English one/other, Arabic all six forms', () => {
    for (const [path, forms] of plurals(set.en)) expect({ path, forms: Object.keys(forms).sort() }).toEqual({ path, forms: ['one', 'other'] });
    for (const [path, forms] of plurals(set.ar)) {
      expect({ path, forms: Object.keys(forms).sort() }).toEqual({ path, forms: ['few', 'many', 'one', 'other', 'two', 'zero'] });
    }
  });
});

describe('createTranslator', () => {
  it('fills values and shows a missing key as itself', () => {
    const t = createTranslator({ a: { b: 'Hello {name}' } }, 'en');
    expect(t('a.b', { name: 'Sara' })).toBe('Hello Sara');
    expect(t('a.missing')).toBe('a.missing');
  });

  it('picks the plural form by the language’s rules', () => {
    const en = createTranslator(CAREERS_MESSAGES.en, 'en');
    expect(en('careers.openPositions', { count: 0 })).toBe('0 open positions');
    expect(en('careers.openPositions', { count: 1 })).toBe('1 open position');
    expect(en('careers.openPositions', { count: 7 })).toBe('7 open positions');
    const ar = createTranslator(CAREERS_MESSAGES.ar, 'ar');
    expect(ar('careers.openPositions', { count: 0 })).toBe('لا توجد وظائف متاحة');
    expect(ar('careers.openPositions', { count: 1 })).toBe('وظيفة واحدة متاحة');
    expect(ar('careers.openPositions', { count: 2 })).toBe('وظيفتان متاحتان');
    expect(ar('careers.openPositions', { count: 3 })).toBe('3 وظائف متاحة');
    expect(ar('careers.openPositions', { count: 11 })).toBe('11 وظيفة متاحة');
    expect(ar('careers.openPositions', { count: 100 })).toBe('100 وظيفة متاحة');
  });
});
