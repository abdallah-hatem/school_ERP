import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { ApplicationScreen, jobsMetadata } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** An application: the applicant, the answers, the stage and its actions, notes and ratings. */
export default async function ApplicationPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentApplication');
  return <ApplicationScreen locale={locale} id={id} />;
}
