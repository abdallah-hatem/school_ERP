import { SCHOOL_TIME_ZONE, type IsoDate, type IsoDateTime, type TimeOfDay } from '@school-erp/shared';

/*
 * An interview's date and time are picked on the school's clock (Cairo), whatever zone the device
 * is in: the form holds the school's day and `HH:mm`, the API an instant.
 */

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: SCHOOL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  // eslint-disable-next-line local/no-24-hour-time -- the form's `HH:mm` value and arithmetic (formatToParts), never shown
  hourCycle: 'h23',
});

function wall(at: number): { date: IsoDate; time: TimeOfDay; asUtc: number } {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const time = `${p.hour}:${p.minute}`;
  return { date, time, asUtc: Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) };
}

/** An instant as the school's day and time of day: `2027-03-20T08:00:00Z` → `2027-03-20`, `10:00`. */
export function schoolDateTimeOf(at: IsoDateTime): { date: IsoDate; time: TimeOfDay } {
  const { date, time } = wall(new Date(at).getTime());
  return { date, time };
}

/** The instant of a school day's time of day: `2027-03-20` `10:00` → `2027-03-20T08:00:00.000Z` (UTC+2). */
export function schoolInstant(date: IsoDate, time: TimeOfDay): IsoDateTime {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const [h = 0, mi = 0] = time.split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, h, mi);
  // The zone's offset at the guess, then once more at the corrected instant (a clock change between).
  let at = target - (wall(target).asUtc - target);
  at = target - (wall(at).asUtc - at);
  return new Date(at).toISOString();
}

/** The interview times offered: every half hour from 7:00 AM to 8:00 PM (`HH:mm`). */
export const INTERVIEW_TIMES: readonly TimeOfDay[] = Array.from({ length: 27 }, (_, i) => {
  const minutes = 7 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
});
