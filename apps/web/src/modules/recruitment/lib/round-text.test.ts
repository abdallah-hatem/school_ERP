import { InterviewRoundResult as R, type InterviewRoundSummary } from '@school-erp/shared';
import { describe, expect, it } from 'vitest';
import ar from '@school-erp/shared/locales/ar/recruitment.json';
import en from '@school-erp/shared/locales/en/recruitment.json';
import { createTranslator, type Locale, type MessageTree } from '@/shared/lib/i18n';
import { roundLine, roundStatus } from './round-text';

/* The rounds' words (owner, 2026-12-05; cold review): the list line and a round's pill. */

function t(locale: Locale) {
  return createTranslator({ recruitment: locale === 'ar' ? ar : en } as unknown as MessageTree, locale);
}

const TECH = { id: 't2', nameEn: 'Technical', nameAr: 'فنية', isActive: true };
const summary = (over: Partial<InterviewRoundSummary> = {}): InterviewRoundSummary => ({
  number: 2,
  of: 3,
  type: TECH,
  scheduledAt: '2026-12-09T08:00:00.000Z',
  result: R.SCHEDULED,
  ...over,
});
const NOW = new Date('2026-12-05T10:00:00.000Z');

describe('roundLine — the applications list line', () => {
  it('a Scheduled round this year: number, type, weekday, day and time — no year', () => {
    expect(roundLine(summary(), t('en'), 'en', NOW)).toMatch(/^Round 2 of 3 · Technical, Wed,? 9 Dec, 10:00\sAM$/u);
  });

  it('a round in another year on the school clock shows the year', () => {
    const line = roundLine(summary({ scheduledAt: '2027-01-14T08:00:00.000Z' }), t('en'), 'en', NOW)!;
    expect(line).toContain('2027');
    expect(roundLine(summary(), t('en'), 'en', NOW)).not.toContain('2026');
  });

  it('a result instead of the time; no date; no round', () => {
    expect(roundLine(summary({ result: R.PASSED }), t('en'), 'en', NOW)).toBe('Round 2 of 3 · Technical · Passed');
    expect(roundLine(summary({ scheduledAt: null, type: null }), t('en'), 'en', NOW)).toBe('Round 2 of 3 · Interview');
    expect(roundLine(null, t('en'), 'en', NOW)).toBeNull();
  });

  it('Arabic: the type in Arabic', () => {
    expect(roundLine(summary(), t('ar'), 'ar', NOW)).toContain('فنية');
  });
});

describe('roundStatus — a round\'s pill', () => {
  const future = { result: R.SCHEDULED, scheduledAt: '2026-12-09T08:00:00.000Z', cancelled: null };
  const now = NOW.getTime();

  it('Scheduled (blue) only at Interview with its time still ahead', () => {
    expect(roundStatus(future, true, now)).toEqual({ key: 'recruitment.application.rounds.result.SCHEDULED', tone: 'info' });
  });

  it('No result recorded (grey) once the time has passed, or the application has left Interview', () => {
    const noResult = { key: 'recruitment.application.rounds.noResult', tone: 'neutral' };
    expect(roundStatus({ ...future, scheduledAt: '2026-12-01T08:00:00.000Z' }, true, now)).toEqual(noResult);
    expect(roundStatus(future, false, now)).toEqual(noResult);
    // A round brought over from the old interview with no date, on an application past Interview.
    expect(roundStatus({ ...future, scheduledAt: null }, false, now)).toEqual(noResult);
  });

  it('a result shows as itself anywhere; a cancelled round is Cancelled', () => {
    expect(roundStatus({ ...future, result: R.PASSED }, false, now)).toEqual({ key: 'recruitment.application.rounds.result.PASSED', tone: 'success' });
    expect(roundStatus({ ...future, cancelled: { by: 'Mona', at: '2026-12-02T08:00:00.000Z' } }, true, now)).toEqual({
      key: 'recruitment.application.rounds.cancelled',
      tone: 'neutral',
    });
  });

  it('every key it gives exists in both languages', () => {
    for (const locale of ['en', 'ar'] as const) {
      expect(t(locale)('recruitment.application.rounds.noResult')).not.toBe('recruitment.application.rounds.noResult');
    }
  });
});
