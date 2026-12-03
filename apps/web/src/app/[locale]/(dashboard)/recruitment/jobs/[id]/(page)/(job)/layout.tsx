import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { requireScreen } from '@/core/auth';
import { JobLayout } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

/**
 * A job's page (plan T11): loads the job once and draws the header, its actions and the tabs
 * (Applications, Details, History). The layout stays mounted across the tabs and the list's filters.
 */
export default async function JobRouteLayout({ params, children }: { params: Promise<{ locale: string; id: string }>; children: ReactNode }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentJob');
  return (
    <JobLayout locale={locale} id={id}>
      {children}
    </JobLayout>
  );
}
