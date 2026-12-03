import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requestVisitorIp } from '@/lib/request-visitor';
import { getSchoolProfile } from '@/lib/school-profile';
import { CareersPlaceholderPage, careersTranslator } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const school = await getSchoolProfile(await requestVisitorIp());
  return { title: careersTranslator(locale)('careers.metaTitle', { school: school.name[locale] }) };
}

/** `/<lang>/careers` — the careers list (a placeholder until T17). */
export default async function CareersRoute({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <CareersPlaceholderPage locale={locale} />;
}
