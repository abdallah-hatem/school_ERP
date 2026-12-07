import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { NONCE_HEADER } from '@/lib/security/security-headers';
import { pageAlternates, publicBaseUrl, robotsMeta } from '@/shared/lib/seo';
import {
  careersTranslator,
  isClosed,
  JobPage,
  jobByPublicId,
  jobPath,
  jobPostingJsonLd,
  plainTextSummary,
  resolveJobRoute,
  schoolToday,
  serializeJsonLd,
  textIn,
} from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = { params: Promise<{ locale: string; job: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, job: segment } = await params;
  if (!isLocale(locale)) return {};
  const found = await resolveJobRoute(locale, segment, jobByPublicId);
  if (found.kind === 'not-found') return { robots: { index: false } };
  const { job } = found;
  const school = await getSchoolProfile(await requestVisitorIp());
  const t = careersTranslator(locale);
  const alternates = pageAlternates(process.env, locale, school.defaultLanguage, (l) => jobPath(l, job));
  const robots = robotsMeta(process.env, { closed: isClosed(job) });
  const description = plainTextSummary(textIn(job.description, locale)?.text ?? null);
  return {
    title: t('careers.job.metaTitle', {
      job: job.title[locale],
      school: school.name[locale],
    }),
    ...(description ? { description } : {}),
    ...(alternates ? { alternates } : {}),
    ...(robots ? { robots } : {}),
  };
}

/**
 * `/<lang>/careers/<publicId>-<slug>` — one job. The slug is cosmetic: a wrong or missing one
 * redirects (308) to the job's own address. Unknown, draft, archived or closed over 30 days → the
 * job's not-found page (404).
 */
export default async function JobRoute({ params }: Props) {
  const { locale, job: segment } = await params;
  if (!isLocale(locale)) notFound();
  const found = await resolveJobRoute(locale, segment, jobByPublicId);
  if (found.kind === 'not-found') notFound();
  if (found.kind === 'redirect') permanentRedirect(found.to);
  const { job } = found;

  const school = await getSchoolProfile(await requestVisitorIp());
  const data = jobPostingJsonLd({
    job,
    locale,
    school,
    base: publicBaseUrl(process.env),
  });
  // A data block runs no script, but it carries the nonce like every <script> in the page.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const jsonLd = data ? (
    <script
      type="application/ld+json"
      nonce={nonce}
      data-testid="job-posting-jsonld"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  ) : null;
  return <JobPage job={job} locale={locale} today={schoolToday(new Date())} jsonLd={jsonLd} />;
}
