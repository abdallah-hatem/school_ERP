import { formatClockDateTime, SCHOOL_TIME_ZONE } from '@school-erp/shared';
import type { Locale } from '@/shared/i18n';

/*
 * Dates on the careers pages, on the school's clock (`SCHOOL_TIME_ZONE`, Cairo) and in the ERP's
 * date format: `20 Dec 2026` / `20 ديسمبر 2026` — day, month, year, Latin digits in both languages
 * (apps/web `formatDate`). A time is always 12-hour (`4:07 PM` / `4:07 م`, shared
 * `formatClockDateTime`). A deadline is a day (`YYYY-MM-DD`): the job accepts applications until
 * the end of it, school clock (spec → Job post).
 */

const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-GB',
  ar: 'ar-EG-u-nu-latn',
};

/** Today on the school's clock, `YYYY-MM-DD`. */
export function schoolToday(now: Date, timeZone: string = SCHOOL_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Whole days from `today` to `day` (both `YYYY-MM-DD`); 0 = today, negative once past. */
export function daysUntil(day: string, today: string): number {
  const utc = (d: string) => {
    const [y = 0, m = 1, dd = 1] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((utc(day) - utc(today)) / 86_400_000);
}

/** "Closing soon" — the date turns burgundy — at 7 days or fewer (the ERP's list does the same). */
export const DEADLINE_SOON_DAYS = 7;

/** A job is "New" for a week after it was published (school clock). */
export const NEW_FOR_DAYS = 7;

type DayStyle = 'short' | 'long' | 'dayMonth' | 'weekday';

const DAY_OPTIONS: Record<DayStyle, Intl.DateTimeFormatOptions> = {
  /** `20 Dec 2026` — the ERP's date format. */
  short: { day: 'numeric', month: 'short', year: 'numeric' },
  /** `20 December 2026`. */
  long: { day: 'numeric', month: 'long', year: 'numeric' },
  /** `20 Dec` — the list's "Apply by" column (the year is this or next, read from the days left). */
  dayMonth: { day: 'numeric', month: 'short' },
  /** `Sunday 20 December 2026` — the plan's "Apply by Thursday 14 January 2027". */
  weekday: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
};

/** A day (`YYYY-MM-DD`) in the page's language. */
export function formatDay(day: string, locale: Locale, style: DayStyle = 'short'): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    ...DAY_OPTIONS[style],
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .replace(',', '');
}

/** The day an instant falls on, school clock, in the page's language (`publishedAt` → `1 Dec 2026`). */
export function formatInstantDay(at: string, locale: Locale): string {
  return formatDay(schoolToday(new Date(at)), locale);
}

/** An instant with its 12-hour time, school clock: `3 Dec 2026, 4:07 PM` / `3 ديسمبر 2026، 4:07 م`. */
export function formatInstant(at: string, locale: Locale): string {
  return formatClockDateTime(at, locale);
}

/** The month of a day, short (`Dec` / `ديسمبر`), for the deadline's calendar leaf. */
export function formatMonthShort(day: string, locale: Locale): string {
  const [y = 0, m = 1] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * The last moment of a day on the school's clock as an ISO instant with its offset —
 * `2026-12-20T23:59:59+02:00` (Cairo keeps summer time, so the offset is read for that day). For
 * the JSON-LD `validThrough` (spec → The website → SEO: "the deadline's end of day in Cairo").
 */
export function endOfSchoolDay(day: string, timeZone: string = SCHOOL_TIME_ZONE): string {
  // Egypt changes the clock at midnight; noon of the day carries the offset its evening has.
  const noon = new Date(`${day}T12:00:00Z`);
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(noon)
    .find((p) => p.type === 'timeZoneName')?.value;
  const match = /GMT([+-]\d{2}):?(\d{2})?/.exec(name ?? '');
  const offset = match ? `${match[1]}:${match[2] ?? '00'}` : '+00:00';
  return `${day}T23:59:59${offset}`;
}
