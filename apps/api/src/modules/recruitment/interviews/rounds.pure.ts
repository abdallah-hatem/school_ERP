import {
  ApplicationStage,
  ErrorCode,
  InterviewRoundResult,
  type InterviewRound,
  type InterviewRoundInterviewer,
  type InterviewRoundSummary,
  type InterviewTypeRef,
} from '@school-erp/shared';

/*
 * Interview rounds' rules (owner, 2026-12-05; plan docs/plans/2026-12-05-interview-rounds.md): which
 * number each round has, the list's one-line summary, and what a write does with what it finds under
 * the lock. Pure — the service reads and writes.
 */

/** A round as the rules see it, in the order the repository reads them (date, then added). */
export interface RoundForRules {
  id: string;
  cancelledAt: Date | null;
  result: InterviewRoundResult;
  scheduledAt: Date | null;
  type: InterviewTypeRef | null;
}

/**
 * "Round 2": the rounds not cancelled, counted in date order (then the order added); a cancelled
 * round has no number. `ordered` is already in that order.
 */
export function roundNumbers(ordered: readonly Pick<RoundForRules, 'id' | 'cancelledAt'>[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  let n = 0;
  for (const round of ordered) out.set(round.id, round.cancelledAt ? null : ++n);
  return out;
}

/**
 * The list's line for an Interview application: the first round still Scheduled (its time may have
 * passed without a result — it is still the one to deal with), else the last round with its result.
 * Null with no round that isn't cancelled.
 */
export function roundSummary(ordered: readonly RoundForRules[]): InterviewRoundSummary | null {
  const live = ordered.filter((r) => !r.cancelledAt);
  if (live.length === 0) return null;
  const index = live.findIndex((r) => r.result === InterviewRoundResult.SCHEDULED);
  const at = index >= 0 ? index : live.length - 1;
  const round = live[at];
  return {
    number: at + 1,
    of: live.length,
    type: round.type,
    scheduledAt: round.scheduledAt ? round.scheduledAt.toISOString() : null,
    result: round.result,
  };
}

/** What a round write does: go ahead, nothing (a repeat), or refuse. */
export type RoundOutcome =
  | { kind: 'apply' }
  | { kind: 'noop' }
  | { kind: 'stale' }
  | { kind: 'refuse'; code: ErrorCode };

/**
 * One round write (edit, result, cancel) decided under the application's and the round's locks, in
 * this order:
 * 1. the application isn't at Interview → 409 `APPLICATION_NOT_AT_INTERVIEW`;
 * 2. the round is cancelled → cancel again is a no-op; anything else 409 `INTERVIEW_ROUND_CANCELLED`;
 * 3. what was sent is what is there already → a no-op (a double click, or a colleague who did the
 *    same a second earlier), whatever version the screen had;
 * 4. the screen's version isn't the round's → stale (409 `INTERVIEW_ROUND_CHANGED`, naming who);
 * 5. otherwise it happens.
 */
export function roundWriteOutcome(input: {
  stage: ApplicationStage;
  cancelled: boolean;
  action: 'edit' | 'result' | 'cancel';
  /** The sent values equal the round's (for cancel: always false — rule 2 covers the repeat). */
  same: boolean;
  version: number;
  sentVersion: number;
}): RoundOutcome {
  if (input.stage !== ApplicationStage.INTERVIEW) return { kind: 'refuse', code: ErrorCode.APPLICATION_NOT_AT_INTERVIEW };
  if (input.cancelled) {
    return input.action === 'cancel' ? { kind: 'noop' } : { kind: 'refuse', code: ErrorCode.INTERVIEW_ROUND_CANCELLED };
  }
  if (input.same) return { kind: 'noop' };
  if (input.version !== input.sentVersion) return { kind: 'stale' };
  return { kind: 'apply' };
}

/** Adding a round: only at Interview, and at most `max` rounds (cancelled ones count: they stay). */
export function addRoundOutcome(stage: ApplicationStage, count: number, max: number): RoundOutcome {
  if (stage !== ApplicationStage.INTERVIEW) return { kind: 'refuse', code: ErrorCode.APPLICATION_NOT_AT_INTERVIEW };
  if (count >= max) return { kind: 'refuse', code: ErrorCode.INTERVIEW_ROUNDS_FULL };
  return { kind: 'apply' };
}

/** The same staff members, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/**
 * Moving one round type up or down the list: the ids in their new order, or null when it is already
 * first (up) or last (down) — a no-op. `ordered` is the whole list in its order.
 */
export function movedOrder(ordered: readonly string[], id: string, direction: 'up' | 'down'): string[] | null {
  const at = ordered.indexOf(id);
  if (at < 0) return null;
  const to = direction === 'up' ? at - 1 : at + 1;
  if (to < 0 || to >= ordered.length) return null;
  const next = [...ordered];
  next[at] = ordered[to]!;
  next[to] = id;
  return next;
}

/** A round row as read (`RoundsRepository`), the shape `presentRounds` needs. */
export interface RoundRowLike extends RoundForRules {
  place: string | null;
  note: string | null;
  version: number;
  updatedAt: Date;
  cancelledBy: { name: string } | null;
  updatedBy: { name: string } | null;
  interviewers: { employee: InterviewRoundInterviewer }[];
}

/**
 * An application's rounds as its page shows them, numbered (`roundNumbers`), in the order read.
 * `seesEmployees` (`hr.employees.view`): without it an interviewer is their display name only — no
 * employee code (cold review, 2026-12-05).
 */
export function presentRounds(ordered: readonly RoundRowLike[], seesEmployees: boolean): InterviewRound[] {
  const numbers = roundNumbers(ordered);
  return ordered.map((r) => ({
    id: r.id,
    number: numbers.get(r.id) ?? null,
    type: r.type,
    scheduledAt: r.scheduledAt ? r.scheduledAt.toISOString() : null,
    place: r.place,
    interviewers: r.interviewers.map(({ employee: e }) => ({ id: e.id, code: seesEmployees ? e.code : null, nameEn: e.nameEn, nameAr: e.nameAr })),
    result: r.result,
    note: r.note,
    cancelled: r.cancelledAt ? { by: r.cancelledBy?.name ?? null, at: r.cancelledAt.toISOString() } : null,
    updated: { by: r.updatedBy?.name ?? null, at: r.updatedAt.toISOString() },
    version: r.version,
  }));
}
