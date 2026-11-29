import { shiftMonth, type IsoDate, type Month } from '@school-erp/shared';

/**
 * An employee's employment days as payroll reads them: the hire date, whether they are active now,
 * and the school day they were last deactivated (null while active — reactivating clears it — and
 * for an employee deactivated before that day was kept, 2026-11-21). School days, `YYYY-MM-DD`.
 */
export interface EmploymentDays {
  hireDate: IsoDate;
  active: boolean;
  deactivatedOn: IsoDate | null;
}

/** The first and last school day of `month` (`2026-02` → `2026-02-01`, `2026-02-28`). */
export function monthDays(month: Month): { first: IsoDate; last: IsoDate } {
  const next = new Date(`${shiftMonth(month, 1)}-01T00:00:00.000Z`);
  next.setUTCDate(0); // the day before the next month's 1st
  return { first: `${month}-01`, last: next.toISOString().slice(0, 10) };
}

/**
 * Whether a month's payroll run has a line for the employee (§6, B2, lead 2026-11-29): they were
 * active on **any day** of the month — hired on or before its last day, and either still active or
 * deactivated on or after its first day. Used by Create, Recalculate and Approve alike, so a leaver
 * whose month is still a draft is paid for it in full (no pro-rata, §6 GUESS).
 *
 * Only the last deactivation is kept, so a reactivated employee (active, no day) counts for every
 * month from their hire date — the gap they were away isn't known (GUESS). An inactive employee with
 * no deactivation day (deactivated before the day was kept) is left out: the day is unknown.
 */
export function inPayrollMonth(e: EmploymentDays, month: Month): boolean {
  const { first, last } = monthDays(month);
  if (e.hireDate > last) return false;
  if (e.active) return true;
  return e.deactivatedOn !== null && e.deactivatedOn >= first;
}

/**
 * Whether `day` may be the last working day an employee is deactivated with (§3, lead 2026-11-29):
 * on or before today and on or after their hire date. It becomes their deactivation day, so a late
 * click (contract ended 31 May, deactivated 2 June) doesn't pay June.
 */
export function lastWorkingDayValid(day: IsoDate, e: { hireDate: IsoDate; today: IsoDate }): boolean {
  return day <= e.today && day >= e.hireDate;
}

/**
 * Whether a run of `month` says "Left <date>" on a leaver's line (§6): only when they left by the
 * month's last day — an old month's run of someone who left years later says nothing.
 */
export function leftOnShown(deactivatedOn: IsoDate, month: Month): boolean {
  return deactivatedOn <= monthDays(month).last;
}

/**
 * Whether an employee may get a new penalty dated `date` (§3, §4, gap 3, lead 2026-11-29): an
 * active one, yes (the other rules decide the date); an inactive one only for a day on or before
 * the day they were deactivated — what happened while they still worked. An inactive employee with
 * no deactivation day: no.
 */
export function recordableOn(e: Pick<EmploymentDays, 'active' | 'deactivatedOn'>, date: IsoDate): boolean {
  if (e.active) return true;
  return e.deactivatedOn !== null && date <= e.deactivatedOn;
}

/**
 * Whether an employee may have lateness minutes entered for `month`, and is on its lateness list
 * (§3, §5, gap 3): an active one, yes; an inactive one only for a month whose payroll run they are in.
 */
export function latenessEnterable(e: EmploymentDays, month: Month): boolean {
  return e.active || inPayrollMonth(e, month);
}
