import { AuditEntityType, type Uuid } from '@school-erp/shared';
import { RecordHistoryScreen } from '@/core/audit/screens';
import { createTranslator, type Locale } from '@/shared/lib/i18n';
import type { SearchParamsRecord } from './lib/list-query';
import { recruitmentMessages } from './messages';

/*
 * Server: the History tabs of a job and of an application (core/audit's record History). The
 * route's layout draws the header; these never read the record. An application's entries are filed
 * under its reference, never the applicant's name.
 */

export function JobHistoryScreen({ locale, id, searchParams }: { locale: Locale; id: Uuid; searchParams: SearchParamsRecord }) {
  const t = createTranslator(recruitmentMessages(locale), locale);
  return (
    <RecordHistoryScreen
      locale={locale}
      entityType={AuditEntityType.RECRUITMENT_JOB}
      entityId={id}
      recordName=""
      description={t('recruitment.jobPage.historyDescription')}
      emptyBody={t('recruitment.jobPage.historyEmpty')}
      basePath={`/${locale}/recruitment/jobs/${id}/history`}
      searchParams={searchParams}
    />
  );
}

export function ApplicationHistoryScreen({ locale, id, searchParams }: { locale: Locale; id: Uuid; searchParams: SearchParamsRecord }) {
  const t = createTranslator(recruitmentMessages(locale), locale);
  return (
    <RecordHistoryScreen
      locale={locale}
      entityType={AuditEntityType.RECRUITMENT_APPLICATION}
      entityId={id}
      recordName=""
      description={t('recruitment.application.historyDescription')}
      emptyBody={t('recruitment.application.historyEmpty')}
      basePath={`/${locale}/recruitment/applications/${id}/history`}
      searchParams={searchParams}
    />
  );
}
