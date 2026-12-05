import { ApplicationStage as S, ErrorCode, InterviewRoundResult as R } from '@school-erp/shared';
import {
  addRoundOutcome,
  movedOrder,
  presentRounds,
  roundNumbers,
  roundSummary,
  roundWriteOutcome,
  sameIds,
  type RoundRowLike,
} from './rounds.pure';

/* Interview rounds' rules (owner, 2026-12-05; plan docs/plans/2026-12-05-interview-rounds.md). */

const HR = { id: 't1', nameEn: 'HR', nameAr: 'الموارد البشرية', isActive: true };
const TECH = { id: 't2', nameEn: 'Technical', nameAr: 'فنية', isActive: true };

function round(id: string, over: Partial<RoundRowLike> = {}): RoundRowLike {
  return {
    id,
    cancelledAt: null,
    result: R.SCHEDULED,
    scheduledAt: new Date('2027-03-10T08:00:00Z'),
    type: HR,
    place: null,
    note: null,
    version: 1,
    updatedAt: new Date('2027-03-01T08:00:00Z'),
    cancelledBy: null,
    updatedBy: { name: 'Hana' },
    interviewers: [],
    ...over,
  };
}

describe('roundNumbers', () => {
  it('counts the rounds not cancelled, in order; a cancelled one has no number', () => {
    const numbers = roundNumbers([round('a'), round('b', { cancelledAt: new Date() }), round('c')]);
    expect([...numbers.entries()]).toEqual([
      ['a', 1],
      ['b', null],
      ['c', 2],
    ]);
  });
});

describe('roundSummary — the list line', () => {
  it('the first round still Scheduled, with its place among the live ones', () => {
    const s = roundSummary([round('a', { result: R.PASSED }), round('x', { cancelledAt: new Date() }), round('b', { type: TECH }), round('c')]);
    expect(s).toEqual({ number: 2, of: 3, type: TECH, scheduledAt: '2027-03-10T08:00:00.000Z', result: R.SCHEDULED });
  });

  it('none Scheduled: the last with its result', () => {
    expect(roundSummary([round('a', { result: R.PASSED }), round('b', { result: R.NOT_PASSED, scheduledAt: null })])).toEqual({
      number: 2,
      of: 2,
      type: HR,
      scheduledAt: null,
      result: R.NOT_PASSED,
    });
  });

  it('no round, or only cancelled ones: null', () => {
    expect(roundSummary([])).toBeNull();
    expect(roundSummary([round('a', { cancelledAt: new Date() })])).toBeNull();
  });
});

describe('roundWriteOutcome', () => {
  const base = { stage: S.INTERVIEW, cancelled: false, action: 'edit' as const, same: false, version: 2, sentVersion: 2 };

  it('only at Interview', () => {
    for (const stage of [S.NEW, S.SHORTLISTED, S.OFFER, S.HIRED, S.REJECTED, S.WITHDRAWN]) {
      expect(roundWriteOutcome({ ...base, stage })).toEqual({ kind: 'refuse', code: ErrorCode.APPLICATION_NOT_AT_INTERVIEW });
    }
  });

  it('a cancelled round: cancel again is a no-op; anything else is refused', () => {
    expect(roundWriteOutcome({ ...base, cancelled: true, action: 'cancel' })).toEqual({ kind: 'noop' });
    expect(roundWriteOutcome({ ...base, cancelled: true, action: 'result' })).toEqual({ kind: 'refuse', code: ErrorCode.INTERVIEW_ROUND_CANCELLED });
    expect(roundWriteOutcome({ ...base, cancelled: true })).toEqual({ kind: 'refuse', code: ErrorCode.INTERVIEW_ROUND_CANCELLED });
  });

  it('the same values are a no-op whatever the version; otherwise a stale version is stale', () => {
    expect(roundWriteOutcome({ ...base, same: true, sentVersion: 1 })).toEqual({ kind: 'noop' });
    expect(roundWriteOutcome({ ...base, sentVersion: 1 })).toEqual({ kind: 'stale' });
    expect(roundWriteOutcome(base)).toEqual({ kind: 'apply' });
  });
});

describe('addRoundOutcome', () => {
  it('only at Interview, and at most the limit (cancelled rounds count)', () => {
    expect(addRoundOutcome(S.SHORTLISTED, 0, 20)).toEqual({ kind: 'refuse', code: ErrorCode.APPLICATION_NOT_AT_INTERVIEW });
    expect(addRoundOutcome(S.INTERVIEW, 19, 20)).toEqual({ kind: 'apply' });
    expect(addRoundOutcome(S.INTERVIEW, 20, 20)).toEqual({ kind: 'refuse', code: ErrorCode.INTERVIEW_ROUNDS_FULL });
  });
});

describe('sameIds / movedOrder', () => {
  it('the same people in any order', () => {
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
    expect(sameIds(['a', 'b'], ['a', 'c'])).toBe(false);
  });

  it('one place up or down; at the end, null', () => {
    expect(movedOrder(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c']);
    expect(movedOrder(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b']);
    expect(movedOrder(['a', 'b', 'c'], 'a', 'up')).toBeNull();
    expect(movedOrder(['a', 'b', 'c'], 'c', 'down')).toBeNull();
    expect(movedOrder(['a'], 'z', 'up')).toBeNull();
  });
});

describe('presentRounds', () => {
  it('numbers them, and says who cancelled and who changed each', () => {
    const at = new Date('2027-03-05T10:00:00Z');
    const rows = [
      round('a', { cancelledAt: at, cancelledBy: { name: 'Mona' } }),
      round('b', { interviewers: [{ employee: { id: 'e1', code: 'EMP-0001', nameEn: 'Hana', nameAr: 'هناء' } }], updatedBy: null }),
    ];
    const out = presentRounds(rows, true);
    expect(out[0]).toMatchObject({ id: 'a', number: null, cancelled: { by: 'Mona', at: at.toISOString() } });
    expect(out[1]).toMatchObject({ id: 'b', number: 1, cancelled: null, updated: { by: null } });
    expect(out[1].interviewers).toEqual([{ id: 'e1', code: 'EMP-0001', nameEn: 'Hana', nameAr: 'هناء' }]);
  });

  it('without hr.employees.view an interviewer is the display name only: no employee code (cold review)', () => {
    const rows = [round('b', { interviewers: [{ employee: { id: 'e1', code: 'EMP-0001', nameEn: 'Hana', nameAr: 'هناء' } }] })];
    expect(presentRounds(rows, false)[0].interviewers).toEqual([{ id: 'e1', code: null, nameEn: 'Hana', nameAr: 'هناء' }]);
  });
});
