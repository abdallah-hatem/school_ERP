import { contractYearFor, schoolDayOf, shiftMonth, type IsoDate, type Month } from '@school-erp/shared';
import { isIsoDate } from '../../../src/common/utils/dates.util';

/*
 * Where the demo data sits in time — the one place the seed takes its dates from. The demo follows
 * the day the seed runs on (or `SEED_TODAY`), so a freshly seeded demo always looks live:
 *
 * - **The demo month** is the month of `today` — the in-progress month the demo walks (lateness,
 *   penalties in every status, the DRAFT run) — from the `FIRST_DEMO_DAY`th on. On the days before
 *   it there aren't enough past days for the demo's penalties, so the demo month is the previous one.
 * - **The history months** are the `HISTORY_LENGTH` months before it, approved (the dashboard charts).
 * - **No future dates:** the demo month's penalties keep their day-of-month spread (`SPREAD`) when
 *   every day of it is before today; earlier in the month the spread is squeezed, in order, into the
 *   days before today — the first `MIN_DEMO_DAYS` days at least, so on the `FIRST_DEMO_DAY`th the
 *   last ones sit on today. Today is otherwise left free (a penalty recorded "today" in the demo never
 *   meets a seeded one on the same day). The squeeze keeps what the demo script needs: a repeat on
 *   three separate days, a free day between the first two for the backdated step, same-day pairs.
 */

/** Approved months before the demo month. */
export const HISTORY_LENGTH = 6;

/** The fewest days of a month the demo's penalties fit in (see `demoDate`). */
export const MIN_DEMO_DAYS = 4;

/** From this day of the month on, the demo month is the current month; before it, the previous one. */
export const FIRST_DEMO_DAY = MIN_DEMO_DAYS;

/** The demo month's penalty days as written in the seed data (`PENALTIES[].day`), first and last. */
export const SPREAD = { first: 2, last: 16 } as const;

export interface DemoCalendar {
  /** The day the demo is seeded for. */
  today: IsoDate;
  /** The in-progress month: lateness, penalties in every status, the DRAFT run. */
  demoMonth: Month;
  /** The approved months before it, oldest first. */
  historyMonths: Month[];
  /** The day the seed's inactive employees left: the day before the first history month. */
  leftOn: IsoDate;
  /** The demo staff's contract: the contract year (1 June – 31 May, §3) holding `today`. */
  contract: { start: IsoDate; end: IsoDate };
  /** A demo-month penalty's date, from its day in the seed data (`SPREAD`): always before today. */
  demoDate(day: number): IsoDate;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The demo's dates for a seed run on `today` (`YYYY-MM-DD`, the school's calendar day). */
export function demoCalendar(today: IsoDate): DemoCalendar {
  if (!isIsoDate(today)) throw new Error(`seed: "${today}" is not a date written YYYY-MM-DD`);
  const todayMonth = today.slice(0, 7);
  const todayDay = Number(today.slice(8, 10));
  const inCurrentMonth = todayDay >= FIRST_DEMO_DAY;
  const demoMonth = inCurrentMonth ? todayMonth : shiftMonth(todayMonth, -1);
  const historyMonths = Array.from({ length: HISTORY_LENGTH }, (_, i) => shiftMonth(demoMonth, i - HISTORY_LENGTH));
  const [y, m] = historyMonths[0].split('-').map(Number) as [number, number];
  // Day 0 of a month is the last day of the one before.
  const leftOn = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  // The last day a demo penalty may sit on: yesterday (today on the FIRST_DEMO_DAYth, when the month
  // has no more days), in the current month; any, in a past one.
  const lastDay = inCurrentMonth ? Math.max(todayDay - 1, MIN_DEMO_DAYS) : SPREAD.last;
  const demoDate = (day: number): IsoDate => {
    if (!Number.isInteger(day) || day < SPREAD.first || day > SPREAD.last) {
      throw new Error(`seed: a demo penalty's day must be ${SPREAD.first}–${SPREAD.last} (got ${day})`);
    }
    const placed =
      lastDay >= SPREAD.last
        ? day
        : 1 + Math.round(((day - SPREAD.first) * (lastDay - 1)) / (SPREAD.last - SPREAD.first));
    return `${demoMonth}-${pad(placed)}`;
  };
  return { today, demoMonth, historyMonths, leftOn, contract: contractYearFor(today), demoDate };
}

/**
 * The day to seed for: `SEED_TODAY` (`YYYY-MM-DD`, e.g. a planned demo date) when set, else today
 * on the school's clock.
 */
export function seedToday(env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): IsoDate {
  const value = env.SEED_TODAY?.trim();
  if (!value) return schoolDayOf(now);
  if (!isIsoDate(value)) throw new Error(`seed: SEED_TODAY must be a real date written YYYY-MM-DD (got "${value}")`);
  return value;
}
