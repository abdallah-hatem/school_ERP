import {
  ApplicationStage,
  DECISION_STAGES,
  ErrorCode,
  IN_PROGRESS_STAGES,
  RECRUITMENT_LIMITS,
  type ApplicationActions,
  type MoveTargetStage,
} from '@school-erp/shared';

/*
 * The pipeline's rules (§12 → Working through applications, spec → The pipeline; plan T5). Pure: no
 * database, no clock, no request — the services pass in what the row holds.
 */

// ── The stage table ─────────────────────────────────────────────────────────

/**
 * Where a **move** may go from each stage (spec → Stages and actions): one step forward, one step
 * back. Rejecting, withdrawing and reopening are their own actions (below).
 *
 * ```
 * New ⇄ Shortlisted ⇄ Interview ⇄ Offer ⇄ Hired
 * ```
 *
 * Hired → Offer only while no employee record exists (`APPLICATION_HAS_EMPLOYEE`, edge case 14).
 */
export const MOVES: Readonly<Record<ApplicationStage, readonly MoveTargetStage[]>> = {
  NEW: [ApplicationStage.SHORTLISTED],
  SHORTLISTED: [ApplicationStage.INTERVIEW, ApplicationStage.NEW],
  INTERVIEW: [ApplicationStage.OFFER, ApplicationStage.SHORTLISTED],
  OFFER: [ApplicationStage.HIRED, ApplicationStage.INTERVIEW],
  HIRED: [ApplicationStage.OFFER],
  REJECTED: [],
  WITHDRAWN: [],
};

/** Rejecting and withdrawing are open from New to Offer (spec → Stages and actions); never from Hired. */
export function canDecideFrom(stage: ApplicationStage): boolean {
  return IN_PROGRESS_STAGES.includes(stage);
}

/** A decision stage: reaching one sets "decided at", leaving one clears it (G-8). */
export function isDecision(stage: ApplicationStage): boolean {
  return DECISION_STAGES.includes(stage);
}

// ── One action on one application ───────────────────────────────────────────

/** Do it; do nothing (a second click, or a colleague did the same a second earlier); or refuse. */
export type PipelineOutcome =
  | { kind: 'apply' }
  | { kind: 'noop' }
  | { kind: 'stale' }
  | { kind: 'refuse'; code: ErrorCode };

const APPLY = { kind: 'apply' } as const;
const NOOP = { kind: 'noop' } as const;
const STALE = { kind: 'stale' } as const;
const NOT_ALLOWED = { kind: 'refuse', code: ErrorCode.APPLICATION_MOVE_NOT_ALLOWED } as const;

/** What the server holds when deciding (under the application's row lock). */
export interface PipelineRow {
  stage: ApplicationStage;
  /**
   * The stage the last rejection or withdrawal left (Reopen's target). A reopen keeps it (so a
   * second Reopen finds the application there: a no-op); any move clears it (so a Reopen sent after
   * the application was reopened and moved on is stale, not a no-op).
   */
  decidedFromStage: ApplicationStage | null;
  /** An employee record was created from it (hired only). */
  hasEmployee: boolean;
}

/**
 * Every action sends the stage the screen showed (`fromStage`). The order (spec → What a second
 * click does):
 * 1. already at the target → **no-op** (200, nothing written, no entry);
 * 2. not at `fromStage` → **stale** (409 `APPLICATION_STAGE_CHANGED`, naming who moved it);
 * 3. the target isn't reachable from here → 409 `APPLICATION_MOVE_NOT_ALLOWED` (New → Offer);
 * 4. otherwise it happens.
 */
function decide(row: PipelineRow, fromStage: ApplicationStage, target: ApplicationStage | null, allowed: boolean): PipelineOutcome {
  if (target !== null && row.stage === target) return NOOP;
  if (row.stage !== fromStage) return STALE;
  return allowed ? APPLY : NOT_ALLOWED;
}

/**
 * A move to one of the pipeline's own stages (`MOVES`). Hired → Offer is refused once an employee
 * exists. At Interview, "move to Interview" with a changed date / time or place
 * (`interviewChanged`) is an edit of the interview — applied from a screen that showed Interview,
 * stale from one that didn't; with the same values it stays a no-op.
 */
export function moveOutcome(
  row: PipelineRow,
  fromStage: ApplicationStage,
  to: MoveTargetStage,
  interviewChanged = false,
): PipelineOutcome {
  if (row.stage === to && to === ApplicationStage.INTERVIEW && interviewChanged) {
    return row.stage === fromStage ? APPLY : STALE;
  }
  const outcome = decide(row, fromStage, to, MOVES[row.stage].includes(to));
  if (outcome.kind === 'apply' && row.stage === ApplicationStage.HIRED && row.hasEmployee) {
    return { kind: 'refuse', code: ErrorCode.APPLICATION_HAS_EMPLOYEE };
  }
  return outcome;
}

/** Reject (from New to Offer). Already Rejected → no-op. */
export function rejectOutcome(row: PipelineRow, fromStage: ApplicationStage): PipelineOutcome {
  return decide(row, fromStage, ApplicationStage.REJECTED, canDecideFrom(row.stage));
}

/** Mark withdrawn (from New to Offer). Already Withdrawn → no-op. */
export function withdrawOutcome(row: PipelineRow, fromStage: ApplicationStage): PipelineOutcome {
  return decide(row, fromStage, ApplicationStage.WITHDRAWN, canDecideFrom(row.stage));
}

/** A reopen's verdict: when it applies, the stage it goes back to. */
export type ReopenOutcome = Exclude<PipelineOutcome, { kind: 'apply' }> | { kind: 'apply'; to: ApplicationStage };

/**
 * Reopen a Rejected or Withdrawn application, back to the stage it left (`decidedFromStage`), with
 * the stage the screen showed (Rejected or Withdrawn):
 * - still decided, as the screen showed → back to the stage it left;
 * - already reopened and not moved since (it sits at the stage it left, which a move would have
 *   cleared) → a no-op;
 * - reopened and moved on since, or decided differently → stale (409 naming who and when);
 * - never decided, from a screen that showed its stage → not allowed.
 */
export function reopenOutcome(row: PipelineRow, fromStage: ApplicationStage): ReopenOutcome {
  if (isDecisionLeft(row.stage)) {
    if (row.stage !== fromStage) return STALE;
    return row.decidedFromStage ? { kind: 'apply', to: row.decidedFromStage } : NOT_ALLOWED;
  }
  if (isDecisionLeft(fromStage) && row.decidedFromStage !== null && row.stage === row.decidedFromStage) return NOOP;
  return row.stage === fromStage ? NOT_ALLOWED : STALE;
}

const isDecisionLeft = (s: ApplicationStage) => s === ApplicationStage.REJECTED || s === ApplicationStage.WITHDRAWN;

/**
 * "Decided at" after reaching `to` (G-8): set to `now` on reaching Hired, Rejected or Withdrawn;
 * cleared on leaving one (a reopen, Hired → Back to offer); otherwise unchanged (`undefined`).
 */
export function decidedAtAfter(from: ApplicationStage, to: ApplicationStage, now: Date): Date | null | undefined {
  if (isDecision(to)) return now;
  if (isDecision(from)) return null;
  return undefined;
}

/**
 * What the application's page offers from its stage (the stage table), before permissions. A deleted
 * application offers nothing. An archived job is read-only (G-1) **except Delete now** on a rejected
 * or withdrawn application: a privacy request is honoured on any job (lead, 2026-12-03).
 */
export function availableActions(row: PipelineRow & { deleted: boolean; jobArchived: boolean }): ApplicationActions {
  const decided = isDecisionLeft(row.stage);
  const none = { moves: [], reject: false, withdraw: false, reopen: false, createEmployee: false };
  if (row.deleted) return { ...none, deleteNow: false };
  if (row.jobArchived) return { ...none, deleteNow: decided };
  return {
    moves: MOVES[row.stage].filter((to) => !(row.stage === ApplicationStage.HIRED && to === ApplicationStage.OFFER && row.hasEmployee)),
    reject: canDecideFrom(row.stage),
    withdraw: canDecideFrom(row.stage),
    reopen: decided,
    deleteNow: decided,
    createEmployee: createEmployeeOutcome(row).kind === 'apply',
  };
}

// ── Hired → employee (plan T6) ──────────────────────────────────────────────

/**
 * Whether an employee record may be created from the application now (spec → Hired → employee):
 * already linked → 409 `APPLICATION_ALREADY_LINKED` (the second save; checked first, so a repeat
 * always reads as that); not Hired → 409 `APPLICATION_NOT_HIRED`; else it may — always, with no
 * waiting for a start day (G-2: the employee form's hire-date rule decides at save). The deleted and
 * archived checks come before this (`PipelineService.lockForWrite`).
 */
export function createEmployeeOutcome(row: Pick<PipelineRow, 'stage' | 'hasEmployee'>): PipelineOutcome {
  if (row.hasEmployee) return { kind: 'refuse', code: ErrorCode.APPLICATION_ALREADY_LINKED };
  if (row.stage !== ApplicationStage.HIRED) return { kind: 'refuse', code: ErrorCode.APPLICATION_NOT_HIRED };
  return APPLY;
}

// ── Bulk reject (G-5) ───────────────────────────────────────────────────────

/** One selected row, as the server finds it under the lock. */
export interface BulkRow {
  id: string;
  reference: string;
  /** What the list showed. */
  fromStage: ApplicationStage;
  /** What it is now. */
  stage: ApplicationStage;
  /** The reader's own application (G-6). */
  own: boolean;
}

/** The whole action's verdict: reject these (skipping those), or refuse it all. */
export type BulkRejectPlan =
  | { kind: 'apply'; reject: string[]; skip: string[] }
  | { kind: 'refuse'; code: ErrorCode; references?: string[] };

/**
 * Bulk reject, all or nothing (spec → Bulk reject, G-5), checked in this order:
 * 1. more than 200 → 400 `SELECTION_TOO_LARGE` (before anything else);
 * 2. one's own application in the selection → 409 `OWN_APPLICATION`, none rejected;
 * 3. any row now Hired or Withdrawn, or moved since the list loaded → 409
 *    `APPLICATIONS_NOT_REJECTABLE` naming those references, none rejected;
 * 4. rows already Rejected are skipped (a repeated send, or a colleague's rejection), the rest rejected.
 */
export function planBulkReject(rows: readonly BulkRow[]): BulkRejectPlan {
  if (rows.length > RECRUITMENT_LIMITS.bulkRejectMax) return { kind: 'refuse', code: ErrorCode.SELECTION_TOO_LARGE };
  if (rows.some((r) => r.own)) return { kind: 'refuse', code: ErrorCode.OWN_APPLICATION };
  const skip: string[] = [];
  const reject: string[] = [];
  const blocked: string[] = [];
  for (const row of rows) {
    if (row.stage === ApplicationStage.REJECTED) skip.push(row.id);
    else if (row.stage !== row.fromStage || !canDecideFrom(row.stage)) blocked.push(row.reference);
    else reject.push(row.id);
  }
  if (blocked.length > 0) {
    return { kind: 'refuse', code: ErrorCode.APPLICATIONS_NOT_REJECTABLE, references: blocked.sort() };
  }
  return { kind: 'apply', reject, skip };
}

// ── Ratings ─────────────────────────────────────────────────────────────────

/** The average of the stars, to one decimal (3.5), or null with nobody rating. */
export function averageStars(stars: readonly number[]): number | null {
  if (stars.length === 0) return null;
  const sum = stars.reduce((a, b) => a + b, 0);
  return Math.round((sum / stars.length) * 10) / 10;
}

// ── One's own application (G-3, G-6) ────────────────────────────────────────

/**
 * Whether the application is the reader's own: their linked employee's email or phone (matching
 * forms) equals the application's. Explicit about NULL on both sides: a reader with no linked
 * employee (`own` null) or no email / phone there is never matched, and a deleted application
 * (email and phone NULL) is nobody's.
 */
export function isOwnApplication(
  own: { emailNorm: string | null; phoneNorm: string | null } | null,
  application: { emailNorm: string | null; phoneNorm: string | null },
): boolean {
  if (!own) return false;
  const email = own.emailNorm !== null && application.emailNorm !== null && own.emailNorm === application.emailNorm;
  const phone = own.phoneNorm !== null && application.phoneNorm !== null && own.phoneNorm === application.phoneNorm;
  return email || phone;
}
