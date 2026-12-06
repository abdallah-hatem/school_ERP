import Link from 'next/link';
import type { SchoolProfile } from '@/lib/erp/school-profile';
import { privacyPath, shellTranslator, type Locale } from '@/shared/i18n';

/**
 * Design A1's footer: deep navy with the burgundy rule on top — the school's name, its address (when
 * Settings → School has one), the privacy notice link and the rights line. No phone: the school
 * profile has none.
 *
 * `school` null (the ERP unavailable and no recent profile): only "Careers" — no name, no address,
 * and no privacy link, as that page needs the profile too.
 */
export function SiteFooter({ locale, school }: { locale: Locale; school: SchoolProfile | null }) {
  const t = shellTranslator(locale);
  const name = school ? school.name[locale] : null;
  const address = school?.address[locale] ?? null;
  return (
    <footer className="site-footer mt-6 text-sm" data-testid="site-footer">
      <div className="site-wrap flex flex-wrap items-center gap-x-6 gap-y-2 py-7 max-md:flex-col max-md:items-start max-md:gap-1.5">
        <span className="font-display text-lg font-semibold text-on-primary">{name ?? t('site.careers')}</span>
        {address ? <span className="[overflow-wrap:anywhere]">{address}</span> : null}
        <span className="flex-1 max-md:hidden" />
        {name ? (
          <>
            <Link
              href={privacyPath(locale)}
              prefetch={false}
              data-testid="footer-privacy"
              className="inline-flex min-h-10 items-center text-footer-foreground underline-offset-4 hover:text-on-primary hover:underline"
            >
              {t('footer.privacy')}
            </Link>
            <span>{t('footer.rights', { year: new Date().getFullYear(), school: name })}</span>
          </>
        ) : null}
      </div>
    </footer>
  );
}
