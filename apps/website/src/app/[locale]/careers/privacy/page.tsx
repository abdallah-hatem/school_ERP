import { notFound, permanentRedirect } from 'next/navigation';
import { privacyPath } from '@/modules/careers';
import { isLocale } from '@/shared/i18n';

/**
 * `/<lang>/careers/privacy` — the address the spec first gave the notice: a permanent redirect
 * (308) to `/<lang>/privacy`, so a link made from the spec still lands. (No job has "privacy" for an
 * address: a public id is eight letters and digits followed by a dash.)
 */
export default async function CareersPrivacyRedirect({ params }: { params: Promise<{ locale: string }> }): Promise<never> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  permanentRedirect(privacyPath(locale));
}
