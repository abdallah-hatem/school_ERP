import { schoolDayOf, shiftMonth } from '@school-erp/shared';
import { demoCalendar, FIRST_DEMO_DAY, HISTORY_LENGTH, MIN_DEMO_DAYS, seedToday, SPREAD } from './calendar';
import { PENALTIES } from './demo-month';
import { HISTORY_MONTHS } from './history';

/** Every day from `from` for `days` days, `YYYY-MM-DD`. */
function daysFrom(from: string, days: number): string[] {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  return Array.from({ length: days }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}

describe('demoCalendar — the seed follows the day it runs on', () => {
  it('mid-month: the demo month is this month, the six before it approved, the spread as written', () => {
    const c = demoCalendar('2026-12-20');
    expect(c.demoMonth).toBe('2026-12');
    expect(c.historyMonths).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(c.leftOn).toBe('2026-05-31');
    expect(c.contract).toEqual({ start: '2026-06-01', end: '2027-05-31' });
    expect(c.demoDate(2)).toBe('2026-12-02');
    expect(c.demoDate(16)).toBe('2026-12-16');
  });

  it('the 1st of a month: too few past days, so the demo month is last month, the spread as written', () => {
    const c = demoCalendar('2026-12-01');
    expect(c.demoMonth).toBe('2026-11');
    expect(c.historyMonths).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
    expect(c.leftOn).toBe('2026-04-30');
    expect(c.demoDate(3)).toBe('2026-11-03');
    expect(c.demoDate(16)).toBe('2026-11-16');
  });

  it(`the ${FIRST_DEMO_DAY - 1}rd is still last month; on the ${FIRST_DEMO_DAY}th the spread is squeezed into the month's first ${MIN_DEMO_DAYS} days`, () => {
    expect(demoCalendar(`2026-12-0${FIRST_DEMO_DAY - 1}`).demoMonth).toBe('2026-11');
    const c = demoCalendar(`2026-12-0${FIRST_DEMO_DAY}`);
    expect(c.demoMonth).toBe('2026-12');
    expect(c.demoDate(SPREAD.first)).toBe('2026-12-01');
    // Only on this day does the last one sit on today: the month has no more days before it.
    expect(c.demoDate(SPREAD.last)).toBe(`2026-12-0${MIN_DEMO_DAYS}`);
  });

  it('later in the first half: squeezed into the days before today, today left free', () => {
    const c = demoCalendar('2026-12-10');
    expect(c.demoDate(SPREAD.first)).toBe('2026-12-01');
    expect(c.demoDate(SPREAD.last)).toBe('2026-12-09');
    // From the day after the spread's last day, the days are as written.
    expect(demoCalendar(`2026-12-${SPREAD.last + 1}`).demoDate(9)).toBe('2026-12-09');
  });

  it('January: the history runs from July of the year before', () => {
    const c = demoCalendar('2027-01-15');
    expect(c.demoMonth).toBe('2027-01');
    expect(c.historyMonths).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(c.leftOn).toBe('2026-06-30');
    expect(c.contract).toEqual({ start: '2026-06-01', end: '2027-05-31' });
    expect(c.demoDate(16)).toBe('2027-01-14');
  });

  it('early January: the demo month is December of the year before', () => {
    const c = demoCalendar('2027-01-02');
    expect(c.demoMonth).toBe('2026-12');
    expect(c.historyMonths[0]).toBe('2026-06');
  });

  it('December: the history is June – November of the same year', () => {
    const c = demoCalendar('2026-12-31');
    expect(c.demoMonth).toBe('2026-12');
    expect(c.historyMonths).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(c.demoDate(16)).toBe('2026-12-16');
  });

  it('leap-year February: the 29th is a day like any other; 29 February of another year is refused', () => {
    const c = demoCalendar('2028-02-29');
    expect(c.demoMonth).toBe('2028-02');
    expect(c.historyMonths).toEqual(['2027-08', '2027-09', '2027-10', '2027-11', '2027-12', '2028-01']);
    expect(c.leftOn).toBe('2027-07-31');
    expect(c.contract).toEqual({ start: '2027-06-01', end: '2028-05-31' });
    expect(c.demoDate(16)).toBe('2028-02-16');
    expect(() => demoCalendar('2027-02-29')).toThrow('not a date');
  });

  it('a June day starts the new contract year', () => {
    expect(demoCalendar('2027-06-10').contract).toEqual({ start: '2027-06-01', end: '2028-05-31' });
  });

  it('a day outside the spread is a data mistake', () => {
    expect(() => demoCalendar('2026-12-20').demoDate(SPREAD.last + 1)).toThrow('demo penalty');
  });

  describe('every day of two years (a leap year included)', () => {
    const days = daysFrom('2027-01-01', 365 + 366);
    const oncePerDay = (violation: string) => violation !== 'late-to-class';

    it('the history is the six months straight before the demo month, which is this month or the last', () => {
      for (const today of days) {
        const c = demoCalendar(today);
        expect([today.slice(0, 7), shiftMonth(today.slice(0, 7), -1)]).toContain(c.demoMonth);
        expect(c.historyMonths).toEqual(Array.from({ length: HISTORY_LENGTH }, (_, i) => shiftMonth(c.demoMonth, i - HISTORY_LENGTH)));
        expect(c.leftOn < `${c.historyMonths[0]}-01`).toBe(true);
      }
    });

    it('no demo penalty after today (none on today either, but on the first day of the demo month); each in the demo month, in the written order', () => {
      for (const today of days) {
        const c = demoCalendar(today);
        const sorted = [...PENALTIES].sort((a, b) => a.day - b.day);
        const dates = sorted.map((p) => c.demoDate(p.day));
        const todayAllowed = Number(today.slice(8)) === FIRST_DEMO_DAY;
        for (const date of dates) {
          const ok = todayAllowed ? date <= today : date < today;
          expect({ today, date, ok }).toEqual({ today, date, ok: true });
          expect(date.slice(0, 7)).toBe(c.demoMonth);
        }
        expect(dates).toEqual([...dates].sort());
      }
    });

    it('the demo script still has what it needs: once-per-day repeats on separate days, same-day pairs kept, a free day for the backdated step', () => {
      for (const today of days) {
        const c = demoCalendar(today);
        const byPair = new Map<string, { day: number; date: string }[]>();
        for (const p of PENALTIES) {
          const key = `${p.employee}:${p.violation}`;
          byPair.set(key, [...(byPair.get(key) ?? []), { day: p.day, date: c.demoDate(p.day) }]);
        }
        for (const [key, list] of byPair) {
          const [, violation] = key.split(':');
          for (const a of list) {
            for (const b of list) {
              if (a === b || !oncePerDay(violation)) continue;
              // §4 once per day: never two of these on one date.
              expect({ today, key, same: a.date === b.date }).toEqual({ today, key, same: false });
            }
          }
          // Written on one day (employee 12's two "late to class") → still one day.
          for (const a of list) for (const b of list) if (a.day === b.day) expect(a.date).toBe(b.date);
        }
        // Employee 14's unexcused absences: a free day between the first two for the backdated step.
        const absences = byPair.get('14:unexcused-absence')!.map((a) => Number(a.date.slice(8)));
        expect(absences).toHaveLength(3);
        expect({ today, gap: absences[1] - absences[0] >= 2 }).toEqual({ today, gap: true });
      }
    });
  });

  it('the seed data fits the calendar: every demo day in the spread, one history entry per month, history days ≤ 28', () => {
    for (const p of PENALTIES) {
      expect(p.day).toBeGreaterThanOrEqual(SPREAD.first);
      expect(p.day).toBeLessThanOrEqual(SPREAD.last);
    }
    expect(Math.min(...PENALTIES.map((p) => p.day))).toBe(SPREAD.first);
    expect(Math.max(...PENALTIES.map((p) => p.day))).toBe(SPREAD.last);
    expect(HISTORY_MONTHS).toHaveLength(HISTORY_LENGTH);
    for (const h of HISTORY_MONTHS) for (const [, , day] of h.penalties) expect(day).toBeLessThanOrEqual(28);
  });
});

describe('seedToday — SEED_TODAY, else the school day', () => {
  const now = new Date('2026-12-04T10:00:00Z');

  it('unset or blank: today on the school clock', () => {
    expect(seedToday({}, now)).toBe(schoolDayOf(now));
    expect(seedToday({ SEED_TODAY: '  ' }, now)).toBe(schoolDayOf(now));
  });

  it('set: that day', () => {
    expect(seedToday({ SEED_TODAY: '2026-12-20' }, now)).toBe('2026-12-20');
  });

  it('not a real date: refused with the variable named', () => {
    expect(() => seedToday({ SEED_TODAY: '2026-13-01' }, now)).toThrow('SEED_TODAY');
    expect(() => seedToday({ SEED_TODAY: '20/12/2026' }, now)).toThrow('SEED_TODAY');
  });
});
