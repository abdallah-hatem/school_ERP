import { describe, expect, it } from 'vitest';
import { daysUntil, endOfSchoolDay, formatDay, formatInstant, formatInstantDay, schoolToday } from './dates';
import { aJob } from './fixtures.test-util';
import {
  applyPath,
  deadlineState,
  isClosed,
  isNewJob,
  jobPath,
  jobStageNames,
  listPath,
  pageCount,
  parseJobSegment,
  parsePageParam,
  textIn,
} from './jobs';

/*
 * What the careers pages show (plan T17): addresses, the text's language, the deadline, "New", the
 * closed state, paging, and the school's date format (12-hour times, Cairo clock).
 */

describe('addresses', () => {
  it('list, job and apply paths', () => {
    expect(listPath('en')).toBe('/en/careers');
    expect(listPath('ar', 1)).toBe('/ar/careers');
    expect(listPath('ar', 3)).toBe('/ar/careers?page=3');
    expect(jobPath('en', aJob())).toBe('/en/careers/ab12cd34-maths-teacher');
    expect(applyPath('ar', aJob())).toBe('/ar/careers/ab12cd34-maths-teacher/apply');
  });

  it('parseJobSegment reads the public id and the (cosmetic) slug, refuses anything else', () => {
    expect(parseJobSegment('ab12cd34-maths-teacher')).toEqual({ publicId: 'ab12cd34', slug: 'maths-teacher' });
    expect(parseJobSegment('ab12cd34')).toEqual({ publicId: 'ab12cd34', slug: null });
    expect(parseJobSegment('ab12cd34-')).toEqual({ publicId: 'ab12cd34', slug: '' });
    // Any case is read (the route then redirects to the lowercase address).
    expect(parseJobSegment('AB12CD34-Maths')).toEqual({ publicId: 'AB12CD34', slug: 'Maths' });
    for (const bad of ['privacy', 'ab12cd3-x', 'ab12cd345', 'ab12cd34_x', '../etc', 'ab12cd34-<x>']) {
      expect(parseJobSegment(bad), bad).toBeNull();
    }
  });

  it('parsePageParam: 1 by default, a page number, or null for junk', () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam('2')).toBe(2);
    expect(parsePageParam('1000')).toBe(1000);
    for (const bad of ['0', '-1', '1.5', 'abc', '01', '1001', '99999', ''] as const) expect(parsePageParam(bad), bad).toBeNull();
    expect(parsePageParam(['1', '2'])).toBeNull();
  });

  it('pageCount', () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(20, 20)).toBe(1);
    expect(pageCount(21, 20)).toBe(2);
  });
});

describe('textIn (a text in the page’s language, else the other one, marked)', () => {
  it('picks the page’s language first', () => {
    expect(textIn({ en: 'English', ar: 'عربي' }, 'ar')).toEqual({ text: 'عربي', lang: 'ar', fallback: false });
  });

  it('falls back to the other language, marked so it gets its own lang and dir', () => {
    expect(textIn({ en: 'English only', ar: null }, 'ar')).toEqual({ text: 'English only', lang: 'en', fallback: true });
    expect(textIn({ en: '  ', ar: 'عربي فقط' }, 'en')).toEqual({ text: 'عربي فقط', lang: 'ar', fallback: true });
  });

  it('null when neither has it', () => {
    expect(textIn({ en: null, ar: '' }, 'en')).toBeNull();
  });
});

describe('the deadline and "New"', () => {
  it('days left, the last day as 0, "soon" at 7 or fewer', () => {
    expect(deadlineState(aJob({ deadline: '2026-12-20' }), '2026-12-03')).toEqual({ kind: 'left', days: 17, soon: false });
    expect(deadlineState(aJob({ deadline: '2026-12-10' }), '2026-12-03')).toEqual({ kind: 'left', days: 7, soon: true });
    expect(deadlineState(aJob({ deadline: '2026-12-03' }), '2026-12-03')).toEqual({ kind: 'left', days: 0, soon: true });
    expect(deadlineState(aJob({ deadline: null }), '2026-12-03')).toEqual({ kind: 'none' });
  });

  it('"New" for the week after publishing, on the school clock', () => {
    // Published 1 Dec 08:00 UTC = 1 Dec in Cairo.
    expect(isNewJob(aJob(), '2026-12-01')).toBe(true);
    expect(isNewJob(aJob(), '2026-12-07')).toBe(true);
    expect(isNewJob(aJob(), '2026-12-08')).toBe(false);
    // 30 Nov 23:30 UTC is already 1 Dec in Cairo.
    expect(isNewJob(aJob({ publishedAt: '2026-11-30T23:30:00.000Z' }), '2026-12-07')).toBe(true);
  });
});

describe('the closed state', () => {
  it('a CLOSED job is closed (its page: noindex, no Apply); an open one is not', () => {
    expect(isClosed(aJob())).toBe(false);
    expect(isClosed(aJob({ status: 'CLOSED', closedAt: '2026-12-03T14:07:00.000Z' }))).toBe(true);
  });

  it('says when it closed with a 12-hour time on the school clock (a no-break space before the period)', () => {
    expect(formatInstant('2026-12-03T14:07:00.000Z', 'en')).toBe('3 Dec 2026, 4:07\u00a0PM');
    expect(formatInstant('2026-12-03T14:07:00.000Z', 'ar')).toBe('3 ديسمبر 2026، 4:07\u00a0م');
  });
});

describe('dates (the school’s format and clock)', () => {
  it('schoolToday is Cairo’s date', () => {
    expect(schoolToday(new Date('2026-12-03T21:59:00Z'))).toBe('2026-12-03');
    expect(schoolToday(new Date('2026-12-03T22:30:00Z'))).toBe('2026-12-04');
  });

  it('daysUntil', () => {
    expect(daysUntil('2026-12-20', '2026-12-03')).toBe(17);
    expect(daysUntil('2027-01-01', '2026-12-31')).toBe(1);
    expect(daysUntil('2026-12-02', '2026-12-03')).toBe(-1);
  });

  it('formatDay in each style, Latin digits in both languages', () => {
    expect(formatDay('2026-12-20', 'en')).toBe('20 Dec 2026');
    expect(formatDay('2026-12-20', 'ar')).toBe('20 ديسمبر 2026');
    expect(formatDay('2026-12-20', 'en', 'dayMonth')).toBe('20 Dec');
    expect(formatDay('2026-12-20', 'en', 'weekday')).toBe('Sunday 20 December 2026');
    expect(formatDay('2026-12-20', 'ar', 'weekday')).toBe('الأحد، 20 ديسمبر 2026');
    expect(formatInstantDay('2026-11-30T23:30:00.000Z', 'en')).toBe('1 Dec 2026');
  });

  it('endOfSchoolDay carries Cairo’s offset for that day', () => {
    expect(endOfSchoolDay('2026-12-20')).toBe('2026-12-20T23:59:59+02:00');
    expect(endOfSchoolDay('2027-07-15')).toBe('2027-07-15T23:59:59+03:00');
  });
});

describe('jobStageNames (owner, 2026-12-05)', () => {
  const prep = { en: 'Preparatory', ar: 'الإعدادية' };

  it('the main stage then the other stages, in the page’s language', () => {
    expect(jobStageNames(aJob({ otherStages: [prep] }), 'en')).toEqual(['Primary', 'Preparatory']);
    expect(jobStageNames(aJob({ otherStages: [prep] }), 'ar')).toEqual(['الابتدائية', 'الإعدادية']);
  });

  it('no main stage: the other stages only; none at all: empty (the whole school)', () => {
    expect(jobStageNames(aJob({ stage: null, otherStages: [prep] }), 'en')).toEqual(['Preparatory']);
    expect(jobStageNames(aJob({ stage: null }), 'en')).toEqual([]);
  });
});
