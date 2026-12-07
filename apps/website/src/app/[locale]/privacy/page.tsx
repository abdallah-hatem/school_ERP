import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { pageAlternates, robotsMeta } from '@/shared/lib/seo';
import { careersTranslator, PrivacyPage, privacyPath } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const school = await getSchoolProfile(await requestVisitorIp());
  const t = careersTranslator(locale);
  const alternates = pageAlternates(process.env, locale, school.defaultLanguage, privacyPath);
  const robots = robotsMeta(process.env);
  return {
    title: t('careers.privacy.metaTitle', { school: school.name[locale] }),
    description: t('careers.privacy.metaDescription', { school: school.name[locale] }),
    ...(alternates ? { alternates } : {}),
    ...(robots ? { robots } : {}),
  };
}

/**
 * `/<lang>/privacy` — the privacy notice from the ERP's school profile (its current version). The
 * ERP unavailable with no recent profile: the proxy answers 503 before this renders; a profile that
 * goes stale between the two throws, and the error page says "careers unavailable".
 */
export default async function PrivacyRoute({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const school = await getSchoolProfile(await requestVisitorIp());
  return <PrivacyPage locale={locale} school={school} />;
}
