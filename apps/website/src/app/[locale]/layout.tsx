import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfileOrNull } from '@/lib/erp/school-profile';
import { robotsMeta } from '@/shared/lib/seo';
import { SiteFooter } from '@/shared/components/site-footer';
import { SiteHeader } from '@/shared/components/site-header';
import { COLOR_TOKENS } from '@/shared/design/tokens';
import { fontVariables } from '@/shared/design/fonts';
import { dirFor, isLocale, shellTranslator } from '@/shared/i18n';
import '../globals.css';

/** The browser's toolbar: A1's navy (light theme only). */
export const viewport: Viewport = { themeColor: COLOR_TOKENS.primary, colorScheme: 'light' };

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const school = await getSchoolProfileOrNull(await requestVisitorIp());
  // Dev and testing (`WEBSITE_NOINDEX=1`): every page noindex, the not-found and error pages included.
  const robots = robotsMeta(process.env);
  return { title: school ? school.name[locale] : shellTranslator(locale)('site.careers'), ...(robots ? { robots } : {}) };
}

/**
 * The root layout of every page: `lang` and `dir` from the address (en | ar), A1's fonts, the header
 * with the school's name and logo, and the footer. The ERP unavailable with no recent profile (the
 * proxy normally answers 503 before this renders; a profile can still go stale in between): a
 * neutral header and footer, never a 500 from the layout, and the page shows "careers unavailable".
 * Every page renders per request (`connection()`):
 * the CSP nonce is per response, and a prerendered page would carry none (its scripts blocked).
 */
export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  await connection();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const school = await getSchoolProfileOrNull(await requestVisitorIp());
  const t = shellTranslator(locale);

  return (
    <html lang={locale} dir={dirFor(locale)} className={fontVariables}>
      <body className="flex min-h-dvh flex-col bg-background font-sans text-base leading-[1.55] text-foreground">
        <a
          href="#main"
          className="sr-only rounded-sm bg-card px-4 py-2 font-semibold text-foreground focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50"
        >
          {t('site.skipToContent')}
        </a>
        <SiteHeader locale={locale} school={school} />
        <div className="flex-1">{children}</div>
        <SiteFooter locale={locale} school={school} />
      </body>
    </html>
  );
}
