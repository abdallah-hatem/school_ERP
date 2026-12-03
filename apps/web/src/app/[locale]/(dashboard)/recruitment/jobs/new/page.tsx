import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { jobsMetadata, NewJobScreen } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** New job (plan T10): saved as a draft, or published. */
export default async function NewJobPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJobNew');
  return <NewJobScreen locale={locale} />;
}
