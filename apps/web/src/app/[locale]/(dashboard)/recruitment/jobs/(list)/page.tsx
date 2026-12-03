import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { JobsScreen, jobsMetadata, type SearchParamsRecord } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** Recruitment → Jobs (plan T10): `?status&stageId&departmentId&search&page&limit` live in the URL. */
export default async function JobsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParamsRecord>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJobs');
  return <JobsScreen locale={locale} searchParams={query} />;
}
