import { headers } from 'next/headers';
import { LOCALE_HEADER } from '@/shared/lib/request-locale';
import { JobNotFoundPage } from '@/modules/careers';
import { FALLBACK_LOCALE, isLocale } from '@/shared/i18n';

/** A job the ERP doesn't answer: the job's not-found page, in the address's language (from the proxy), status 404. */
export default async function JobNotFound() {
  const fromProxy = (await headers()).get(LOCALE_HEADER) ?? '';
  return <JobNotFoundPage locale={isLocale(fromProxy) ? fromProxy : FALLBACK_LOCALE} />;
}
