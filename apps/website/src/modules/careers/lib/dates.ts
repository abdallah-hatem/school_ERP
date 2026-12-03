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
 *
 * Egypt moves its clocks at the day's edge. On the last Thursday of October 24:00 becomes 23:00, so
 * that evening's last hour comes twice and the day really ends at 23:59:59+02:00; on the last
 * Thursday of April the day ends at 23:59:59+02:00 just before the jump. So the offsets of the day
 * and of the next one are both tried, and the latest instant that reads 23:59:59 that day wins.
 */
export function endOfSchoolDay(day: string, timeZone: string = SCHOOL_TIME_ZONE): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const offsets = new Set([
    offsetMinutesAt(new Date(Date.UTC(y, m - 1, d, 12)), timeZone),
    offsetMinutesAt(new Date(Date.UTC(y, m - 1, d + 1, 12)), timeZone),
  ]);
  let best: { at: number; offset: number } | null = null;
  for (const offset of offsets) {
    const at = Date.UTC(y, m - 1, d, 23, 59, 59) - offset * 60_000;
    // Real only if the clock has this offset at that instant (so it reads that day's 23:59:59).
    if (offsetMinutesAt(new Date(at), timeZone) !== offset) continue;
    if (!best || at > best.at) best = { at, offset };
  }
  const offset = best?.offset ?? 0;
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${day}T23:59:59${offset < 0 ? '-' : '+'}${hh}:${mm}`;
}

/** The zone's offset from UTC at an instant, in minutes (Cairo: 120 or 180). */
function offsetMinutesAt(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name ?? '');
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '-' ? -minutes : minutes;
}
