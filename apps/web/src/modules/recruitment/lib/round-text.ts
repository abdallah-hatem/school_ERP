import { InterviewRoundResult, type InterviewRoundSummary, type InterviewTypeRef } from '@school-erp/shared';
import { formatDateTime } from '@/shared/lib/format';
import { localName } from '@/shared/lib/i18n';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A round's type in the page's language; a round brought over from the old single interview has none: "Interview". */
export function roundTypeName(type: Pick<InterviewTypeRef, 'nameEn' | 'nameAr'> | null, t: Translate, locale: 'en' | 'ar'): string {
  if (!type) return t('recruitment.application.rounds.untyped');
  return localName(type, locale) || type.nameEn || type.nameAr;
}

/**
 * The applications list's line for one at Interview (the API picks the round: the first still
 * Scheduled, else the last with its result): "Round 2 of 3 · Technical, Tue 9 Dec 10:00 AM", or
 * "Round 3 of 3 · Principal · Passed". Null: no round yet.
 */
export function roundLine(round: InterviewRoundSummary | null, t: Translate, locale: 'en' | 'ar'): string | null {
  if (!round) return null;
  const values = { number: round.number, of: round.of, type: roundTypeName(round.type, t, locale) };
  if (round.result !== InterviewRoundResult.SCHEDULED) {
    return t('recruitment.application.rounds.line.result', { ...values, result: t(`recruitment.application.rounds.result.${round.result}`) });
  }
  if (!round.scheduledAt) return t('recruitment.application.rounds.line.noDate', values);
  return t('recruitment.application.rounds.line.when', { ...values, when: formatDateTime(round.scheduledAt, locale, { weekday: true, year: false }) });
}
