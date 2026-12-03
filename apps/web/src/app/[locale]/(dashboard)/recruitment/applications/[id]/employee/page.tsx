import { notFound } from 'next/navigation';
import { requireScreen } from '@/core/auth';
import { NewEmployeeSignedContract } from '@/modules/hr/contracts';
import { ApplicationEmployeeScreen, jobsMetadata } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

export const generateMetadata = jobsMetadata;

/**
 * Create employee record from a hired application (plan T12): HR's Add employee form, pre-filled,
 * saved through recruitment's endpoint (the employee and the link together), then back to the
 * application.
 */
export default async function ApplicationEmployeePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentApplicationEmployee');
  // The optional signed contract, as on HR's own Add employee page: the contracts module's part.
  return <ApplicationEmployeeScreen locale={locale} id={id} contractExtra={<NewEmployeeSignedContract />} />;
}
