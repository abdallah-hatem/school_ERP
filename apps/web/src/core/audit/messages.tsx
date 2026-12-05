import ar from '@school-erp/shared/locales/ar/audit.json';
import en from '@school-erp/shared/locales/en/audit.json';
import arPermissions from '@school-erp/shared/locales/ar/permissions.json';
import enPermissions from '@school-erp/shared/locales/en/permissions.json';
import arRecruitment from '@school-erp/shared/locales/ar/recruitment.json';
import enRecruitment from '@school-erp/shared/locales/en/recruitment.json';
import type { ReactNode } from 'react';
import type { Locale, MessageTree } from '@/shared/lib/i18n';
import { I18nProvider } from '@/shared/providers/i18n-provider';

/**
 * Recruitment's coded values an entry may hold (stages, statuses, reasons, an interview round's
 * result) — not the whole namespace.
 */
function recruitmentValues(r: typeof enRecruitment): MessageTree {
  const { stage, jobStatus, closedHow, rejectionReason, deletionReason } = r;
  const application = { rounds: { result: r.application.rounds.result } };
  return { stage, jobStatus, closedHow, rejectionReason, deletionReason, application } as unknown as MessageTree;
}

const MESSAGES: Record<Locale, MessageTree> = {
  en: {
    audit: en as unknown as MessageTree,
    permissions: enPermissions as unknown as MessageTree,
    recruitment: recruitmentValues(enRecruitment),
  },
  ar: {
    audit: ar as unknown as MessageTree,
    permissions: arPermissions as unknown as MessageTree,
    recruitment: recruitmentValues(arRecruitment),
  },
};

/**
 * The `audit` namespace: action sentences, field labels and the timeline's copy (D5) — plus
 * `permissions`, whose names and scopes a role's change lines read, and recruitment's stage, status
 * and reason labels (an application's or a job's entries).
 */
export function auditMessages(locale: Locale): MessageTree {
  return MESSAGES[locale];
}

/** Wraps an activity screen (or a record's History tab) so `t('audit.…')` resolves. */
export function AuditI18n({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <I18nProvider messages={auditMessages(locale)}>{children}</I18nProvider>;
}
