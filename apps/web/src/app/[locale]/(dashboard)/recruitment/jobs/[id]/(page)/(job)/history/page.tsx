import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { jobsMetadata, type SearchParamsRecord } from '@/modules/recruitment';
// Server-only screen: kept out of the module's index, which client components import.
import { JobHistoryScreen } from '@/modules/recruitment/history-screen';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** A job's History tab: who created, edited, published, closed and archived it. */
export default async function JobHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<SearchParamsRecord>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJobHistory');
  return <JobHistoryScreen locale={locale} id={id} searchParams={query} />;
}
