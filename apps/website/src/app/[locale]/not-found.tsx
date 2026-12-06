import Link from 'next/link';
import { headers } from 'next/headers';
import { LOCALE_HEADER } from '@/shared/lib/request-locale';
import { PRIMARY_BUTTON, StatusPage } from '@/shared/components/status-page';
import { FALLBACK_LOCALE, HOME_SECTION, isLocale, shellTranslator } from '@/shared/i18n';

/**
 * A wrong address under `/<lang>/…` (the catch-all `[...missing]` sends every unmatched path here),
 * in the address's language (the proxy hands it over: a not-found page gets no params), with a real
 * 404 status, inside the header and footer.
 */
export default async function LocaleNotFound() {
  const fromProxy = (await headers()).get(LOCALE_HEADER) ?? '';
  const locale = isLocale(fromProxy) ? fromProxy : FALLBACK_LOCALE;
  const t = shellTranslator(locale);
  return (
    <StatusPage
      testId="not-found"
      eyebrow="404"
      title={t('notFound.title')}
      body={t('notFound.body')}
      action={
        <Link href={`/${locale}/${HOME_SECTION}`} className={PRIMARY_BUTTON}>
          {t('notFound.action')}
        </Link>
      }
    />
  );
}
