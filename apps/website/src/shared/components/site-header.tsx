import Link from 'next/link';
import type { SchoolProfile } from '@/lib/school-profile';
import { HOME_SECTION, shellTranslator, type Locale } from '@/shared/i18n';
import { LanguageSwitch } from './language-switch';
import { SchoolMark } from './school-mark';

/**
 * Design A1's header: the school's logo (or the line-drawn shield when it has none) and its name,
 * linking to the careers home, and the language switch. A white bar with a hairline under it.
 * Home, about, news and admissions join the bar when the website grows those modules.
 */
export function SiteHeader({ locale, school }: { locale: Locale; school: SchoolProfile }) {
  const t = shellTranslator(locale);
  const name = school.name[locale];
  return (
    <header className="border-b border-line bg-card">
      <div className="site-wrap flex h-[72px] items-center gap-4 max-md:h-[62px]">
        <Link
          href={`/${locale}/${HOME_SECTION}`}
          aria-label={t('site.homeLink', { school: name })}
          className="flex min-w-0 items-center gap-2.5 text-primary no-underline"
        >
          {school.logoUrl ? (
            // The school's logo, served from this origin at a versioned address (T16); no optimiser.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={school.logoUrl} alt={t('site.logoAlt', { school: name })} width={38} height={38} className="size-[38px] object-contain" />
          ) : (
            <SchoolMark className="shrink-0" />
          )}
          <span
            data-testid="school-name"
            className="truncate font-display text-[21px] font-semibold tracking-[-0.005em] text-foreground rtl:text-[23px] rtl:font-bold rtl:tracking-normal"
          >
            {name}
          </span>
        </Link>
        <LanguageSwitch locale={locale} label={t('language.switchTo')} title={t('language.switchLabel')} />
      </div>
    </header>
  );
}
