import { InterviewRoundResult, type InterviewRound, type InterviewRoundSummary, type InterviewTypeRef } from '@school-erp/shared';
import { formatDateTime } from '@/shared/lib/format';
import { localName } from '@/shared/lib/i18n';
import type { StatusTone } from '@/shared/components/ui/status-pill';
import { schoolDateTimeOf } from './school-time';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A round's type in the page's language; a round brought over from the old single interview has none: "Interview". */
export function roundTypeName(type: Pick<InterviewTypeRef, 'nameEn' | 'nameAr'> | null, t: Translate, locale: 'en' | 'ar'): string {
  if (!type) return t('recruitment.application.rounds.untyped');
  return localName(type, locale) || type.nameEn || type.nameAr;
}

/** A result's pill: done well, not, missed, or still to come. */
const RESULT_TONE: Record<InterviewRoundResult, StatusTone> = {
  SCHEDULED: 'info',
  PASSED: 'success',
  NOT_PASSED: 'danger',
  NO_SHOW: 'warning',
};

/**
 * A round's pill (cold review, 2026-12-05). A result shows as itself. A round still Scheduled shows
 * "Scheduled" (blue, still to come) only while the application is at Interview and its time hasn't
 * passed; once the time has passed, or the application has left Interview (a round brought over from
 * the old single interview, say), it reads "No result recorded" in neutral grey — history, not a
 * promise. A cancelled round is "Cancelled".
 */
export function roundStatus(
  round: Pick<InterviewRound, 'result' | 'scheduledAt' | 'cancelled'>,
  atInterview: boolean,
  now: number,
): { key: string; tone: StatusTone } {
  if (round.cancelled) return { key: 'recruitment.application.rounds.cancelled', tone: 'neutral' };
  if (round.result !== InterviewRoundResult.SCHEDULED) {
    return { key: `recruitment.application.rounds.result.${round.result}`, tone: RESULT_TONE[round.result] };
  }
  const passed = round.scheduledAt !== null && new Date(round.scheduledAt).getTime() < now;
  if (!atInterview || passed) return { key: 'recruitment.application.rounds.noResult', tone: 'neutral' };
  return { key: 'recruitment.application.rounds.result.SCHEDULED', tone: RESULT_TONE.SCHEDULED };
}

/**
 * The applications list's line for one at Interview (the API picks the round: the first still
 * Scheduled, else the last with its result): "Round 2 of 3 · Technical, Tue 9 Dec 10:00 AM" — with
 * the year when it isn't this year on the school's clock — or "Round 3 of 3 · Principal · Passed".
 * Null: no round yet.
 */
export function roundLine(
  round: InterviewRoundSummary | null,
  t: Translate,
  locale: 'en' | 'ar',
  now: Date = new Date(),
): string | null {
  if (!round) return null;
  const values = { number: round.number, of: round.of, type: roundTypeName(round.type, t, locale) };
  if (round.result !== InterviewRoundResult.SCHEDULED) {
    return t('recruitment.application.rounds.line.result', { ...values, result: t(`recruitment.application.rounds.result.${round.result}`) });
  }
  if (!round.scheduledAt) return t('recruitment.application.rounds.line.noDate', values);
  const year = schoolDateTimeOf(round.scheduledAt).date.slice(0, 4) !== schoolDateTimeOf(now.toISOString()).date.slice(0, 4);
  return t('recruitment.application.rounds.line.when', { ...values, when: formatDateTime(round.scheduledAt, locale, { weekday: true, year }) });
}
