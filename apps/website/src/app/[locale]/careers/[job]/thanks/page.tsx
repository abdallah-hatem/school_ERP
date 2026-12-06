import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { indexingOff } from '@/shared/lib/seo';
import { careersTranslator, jobByPublicId, resolveJobRoute, thanksPath, ThanksPage } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = { params: Promise<{ locale: string; job: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const school = await getSchoolProfile(await requestVisitorIp());
  const t = careersTranslator(locale);
  return { title: t('careers.thanks.metaTitle', { school: school.name[locale] }), robots: { index: false, follow: !indexingOff(process.env) } };
}

/**
 * `/<lang>/careers/<publicId>-<slug>/thanks` — the confirmation after a submission (T18). It holds
 * nothing about the applicant, so it is the same page for anyone; with the job's title while the
 * ERP still answers the job, without it after.
 */
export default async function ThanksRoute({ params }: Props) {
  const { locale, job: segment } = await params;
  if (!isLocale(locale)) notFound();
  const found = await resolveJobRoute(locale, segment, jobByPublicId, thanksPath);
  if (found.kind === 'redirect') permanentRedirect(found.to);
  return <ThanksPage job={found.kind === 'ok' ? found.job : null} locale={locale} />;
}
