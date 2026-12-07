import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { indexingOff } from '@/shared/lib/seo';
import { applyPath, ApplyPage, careersTranslator, jobByPublicId, resolveJobRoute } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = { params: Promise<{ locale: string; job: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, job: segment } = await params;
  if (!isLocale(locale)) return {};
  const found = await resolveJobRoute(locale, segment, jobByPublicId, applyPath);
  // A form is never a search result: noindex, its links still followed outside dev and testing.
  const robots = { index: false, follow: !indexingOff(process.env) };
  if (found.kind === 'not-found') return { robots };
  const school = await getSchoolProfile(await requestVisitorIp());
  const t = careersTranslator(locale);
  return { title: t('careers.apply.metaTitle', { job: found.job.title[locale], school: school.name[locale] }), robots };
}

/**
 * `/<lang>/careers/<publicId>-<slug>/apply` — the application form (T18). A wrong or missing slug
 * redirects (308) to the job's own apply address; a job the ERP doesn't answer is the job's
 * not-found page (404); a closed one says so, without the form.
 */
export default async function ApplyRoute({ params }: Props) {
  const { locale, job: segment } = await params;
  if (!isLocale(locale)) notFound();
  const found = await resolveJobRoute(locale, segment, jobByPublicId, applyPath);
  if (found.kind === 'not-found') notFound();
  if (found.kind === 'redirect') permanentRedirect(found.to);
  const school = await getSchoolProfile(await requestVisitorIp());
  return <ApplyPage job={found.job} locale={locale} school={school} />;
}
