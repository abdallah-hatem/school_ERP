import { ApplicationStage as S, ErrorCode, MOVE_TARGET_STAGES, type ApplicationStage } from '@school-erp/shared';
import {
  availableActions,
  averageStars,
  canDecideFrom,
  createEmployeeOutcome,
  decidedAtAfter,
  isOwnApplication,
  moveOutcome,
  MOVES,
  planBulkReject,
  rejectOutcome,
  reopenOutcome,
  withdrawOutcome,
  type BulkRow,
  type PipelineRow,
} from './pipeline.pure';

/*
 * The pipeline's pure rules (plan T5). Tests are named after the plan's edge cases (E…), the spec's
 * gaps (G-…) and the blind scenarios (S…, docs/specs/2026-12-03-recruitment-scenarios.md).
 */

const row = (stage: ApplicationStage, over: Partial<PipelineRow> = {}): PipelineRow => ({
  stage,
  decidedFromStage: null,
  hasEmployee: false,
  ...over,
});
const APPLY = { kind: 'apply' };
const NOOP = { kind: 'noop' };
const STALE = { kind: 'stale' };
const NOT_ALLOWED = { kind: 'refuse', code: ErrorCode.APPLICATION_MOVE_NOT_ALLOWED };

describe('the stage table (spec → Stages and actions)', () => {
  it('S17 — one step forward and one step back; nothing from a decision', () => {
    expect(MOVES).toEqual({
      NEW: [S.SHORTLISTED],
      SHORTLISTED: [S.INTERVIEW, S.NEW],
      INTERVIEW: [S.OFFER, S.SHORTLISTED],
      OFFER: [S.HIRED, S.INTERVIEW],
      HIRED: [S.OFFER],
      REJECTED: [],
      WITHDRAWN: [],
    });
  });

  it('S17 — every allowed move applies, and every other target is APPLICATION_MOVE_NOT_ALLOWED', () => {
    for (const from of Object.keys(MOVES) as ApplicationStage[]) {
      for (const to of MOVE_TARGET_STAGES) {
        const outcome = moveOutcome(row(from), from, to);
        if (from === to) expect(outcome).toEqual(NOOP);
        else if (MOVES[from].includes(to)) expect(outcome).toEqual(APPLY);
        else expect(outcome).toEqual(NOT_ALLOWED);
      }
    }
  });

  it('E26 — New → Offer directly is not allowed; S17 — Hired → Interview neither', () => {
    expect(moveOutcome(row(S.NEW), S.NEW, S.OFFER)).toEqual(NOT_ALLOWED);
    expect(moveOutcome(row(S.NEW), S.NEW, S.INTERVIEW)).toEqual(NOT_ALLOWED);
    expect(moveOutcome(row(S.HIRED), S.HIRED, S.INTERVIEW)).toEqual(NOT_ALLOWED);
  });

  it('edge case 14 — Hired → Back to offer while no employee record; refused once one exists', () => {
    expect(moveOutcome(row(S.HIRED), S.HIRED, S.OFFER)).toEqual(APPLY);
    expect(moveOutcome(row(S.HIRED, { hasEmployee: true }), S.HIRED, S.OFFER)).toEqual({
      kind: 'refuse',
      code: ErrorCode.APPLICATION_HAS_EMPLOYEE,
    });
  });

  it('reject and withdraw are open from New to Offer, never from Hired or a decision', () => {
    for (const s of [S.NEW, S.SHORTLISTED, S.INTERVIEW, S.OFFER]) expect(canDecideFrom(s)).toBe(true);
    for (const s of [S.HIRED, S.REJECTED, S.WITHDRAWN]) expect(canDecideFrom(s)).toBe(false);
    expect(rejectOutcome(row(S.HIRED), S.HIRED)).toEqual(NOT_ALLOWED);
    expect(withdrawOutcome(row(S.HIRED), S.HIRED)).toEqual(NOT_ALLOWED);
    expect(rejectOutcome(row(S.OFFER), S.OFFER)).toEqual(APPLY);
    expect(withdrawOutcome(row(S.OFFER), S.OFFER)).toEqual(APPLY);
  });
});

describe('what a second click does (spec → What a second click does)', () => {
  it('E24 / S20 — the same move twice: the second is a no-op', () => {
    expect(moveOutcome(row(S.SHORTLISTED), S.NEW, S.SHORTLISTED)).toEqual(NOOP);
    expect(moveOutcome(row(S.INTERVIEW), S.SHORTLISTED, S.INTERVIEW)).toEqual(NOOP);
  });

  it('S20 — Mark hired twice → one move', () => {
    expect(moveOutcome(row(S.OFFER), S.OFFER, S.HIRED)).toEqual(APPLY);
    expect(moveOutcome(row(S.HIRED), S.OFFER, S.HIRED)).toEqual(NOOP);
  });

  it('E25 / S20 — someone else moved it first: a different action is stale (409 naming who)', () => {
    // Karim's screen shows Shortlisted; Mona already moved it to Interview.
    expect(rejectOutcome(row(S.INTERVIEW), S.SHORTLISTED)).toEqual(STALE);
    expect(withdrawOutcome(row(S.INTERVIEW), S.SHORTLISTED)).toEqual(STALE);
    expect(moveOutcome(row(S.INTERVIEW), S.SHORTLISTED, S.NEW)).toEqual(STALE);
  });

  it('S20 — the colleague did the very same move: a no-op, not a conflict', () => {
    expect(moveOutcome(row(S.INTERVIEW), S.SHORTLISTED, S.INTERVIEW)).toEqual(NOOP);
  });

  it('a repeated reject / withdraw is a no-op, whatever the screen showed', () => {
    expect(rejectOutcome(row(S.REJECTED), S.NEW)).toEqual(NOOP);
    expect(withdrawOutcome(row(S.WITHDRAWN), S.OFFER)).toEqual(NOOP);
    expect(rejectOutcome(row(S.WITHDRAWN), S.OFFER)).toEqual(STALE);
  });
});

describe('reopen (G-8)', () => {
  it('S18 — back to the stage it left', () => {
    expect(reopenOutcome(row(S.REJECTED, { decidedFromStage: S.INTERVIEW }), S.REJECTED)).toEqual({ kind: 'apply', to: S.INTERVIEW });
    expect(reopenOutcome(row(S.WITHDRAWN, { decidedFromStage: S.OFFER }), S.WITHDRAWN)).toEqual({ kind: 'apply', to: S.OFFER });
  });

  it('reopen twice: the second finds it back at the stage it left, not moved since — a no-op', () => {
    expect(reopenOutcome(row(S.INTERVIEW, { decidedFromStage: S.INTERVIEW }), S.REJECTED)).toEqual(NOOP);
  });

  it('reopened and moved on since (a move clears the stage it left): stale, even when it came back', () => {
    expect(reopenOutcome(row(S.OFFER, { decidedFromStage: null }), S.REJECTED)).toEqual(STALE);
    // Reopened to Interview, moved to Offer, then back to Interview: the late Reopen is stale.
    expect(reopenOutcome(row(S.INTERVIEW, { decidedFromStage: null }), S.REJECTED)).toEqual(STALE);
  });

  it('never decided: not allowed; decided the other way since the screen loaded: stale', () => {
    expect(reopenOutcome(row(S.NEW), S.NEW)).toEqual(NOT_ALLOWED);
    expect(reopenOutcome(row(S.WITHDRAWN, { decidedFromStage: S.NEW }), S.REJECTED)).toEqual(STALE);
    expect(reopenOutcome(row(S.REJECTED), S.REJECTED)).toEqual(NOT_ALLOWED);
  });

  it('S17 / S18 / G-8 — decided at: set on reaching a decision, cleared on leaving one, else unchanged', () => {
    const now = new Date('2027-03-22T08:00:00Z');
    expect(decidedAtAfter(S.OFFER, S.HIRED, now)).toBe(now);
    expect(decidedAtAfter(S.INTERVIEW, S.REJECTED, now)).toBe(now);
    expect(decidedAtAfter(S.NEW, S.WITHDRAWN, now)).toBe(now);
    expect(decidedAtAfter(S.HIRED, S.OFFER, now)).toBeNull();
    expect(decidedAtAfter(S.REJECTED, S.INTERVIEW, now)).toBeNull();
    expect(decidedAtAfter(S.NEW, S.SHORTLISTED, now)).toBeUndefined();
  });
});

describe('the actions an application page offers', () => {
  const base = { deleted: false, jobArchived: false };
  it('New: Shortlist · Reject · Withdrawn; Rejected: Reopen · Delete now', () => {
    expect(availableActions({ ...row(S.NEW), ...base })).toEqual({
      moves: [S.SHORTLISTED],
      reject: true,
      withdraw: true,
      reopen: false,
      deleteNow: false,
      createEmployee: false,
      rounds: false,
      roundsBlocked: 'NOT_AT_INTERVIEW',
    });
    expect(availableActions({ ...row(S.REJECTED, { decidedFromStage: S.NEW }), ...base })).toEqual({
      moves: [],
      reject: false,
      withdraw: false,
      reopen: true,
      deleteNow: true,
      createEmployee: false,
      rounds: false,
      roundsBlocked: 'NOT_AT_INTERVIEW',
    });
  });

  it('Hired with an employee record: no Back to offer', () => {
    expect(availableActions({ ...row(S.HIRED, { hasEmployee: true }), ...base }).moves).toEqual([]);
    expect(availableActions({ ...row(S.HIRED), ...base }).moves).toEqual([S.OFFER]);
  });

  it('G-2 — Create employee record: always on a Hired application until one exists; never elsewhere, on an archived job or a deleted one', () => {
    expect(availableActions({ ...row(S.HIRED), ...base }).createEmployee).toBe(true);
    expect(availableActions({ ...row(S.HIRED, { hasEmployee: true }), ...base }).createEmployee).toBe(false);
    for (const stage of [S.NEW, S.SHORTLISTED, S.INTERVIEW, S.OFFER, S.REJECTED, S.WITHDRAWN]) {
      expect(availableActions({ ...row(stage), ...base }).createEmployee).toBe(false);
    }
    expect(availableActions({ ...row(S.HIRED), deleted: false, jobArchived: true }).createEmployee).toBe(false);
    expect(availableActions({ ...row(S.HIRED), deleted: true, jobArchived: false }).createEmployee).toBe(false);
  });

  it('E1 / E17 — rounds change only at Interview (owner, 2026-12-05), never on an archived job or a deleted one', () => {
    expect(availableActions({ ...row(S.INTERVIEW), ...base }).rounds).toBe(true);
    for (const stage of [S.NEW, S.SHORTLISTED, S.OFFER, S.HIRED, S.REJECTED, S.WITHDRAWN]) {
      expect(availableActions({ ...row(stage), ...base }).rounds).toBe(false);
    }
    expect(availableActions({ ...row(S.INTERVIEW), deleted: false, jobArchived: true }).rounds).toBe(false);
    expect(availableActions({ ...row(S.INTERVIEW), deleted: true, jobArchived: false }).rounds).toBe(false);
  });

  it('the reason rounds can\'t change: the job archived first, else not at Interview; none when they can (cold review)', () => {
    expect(availableActions({ ...row(S.INTERVIEW), ...base }).roundsBlocked).toBeNull();
    expect(availableActions({ ...row(S.OFFER), ...base }).roundsBlocked).toBe('NOT_AT_INTERVIEW');
    expect(availableActions({ ...row(S.INTERVIEW), deleted: false, jobArchived: true }).roundsBlocked).toBe('JOB_ARCHIVED');
    expect(availableActions({ ...row(S.OFFER), deleted: false, jobArchived: true }).roundsBlocked).toBe('JOB_ARCHIVED');
    expect(availableActions({ ...row(S.INTERVIEW), deleted: true, jobArchived: false }).roundsBlocked).toBeNull();
  });

  it('E29 — a deleted application offers nothing', () => {
    const none = { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: null };
    expect(availableActions({ ...row(S.REJECTED), deleted: true, jobArchived: false })).toEqual(none);
  });

  it('G-1 / E6 — an archived job is read-only except Delete now on a rejected or withdrawn application (privacy)', () => {
    expect(availableActions({ ...row(S.WITHDRAWN), deleted: false, jobArchived: true })).toEqual({
      moves: [],
      reject: false,
      withdraw: false,
      reopen: false,
      deleteNow: true,
      createEmployee: false,
      rounds: false,
      roundsBlocked: 'JOB_ARCHIVED',
    });
    expect(availableActions({ ...row(S.HIRED, { hasEmployee: true }), deleted: false, jobArchived: true }).deleteNow).toBe(false);
  });
});

describe('hired → employee (plan T6)', () => {
  it('a Hired application with no employee record may get one', () => {
    expect(createEmployeeOutcome(row(S.HIRED))).toEqual(APPLY);
  });

  it('E33 — already linked → APPLICATION_ALREADY_LINKED (the second save), checked before the stage', () => {
    expect(createEmployeeOutcome(row(S.HIRED, { hasEmployee: true }))).toEqual({
      kind: 'refuse',
      code: ErrorCode.APPLICATION_ALREADY_LINKED,
    });
  });

  it('any stage but Hired → APPLICATION_NOT_HIRED', () => {
    for (const stage of [S.NEW, S.SHORTLISTED, S.INTERVIEW, S.OFFER, S.REJECTED, S.WITHDRAWN]) {
      expect(createEmployeeOutcome(row(stage))).toEqual({ kind: 'refuse', code: ErrorCode.APPLICATION_NOT_HIRED });
    }
  });

  it('E35 — Back to offer once linked → APPLICATION_HAS_EMPLOYEE; before linking it moves', () => {
    expect(moveOutcome(row(S.HIRED, { hasEmployee: true }), S.HIRED, S.OFFER)).toEqual({
      kind: 'refuse',
      code: ErrorCode.APPLICATION_HAS_EMPLOYEE,
    });
    expect(moveOutcome(row(S.HIRED), S.HIRED, S.OFFER)).toEqual(APPLY);
  });
});

describe('bulk reject (G-5)', () => {
  const bulk = (id: string, fromStage: ApplicationStage, stage: ApplicationStage = fromStage, own = false): BulkRow => ({
    id,
    reference: `APP-${id}`,
    fromStage,
    stage,
    own,
  });

  it('E28 / S19 — 201 is SELECTION_TOO_LARGE; 200 is fine', () => {
    const rows = Array.from({ length: 201 }, (_, i) => bulk(String(i).padStart(4, '0'), S.NEW));
    expect(planBulkReject(rows)).toEqual({ kind: 'refuse', code: ErrorCode.SELECTION_TOO_LARGE });
    expect(planBulkReject(rows.slice(0, 200))).toMatchObject({ kind: 'apply' });
  });

  it('E27 / S19 — one just hired / shortlisted since the list loaded: nothing rejected, its reference named', () => {
    expect(planBulkReject([bulk('0001', S.NEW), bulk('0007', S.OFFER, S.HIRED), bulk('0123', S.NEW, S.SHORTLISTED)])).toEqual({
      kind: 'refuse',
      code: ErrorCode.APPLICATIONS_NOT_REJECTABLE,
      references: ['APP-0007', 'APP-0123'],
    });
  });

  it('E27 / S19 — one just rejected by someone else is skipped; the rest are rejected', () => {
    expect(planBulkReject([bulk('a', S.NEW), bulk('b', S.NEW, S.REJECTED), bulk('c', S.INTERVIEW)])).toEqual({
      kind: 'apply',
      reject: ['a', 'c'],
      skip: ['b'],
    });
  });

  it('E28 / S19 — the same selection sent twice: every row already Rejected, all skipped', () => {
    expect(planBulkReject([bulk('a', S.NEW, S.REJECTED), bulk('b', S.NEW, S.REJECTED)])).toEqual({
      kind: 'apply',
      reject: [],
      skip: ['a', 'b'],
    });
  });

  it('withdrawn since the list loaded blocks the action', () => {
    expect(planBulkReject([bulk('a', S.NEW, S.WITHDRAWN)])).toMatchObject({
      kind: 'refuse',
      code: ErrorCode.APPLICATIONS_NOT_REJECTABLE,
    });
  });

  it('E28 / S21 / G-5 — one’s own application in the selection refuses the whole action', () => {
    expect(planBulkReject([bulk('a', S.NEW), bulk('b', S.NEW, S.NEW, true)])).toEqual({
      kind: 'refuse',
      code: ErrorCode.OWN_APPLICATION,
    });
  });
});

describe('one’s own application (G-3, G-6)', () => {
  const app = { emailNorm: 'karim@school.example', phoneNorm: '+201112223334' };

  it('S21 — matched by the linked employee’s phone (another email), or by email', () => {
    expect(isOwnApplication({ emailNorm: 'other@x.test', phoneNorm: '+201112223334' }, app)).toBe(true);
    expect(isOwnApplication({ emailNorm: 'karim@school.example', phoneNorm: null }, app)).toBe(true);
  });

  it('E30 / G-3 — a user with no linked employee is never matched', () => {
    expect(isOwnApplication(null, app)).toBe(false);
  });

  it('NULL on either side never matches: a deleted application (email and phone NULL) is nobody’s', () => {
    expect(isOwnApplication({ emailNorm: null, phoneNorm: null }, { emailNorm: null, phoneNorm: null })).toBe(false);
    expect(isOwnApplication(app, { emailNorm: null, phoneNorm: null })).toBe(false);
    expect(isOwnApplication({ emailNorm: null, phoneNorm: '+201000000000' }, app)).toBe(false);
  });
});

describe('ratings (E31, S22)', () => {
  it('the average to one decimal: 4 and 2 → 3.0; 5 and 2 → 3.5; 2 alone → 2.0; nobody → null', () => {
    expect(averageStars([4, 2])).toBe(3);
    expect(averageStars([5, 2])).toBe(3.5);
    expect(averageStars([2])).toBe(2);
    expect(averageStars([4, 4, 5])).toBe(4.3);
    expect(averageStars([])).toBeNull();
  });
});
