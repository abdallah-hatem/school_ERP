import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { JobDetailsScreen, jobsMetadata } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** A job's Details tab: everything the job says, read only. */
export default async function JobDetailsPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJobDetails');
  return <JobDetailsScreen locale={locale} id={id} />;
}
