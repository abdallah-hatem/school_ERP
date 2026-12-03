import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { EditJobScreen, jobsMetadata } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/** Edit job (plan T10). A job outside the viewer's scope is the not-found page (§2). */
export default async function EditJobPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJobEdit');
  return <EditJobScreen locale={locale} id={id} />;
}
