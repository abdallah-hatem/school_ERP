import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { requireScreen } from '@/core/auth';
import { ApplicationLayout } from '@/modules/recruitment';
import { isLocale } from '@/shared/lib/i18n';

/**
 * An application's page (plan T11): loads it once and draws the header and the tabs (Application,
 * History). One's own application, or one outside the viewer's scope, is the not-found page.
 */
export default async function ApplicationRouteLayout({ params, children }: { params: Promise<{ locale: string; id: string }>; children: ReactNode }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  // R6: a page the viewer's roles can't open is the not-found screen.
  await requireScreen('recruitmentApplication');
  return (
    <ApplicationLayout locale={locale} id={id}>
      {children}
    </ApplicationLayout>
  );
}
