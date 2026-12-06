import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { pageAlternates, robotsMeta } from '@/shared/lib/seo';
import {
  CareersListPage,
  careersTranslator,
  listPageRedirect,
  listPath,
  openJobsPage,
  parsePageParam,
  schoolToday,
} from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const page = parsePageParam((await searchParams).page) ?? 1;
  const school = await getSchoolProfile(await requestVisitorIp());
  const t = careersTranslator(locale);
  const alternates = pageAlternates(process.env, locale, school.defaultLanguage, (l) => listPath(l, page));
  const robots = robotsMeta(process.env);
  return {
    title: t('careers.metaTitle', { school: school.name[locale] }),
    description: t('careers.metaDescription', { school: school.name[locale] }),
    ...(alternates ? { alternates } : {}),
    ...(robots ? { robots } : {}),
  };
}

/** `/<lang>/careers[?page=N]` — the open jobs, paged by the ERP. */
export default async function CareersRoute({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const page = parsePageParam((await searchParams).page);
  // Junk in `?page=` never reaches the ERP or its cache: the first page instead.
  if (page === null) redirect(listPath(locale));
  const [school, jobs] = await Promise.all([getSchoolProfile(await requestVisitorIp()), openJobsPage(page)]);
  // Past the last page (the list got shorter since the link was made): the last page.
  const last = listPageRedirect(locale, page, jobs);
  if (last) redirect(last);
  return <CareersListPage locale={locale} school={school} jobs={jobs} today={schoolToday(new Date())} />;
}
