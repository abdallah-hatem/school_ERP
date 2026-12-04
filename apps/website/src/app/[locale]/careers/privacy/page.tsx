import { notFound, permanentRedirect } from 'next/navigation';
import { privacyPath } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * `/<lang>/careers/privacy` — the address the spec first gave the notice: a permanent redirect
 * (308) to `/<lang>/privacy`, its query kept, so a link made from the spec still lands. (No job has
 * "privacy" for an address: a public id is eight letters and digits followed by a dash.)
 */
export default async function CareersPrivacyRedirect({ params, searchParams }: Props): Promise<never> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, v);
  }
  const search = query.toString();
  permanentRedirect(`${privacyPath(locale)}${search ? `?${search}` : ''}`);
}
