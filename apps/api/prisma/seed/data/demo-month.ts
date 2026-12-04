import type { AdjustmentType, PenaltyStatus } from '@school-erp/shared';
import type { StageKey } from './lists';
import type { DemoViolationKey } from './types';

/*
 * The demo month — lateness, penalties in every status and a DRAFT payroll run with adjustments.
 * Which month that is, and each penalty's date, come from the calendar (`./calendar.ts`): the month
 * the seed runs in, so the demo always looks live. Nothing here names a year or a month.
 */

/** [employee seed number, accumulated late + early-leave minutes]. */
export const LATENESS: [number, number][] = [
  [7, 45],
  [12, 75],
  [14, 130],
  [15, 20],
  [16, 95],
  [18, 200],
  [20, 60],
  [21, 15],
  [22, 110],
  [24, 35],
  [26, 180],
  [29, 50],
  [30, 140],
  [33, 10],
  [37, 0],
];

export interface SeedPenalty {
  employee: number;
  violation: DemoViolationKey;
  /**
   * Its day in the demo month as the demo was written (`SPREAD`, 2–16). The calendar turns it into
   * the date (`demoDate`): this day once it is past, else squeezed, in order, into the days before
   * today — so the same order and the same same-day pairs, never a future date.
   */
  day: number;
  /**
   * Where it ends up (§4 two steps, owner 2026-11-21). Recorded by the system, a penalty in a stage
   * with a demo stage head starts PENDING_REVIEW and is reviewed by that head (`STAGE_HEADS`); in a
   * stage without one it starts WAITING_HR. REJECTED needs `rejectedAt` and `rejectReason`.
   */
  status: PenaltyStatus;
  /** The stage where it happened — only for an employee with several stages (else their only one). */
  stage?: StageKey;
  note?: string;
  cancelReason?: string;
  rejectedAt?: 'REVIEW' | 'HR';
  rejectReason?: string;
}

/**
 * Demo stage heads (owner 2026-11-21): a sign-in account with the Stage head role for these
 * employees (the vice principals of primary and prep), so the demo has penalties waiting for a
 * stage review. Kindergarten has none: its penalties go straight to HR. Email `<key>@school.local`,
 * the admin's password (`SEED_ADMIN_PASSWORD`).
 */
export const STAGE_HEADS: { employee: number; email: string; name: string }[] = [
  { employee: 3, email: 'primary.head@school.local', name: 'Khaled Mostafa Hassan' },
  { employee: 4, email: 'prep.head@school.local', name: 'Hoda Abdelaziz Fathy' },
];

/**
 * Recorded in date order and approved through the penalties service, so repeats get their level
 * from the earlier approved ones (employee 14 reaches level 3, employee 16 level 2 plus a pending
 * third, employee 12 levels 1 and 2 on the same day). Never hard-coded levels.
 */
export const PENALTIES: SeedPenalty[] = [
  { employee: 33, violation: 'chewing-gum', day: 2, status: 'APPROVED' },
  { employee: 14, violation: 'unexcused-absence', day: 3, status: 'APPROVED' },
  { employee: 16, violation: 'late-to-class', day: 4, status: 'APPROVED', stage: 'primary' },
  { employee: 20, violation: 'phone-in-class', day: 5, status: 'APPROVED' },
  // Twice on the same day: recorded and approved in this order → levels 1 then 2 (§4). Late to
  // class can repeat in a day; a once-per-day violation would refuse the second one.
  { employee: 12, violation: 'late-to-class', day: 6, status: 'APPROVED' },
  {
    employee: 12,
    violation: 'late-to-class',
    day: 6,
    status: 'APPROVED',
    note: 'المرة الثانية في نفس اليوم',
  },
  {
    employee: 30,
    violation: 'dress',
    day: 8,
    status: 'CANCELLED',
    cancelReason: 'سُجّلت على موظف آخر بالخطأ',
  },
  { employee: 21, violation: 'dress', day: 9, status: 'APPROVED' },
  { employee: 14, violation: 'unexcused-absence', day: 10, status: 'APPROVED' },
  // No stage head for "none": straight to Waiting for HR.
  { employee: 26, violation: 'not-signing-attendance', day: 11, status: 'WAITING_HR' },
  // Reviewed by the primary head, waiting for HR.
  { employee: 18, violation: 'phone-in-class', day: 11, status: 'WAITING_HR' },
  // Rejected at the stage review, and at HR — the reasons show on the penalty and its history.
  {
    employee: 20,
    violation: 'dress',
    day: 13,
    status: 'REJECTED',
    rejectedAt: 'REVIEW',
    rejectReason: 'كان يرتدي الزي الرياضي لحصة التربية الرياضية',
  },
  {
    employee: 37,
    violation: 'chewing-gum',
    day: 13,
    status: 'REJECTED',
    rejectedAt: 'HR',
    rejectReason: 'لا يوجد شاهد على المخالفة',
  },
  // The multi-stage teacher (primary, also teaches in prep): a prep penalty waits for the prep
  // head — the primary head never sees it.
  { employee: 16, violation: 'phone-in-class', day: 14, status: 'PENDING_REVIEW', stage: 'prep' },
  { employee: 16, violation: 'late-to-class', day: 12, status: 'APPROVED', stage: 'primary' },
  {
    employee: 16,
    violation: 'late-to-class',
    day: 15,
    status: 'PENDING_REVIEW',
    stage: 'primary',
    note: 'المرة الثالثة هذا الشهر',
  },
  { employee: 14, violation: 'unexcused-absence', day: 16, status: 'APPROVED' },
];

export interface SeedAdjustment {
  employee: number;
  type: AdjustmentType;
  /** Piastres. */
  amount: number;
  reason: string;
}

export const ADJUSTMENTS: SeedAdjustment[] = [
  { employee: 8, type: 'ADDITION', amount: 75_000, reason: 'تغطية حصص إضافية هذا الشهر' },
  { employee: 22, type: 'DEDUCTION', amount: 30_000, reason: 'سداد سلفة على الراتب' },
];
