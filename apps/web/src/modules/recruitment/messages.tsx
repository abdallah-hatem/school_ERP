import arErrors from '@school-erp/shared/locales/ar/errors.json';
import ar from '@school-erp/shared/locales/ar/recruitment.json';
import enErrors from '@school-erp/shared/locales/en/errors.json';
import en from '@school-erp/shared/locales/en/recruitment.json';
import type { ReactNode } from 'react';
import type { Locale, MessageTree } from '@/shared/lib/i18n';
import { I18nProvider } from '@/shared/providers/i18n-provider';

const MESSAGES: Record<Locale, MessageTree> = {
  en: { recruitment: en, errors: enErrors },
  ar: { recruitment: ar, errors: arErrors },
};

/** The `recruitment` namespace plus the shared `errors` (API codes → their translated message). */
export function recruitmentMessages(locale: Locale): MessageTree {
  return MESSAGES[locale];
}

/** Wraps a recruitment screen so `t('recruitment.…')` and `t('errors.…')` resolve. */
export function RecruitmentI18n({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <I18nProvider messages={recruitmentMessages(locale)}>{children}</I18nProvider>;
}
