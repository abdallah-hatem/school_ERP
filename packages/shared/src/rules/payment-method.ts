import { PaymentMethod } from '../enums';
import type { Piastres } from '../types/common';

/*
 * §3 / §6 payment method (owner 2026-11-30; lead decisions 1–2 of the same day). The API validates
 * with these, the migration's backfill follows the same test, and the employee form shows the same
 * message — one implementation each.
 */

/** The bank details the bank sheet lists (§6). */
export interface BankDetails {
  bankName?: string | null;
  bankAccountNumber?: string | null;
  iban?: string | null;
}

const filled = (v: string | null | undefined) => typeof v === 'string' && v.trim() !== '';

/**
 * Whether the employee can be paid by bank (lead decision 1): an account number or an IBAN is on
 * file. The bank name alone isn't enough to pay anyone. The backfill migration uses the same test.
 */
export function hasBankDetails(v: BankDetails): boolean {
  return filled(v.bankAccountNumber) || filled(v.iban);
}

/**
 * The method an employee gets when none is chosen: Bank with bank details on file, Cash without —
 * the backfill's rule, also used by the API when a caller (an import, an older client) sends no
 * method. The employee form always sends one (Bank by default).
 */
export function defaultPaymentMethod(v: BankDetails): PaymentMethod {
  return hasBankDetails(v) ? PaymentMethod.BANK : PaymentMethod.CASH;
}

/**
 * §3: a Bank employee must have bank details (`BANK_DETAILS_REQUIRED`). Cash needs nothing, and
 * switching to Cash keeps whatever details are on file (lead decision 2). Null: the pair is valid.
 */
export function paymentMethodIssue(method: PaymentMethod, bank: BankDetails): 'bankDetailsRequired' | null {
  return method === PaymentMethod.BANK && !hasBankDetails(bank) ? 'bankDetailsRequired' : null;
}

/** A run's net split by how it is paid (§6): one figure per method, whole piastres. */
export type PaymentSplit = Record<PaymentMethod, { employees: number; net: Piastres }>;

/**
 * Sums per method into a split with every method present (0 where no line has it) — the run page's
 * Net tile and the exports' totals. Bank + cash always equals the run's net (scenario 16), because
 * every line has exactly one method.
 */
export function paymentSplit(
  rows: readonly { paymentMethod: PaymentMethod; employees: number; net: Piastres }[],
): PaymentSplit {
  const split = Object.fromEntries(
    Object.values(PaymentMethod).map((m) => [m, { employees: 0, net: 0 }]),
  ) as PaymentSplit;
  for (const r of rows) {
    split[r.paymentMethod].employees += r.employees;
    split[r.paymentMethod].net += r.net;
  }
  return split;
}
