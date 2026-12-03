import { ApplicationStage, APPLICATION_STAGES } from '@school-erp/shared';
import {
  addMonthsClamped,
  dueForPurge,
  isOrphanToSweep,
  ORPHAN_CV_GRACE_MS,
  purgeRunSummary,
  retentionCutoffDay,
  retentionDueDay,
} from './retention.pure';

/*
 * The retention rule's calendar (plan T7; spec → Retention and the deletion job; scenarios 29–31;
 * edge cases E37–E41; G-8, G-14): decision day + N months on the school's calendar, a missing day
 * clamped to the month's last.
 */

/** Every day from `from` to `to`, inclusive. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

describe('retention — the due day (decision day + N months, month ends clamped)', () => {
  it.each([
    ['2027-02-05', 6, '2027-08-05'], // E37 / S29: rejected 5 Feb 2027 → 5 Aug 2027
    ['2027-02-06', 6, '2027-08-06'], // S29: withdrawn 6 Feb → 6 Aug
    ['2027-08-31', 6, '2028-02-29'], // E38 / S29 / G-14: leap year → 29 Feb 2028
    ['2026-08-31', 6, '2027-02-28'], // not a leap year → 28 Feb
    ['2027-08-30', 6, '2028-02-29'],
    ['2027-08-29', 6, '2028-02-29'],
    ['2027-08-28', 6, '2028-02-28'],
    ['2027-03-31', 1, '2027-04-30'],
    ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2027-12-15', 1, '2028-01-15'], // across the year
    ['2027-02-10', 12, '2028-02-10'], // S31: 12 months
    ['2028-02-29', 12, '2029-02-28'],
    ['2027-04-12', 6, '2027-10-12'], // S35: the time walk's rejection → purged 12 Oct 2027
    ['2027-01-01', 36, '2030-01-01'],
  ])('decided %s, %i months → due %s', (decided, months, due) => {
    expect(retentionDueDay(decided, months)).toBe(due);
  });

  it('addMonthsClamped also goes back (the cutoff)', () => {
    expect(addMonthsClamped('2028-02-29', -6)).toBe('2027-08-29');
    expect(addMonthsClamped('2027-01-15', -1)).toBe('2026-12-15');
    expect(addMonthsClamped('2027-03-31', -1)).toBe('2027-02-28');
  });
});

describe('retention — the cutoff day matches the due day exactly', () => {
  it.each([
    ['2028-02-29', 6, '2027-08-31'], // the leap day takes 29, 30 and 31 Aug
    ['2028-02-28', 6, '2027-08-28'],
    ['2027-02-28', 6, '2026-08-31'],
    ['2027-08-05', 6, '2027-02-05'],
    ['2027-08-04', 6, '2027-02-04'],
    ['2027-03-29', 1, '2027-02-28'],
    ['2027-04-30', 2, '2027-02-28'],
  ])('today %s, %i months → decided on or before %s', (today, months, cutoff) => {
    expect(retentionCutoffDay(today, months)).toBe(cutoff);
  });

  it('for every today in 2027–2028 and N in {1, 2, 3, 6, 12, 36}: decided ≤ cutoff ⇔ due ≤ today', () => {
    const decidedDays = days('2023-12-01', '2028-12-31');
    for (const months of [1, 2, 3, 6, 12, 36]) {
      for (const today of days('2027-01-01', '2028-12-31').filter((_, i) => i % 3 === 0 || _.endsWith('-29') || _.endsWith('-28'))) {
        const cutoff = retentionCutoffDay(today, months);
        for (const decided of decidedDays) {
          if ((decided <= cutoff) !== (retentionDueDay(decided, months) <= today)) {
            throw new Error(`today ${today}, N ${months}, decided ${decided}: cutoff ${cutoff}`);
          }
        }
      }
    }
  });
});

describe('retention — which applications are due', () => {
  const rejected = { stage: ApplicationStage.REJECTED, decidedDay: '2027-02-05', deleted: false };

  it('E37 / S29 — rejected 5 Feb 2027, N 6: not on 4 Aug, due on 5 Aug, and still due later (a missed night catches up)', () => {
    expect(dueForPurge(rejected, '2027-08-04', 6)).toBe(false);
    expect(dueForPurge(rejected, '2027-08-05', 6)).toBe(true);
    expect(dueForPurge(rejected, '2027-08-09', 6)).toBe(true);
  });

  it('S29 — withdrawn counts the same', () => {
    const withdrawn = { stage: ApplicationStage.WITHDRAWN, decidedDay: '2027-02-06', deleted: false };
    expect(dueForPurge(withdrawn, '2027-08-05', 6)).toBe(false);
    expect(dueForPurge(withdrawn, '2027-08-06', 6)).toBe(true);
  });

  it('E38 / G-14 — rejected 31 Aug 2027: not on 28 Feb 2028, due on 29 Feb 2028', () => {
    const late = { ...rejected, decidedDay: '2027-08-31' };
    expect(dueForPurge(late, '2028-02-28', 6)).toBe(false);
    expect(dueForPurge(late, '2028-02-29', 6)).toBe(true);
  });

  it('E41 / S30 — hired and every in-progress stage are never due, however old', () => {
    for (const stage of APPLICATION_STAGES.filter((s) => s !== ApplicationStage.REJECTED && s !== ApplicationStage.WITHDRAWN)) {
      expect(dueForPurge({ stage, decidedDay: '2020-01-01', deleted: false }, '2030-01-01', 1)).toBe(false);
    }
  });

  it('E39 / S30 / G-8 — reopened (decided at cleared): not due; already deleted: not due again', () => {
    expect(dueForPurge({ stage: ApplicationStage.SHORTLISTED, decidedDay: null, deleted: false }, '2030-01-01', 1)).toBe(false);
    expect(dueForPurge({ ...rejected, decidedDay: null }, '2030-01-01', 1)).toBe(false);
    expect(dueForPurge({ ...rejected, deleted: true }, '2030-01-01', 1)).toBe(false);
  });

  it('E40 / S18 — N 6 → 3: what is now past 3 months is due the next night', () => {
    expect(dueForPurge(rejected, '2027-05-05', 6)).toBe(false);
    expect(dueForPurge(rejected, '2027-05-05', 3)).toBe(true);
  });

  it('S31 — N 6 → 12: rejected 10 Feb 2027 not due on 10 Aug 2027, due on 10 Feb 2028', () => {
    const app = { ...rejected, decidedDay: '2027-02-10' };
    expect(dueForPurge(app, '2027-08-10', 12)).toBe(false);
    expect(dueForPurge(app, '2028-02-09', 12)).toBe(false);
    expect(dueForPurge(app, '2028-02-10', 12)).toBe(true);
  });
});

describe('retention — the orphan sweep and the run summary', () => {
  const now = new Date('2027-08-05T00:15:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it('an unreferenced file 24 hours old or more is swept; a younger one and a referenced one are kept', () => {
    const inUse = new Set(['/files/recruitment-cvs/kept.pdf']);
    expect(isOrphanToSweep({ url: '/files/recruitment-cvs/old.pdf', modifiedAt: ago(ORPHAN_CV_GRACE_MS) }, inUse, now)).toBe(true);
    expect(isOrphanToSweep({ url: '/files/recruitment-cvs/old.pdf', modifiedAt: ago(ORPHAN_CV_GRACE_MS - 1) }, inUse, now)).toBe(false);
    expect(isOrphanToSweep({ url: '/files/recruitment-cvs/kept.pdf', modifiedAt: ago(30 * ORPHAN_CV_GRACE_MS) }, inUse, now)).toBe(false);
  });

  it('the summary is counts only', () => {
    expect(purgeRunSummary({ purged: 2, cvDeleted: 1, cvRetried: 1, orphansDeleted: 3, failed: 1 })).toBe(
      'purged 2; CV files deleted 1; CV deletions retried 1; orphan files deleted 3; failed 1',
    );
  });
});
