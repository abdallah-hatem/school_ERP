import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { jobsMetadata, type SearchParamsRecord } from '@/modules/recruitment';
// Server-only screen: kept out of the module's index, which client components import.
import { ApplicationHistoryScreen } from '@/modules/recruitment/history-screen';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** An application's History tab: every move, note, rating and CV opening, under its reference. */
export default async function ApplicationHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<SearchParamsRecord>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentApplicationHistory');
  return <ApplicationHistoryScreen locale={locale} id={id} searchParams={query} />;
}
