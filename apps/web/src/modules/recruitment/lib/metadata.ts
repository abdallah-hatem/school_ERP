import ar from '@school-erp/shared/locales/ar/recruitment.json';
import en from '@school-erp/shared/locales/en/recruitment.json';
import type { Metadata } from 'next';
import { titleTemplateFor } from '@/core/settings';
import { getSchoolBranding } from '@/core/settings/get-branding';
import { isLocale } from '@/shared/lib/i18n';

/**
 * The recruitment pages' `generateMetadata`: "Jobs · <school name>" as the tab title (the sidebar
 * entry, and with it `sectionMetadata`'s key, comes with T14).
 */
export async function jobsMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const { template } = titleTemplateFor(await getSchoolBranding(), locale);
  return { title: { absolute: template.replace('%s', (locale === 'ar' ? ar : en).jobs.title) } };
}
