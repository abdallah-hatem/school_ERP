import type { SchoolProfile } from '@/lib/school-profile';
import { shellTranslator, type Locale } from '@/shared/i18n';

/**
 * Design A1's footer: deep navy with the burgundy rule on top, the school's name and the rights
 * line. The address, phone and the privacy notice link come with the ERP's school profile (T16) and
 * the privacy page (T19).
 */
export function SiteFooter({ locale, school }: { locale: Locale; school: SchoolProfile }) {
  const t = shellTranslator(locale);
  const name = school.name[locale];
  return (
    <footer className="site-footer mt-6 text-sm">
      <div className="site-wrap flex flex-wrap items-center gap-6 py-7 max-md:flex-col max-md:items-start max-md:gap-1.5">
        <span className="font-display text-lg font-semibold text-on-primary">{name}</span>
        <span className="flex-1 max-md:hidden" />
        <span>{t('footer.rights', { year: new Date().getFullYear(), school: name })}</span>
      </div>
    </footer>
  );
}
