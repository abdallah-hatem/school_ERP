import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { JobApplicationsScreen, jobsMetadata, type SearchParamsRecord } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** A job's Applications tab: `?stage&search&page` filter its applications (API-side). */
export default async function JobApplicationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<SearchParamsRecord>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJob');
  return <JobApplicationsScreen locale={locale} id={id} searchParams={query} />;
}
