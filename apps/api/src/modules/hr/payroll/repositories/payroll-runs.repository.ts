import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '@prisma/client';
import {
  PAGINATION,
  PAYROLL_PAGINATION,
  PayrollFlag,
  PayrollStatus,
  type AdjustmentType,
  type InsuranceStatus,
  type Paginated,
  type PaymentMethod,
  type PayrollTotals,
  type WorkSystem,
} from '@school-erp/shared';
import { BaseRepository } from '../../../../common/repositories/base.repository';
import { DatabaseService } from '../../../../database/database.service';
import type { DbAdapter, DbClient } from '../../../../database/transactions';
import { searchWhere } from '../../../../common/repositories/search';

export const RUN_SELECT = {
  id: true,
  month: true,
  status: true,
  approvedAt: true,
  calculatedAt: true,
  payslipShareMethod: true,
  transferredAt: true,
  returnedAt: true,
  returnReason: true,
} satisfies Prisma.PayrollRunSelect;

export type RunRow = Prisma.PayrollRunGetPayload<{ select: typeof RUN_SELECT }>;

export const LINE_SELECT = {
  id: true,
  employeeId: true,
  employeeCode: true,
  nameEn: true,
  nameAr: true,
  nationalId: true,
  departmentId: true,
  departmentNameEn: true,
  departmentNameAr: true,
  basicSalary: true,
  workSystem: true,
  monthSalary: true,
  dayValue: true,
  penaltyDays: true,
  penaltyAmount: true,
  penaltyDaysAmount: true,
  latenessMinutes: true,
  latenessGraceMinutes: true,
  latenessDays: true,
  latenessAmount: true,
  adjustmentAdditions: true,
  adjustmentDeductions: true,
  net: true,
  paymentMethod: true,
  flags: true,
} satisfies Prisma.PayrollLineSelect;

export type LineRow = Prisma.PayrollLineGetPayload<{ select: typeof LINE_SELECT }>;

export const ADJUSTMENT_SELECT = {
  id: true,
  employeeId: true,
  type: true,
  amount: true,
  reason: true,
  createdAt: true,
  employee: { select: { code: true, nameEn: true, nameAr: true } },
} satisfies Prisma.PayrollAdjustmentSelect;

export type AdjustmentRow = Prisma.PayrollAdjustmentGetPayload<{
  select: typeof ADJUSTMENT_SELECT;
}>;

export const EMPLOYEE_LINE_SELECT = {
  id: true,
  net: true,
  run: { select: { id: true, month: true, status: true } },
} satisfies Prisma.PayrollLineSelect;

export type EmployeeLineRow = Prisma.PayrollLineGetPayload<{
  select: typeof EMPLOYEE_LINE_SELECT;
}>;

/** Everything a line stores: the employee snapshot plus the calculated amounts. */
export interface LineData {
  employeeId: string;
  employeeCode: string;
  nameEn: string;
  nameAr: string;
  nationalId: string | null;
  departmentId: string;
  departmentNameEn: string;
  departmentNameAr: string;
  basicSalary: number;
  workSystem: WorkSystem;
  monthSalary: number;
  dayValue: number;
  penaltyDays: number;
  penaltyAmount: number;
  /** The day-priced part of penaltyAmount (spec 2026-11-25). */
  penaltyDaysAmount: number;
  latenessMinutes: number;
  /** The lateness grace in force at this calculation (§5). */
  latenessGraceMinutes: number;
  latenessDays: number;
  latenessAmount: number;
  adjustmentAdditions: number;
  adjustmentDeductions: number;
  net: number;
  flags: PayrollFlag[];
  /** The employee's social insurance (§3), retaken at approval; accounting's taxes use it (§10). */
  insuranceStatus: InsuranceStatus;
  insuredSalary: number | null;
  /** The employee's payment method at this calculation (§6): which export lists the line. */
  paymentMethod: PaymentMethod;
}

/** A cash list row (§6): the line's snapshot and net. */
export const CASH_LIST_SELECT = {
  employeeCode: true,
  nameEn: true,
  nameAr: true,
  departmentNameEn: true,
  departmentNameAr: true,
  net: true,
} satisfies Prisma.PayrollLineSelect;

export type CashListRow = Prisma.PayrollLineGetPayload<{ select: typeof CASH_LIST_SELECT }>;

/**
 * What accounting reads of an approved line (§10). Kept apart from `LINE_SELECT`: HR's own
 * line responses don't carry the insurance.
 */
export const ACCOUNTING_LINE_SELECT = {
  employeeId: true,
  employeeCode: true,
  nameEn: true,
  nameAr: true,
  net: true,
  insuranceStatus: true,
  insuredSalary: true,
} satisfies Prisma.PayrollLineSelect;

export type AccountingLineSource = Prisma.PayrollLineGetPayload<{ select: typeof ACCOUNTING_LINE_SELECT }>;

/** How an approved line's net was reached, for accounting's HR-style payroll view (§10). */
export const ACCOUNTING_BREAKDOWN_SELECT = {
  employeeId: true,
  departmentNameEn: true,
  departmentNameAr: true,
  monthSalary: true,
  penaltyDays: true,
  penaltyAmount: true,
  latenessDays: true,
  latenessAmount: true,
  adjustmentAdditions: true,
  adjustmentDeductions: true,
} satisfies Prisma.PayrollLineSelect;

export type AccountingBreakdownSource = Prisma.PayrollLineGetPayload<{ select: typeof ACCOUNTING_BREAKDOWN_SELECT }>;

export interface LineFilter {
  search?: string;
  departmentId?: string;
  flagged?: boolean;
  /** Lines paid this way — among those whose pay the viewer sees (the method is salary data). */
  paymentMethod?: PaymentMethod;
}

/**
 * "Flagged" as a viewer may know it (owner Q9, review 2026-11-26): every flag on the lines whose pay
 * they see (`salaryScope` undefined: all of them); elsewhere only PENDING_PENALTIES — NET_FLOORED
 * there would tell them the pay is below the deductions they see on the penalties.
 */
export function flaggedWhere(salaryScope: Prisma.EmployeeWhereInput | undefined): Prisma.PayrollLineWhereInput {
  if (!salaryScope) return { flags: { isEmpty: false } };
  return {
    OR: [{ flags: { has: PayrollFlag.PENDING_PENALTIES } }, { flags: { isEmpty: false }, employee: salaryScope }],
  };
}

/** The run's lines matching `filter` within `scope`: code, either name or national id; a department; flagged. */
function lineWhere(
  runId: string,
  filter: LineFilter,
  scope: Prisma.EmployeeWhereInput,
  salaryScope?: Prisma.EmployeeWhereInput,
): Prisma.PayrollLineWhereInput {
  const where: Prisma.PayrollLineWhereInput = { runId, employee: scope };
  if (filter.departmentId) where.departmentId = filter.departmentId;
  const and: Prisma.PayrollLineWhereInput[] = [];
  // §6: the method is salary-type (§3) — a line whose pay the viewer can't see never matches, so the
  // filter can't tell them how anyone is paid.
  if (filter.paymentMethod) {
    and.push(salaryScope ? { paymentMethod: filter.paymentMethod, employee: salaryScope } : { paymentMethod: filter.paymentMethod });
  }
  if (filter.flagged !== undefined) {
    const flagged = flaggedWhere(salaryScope);
    and.push(filter.flagged ? flagged : { NOT: flagged });
  }
  const searched = searchWhere(filter.search);
  if (searched) and.push({ OR: searched.OR });
  if (and.length) where.AND = and;
  return where;
}

/** A line's new adjustment sums, net and flags after its adjustments changed. */
export type LineAdjustmentUpdate = Pick<
  LineData,
  'adjustmentAdditions' | 'adjustmentDeductions' | 'net' | 'flags'
>;

type Tx = DbClient;

const EMPTY_TOTALS: PayrollTotals = {
  employees: 0,
  monthSalary: 0,
  penaltyAmount: 0,
  latenessAmount: 0,
  adjustmentAdditions: 0,
  adjustmentDeductions: 0,
  net: 0,
  flagged: 0,
};

/**
 * Payroll runs, their lines and adjustments (§6). Every write to a run happens in a transaction
 * that first claims the run row with a conditional update (`where status = DRAFT`): concurrent
 * writes on one run are serialised, and nothing is written once it is APPROVED.
 */
@Injectable()
export class PayrollRunsRepository extends BaseRepository<
  RunRow,
  Prisma.PayrollRunUncheckedCreateInput,
  Prisma.PayrollRunUncheckedUpdateInput
> {
  constructor(
    databaseService: DatabaseService,
    private readonly txHost: TransactionHost<DbAdapter>,
  ) {
    super(databaseService, 'payrollRun');
  }

  /** The open transaction when there is one (an audited request, audit D2), else the plain client. */
  private get db(): DbClient {
    return this.txHost.tx;
  }

  list(page: number | undefined, limit: number | undefined) {
    return this.findAllWithPagination(page, limit, undefined, undefined, {
      select: RUN_SELECT,
      orderBy: { month: 'desc' },
      maxLimit: PAYROLL_PAGINATION.maxLimit,
    });
  }

  findRun(id: string): Promise<RunRow | null> {
    return this.db.payrollRun.findUnique({ where: { id }, select: RUN_SELECT });
  }

  findByMonth(month: string): Promise<RunRow | null> {
    return this.db.payrollRun.findUnique({ where: { month }, select: RUN_SELECT });
  }

  /** Every run of a calendar year (`YYYY-…` months), January first: month and status only. */
  findInYear(year: number): Promise<{ month: string; status: PayrollStatus }[]> {
    return this.db.payrollRun.findMany({
      where: { month: { startsWith: `${year}-` } },
      select: { month: true, status: true },
      orderBy: { month: 'asc' },
    });
  }

  /**
   * Totals of each run from its lines — all of them, or those of the employees in `scope` (R5) —
   * one aggregate query each kind.
   */
  async totalsFor(
    runIds: readonly string[],
    scope: Prisma.EmployeeWhereInput = {},
    /** The viewer's salary scope (undefined: every line's pay): what "flagged" may count. */
    salaryScope?: Prisma.EmployeeWhereInput,
  ): Promise<Map<string, PayrollTotals>> {
    const totals = new Map<string, PayrollTotals>(runIds.map((id) => [id, { ...EMPTY_TOTALS }]));
    if (!runIds.length) return totals;
    const ids = [...runIds];
    const [sums, flagged] = await Promise.all([
      this.db.payrollLine.groupBy({
        by: ['runId'],
        where: { runId: { in: ids }, employee: scope },
        _count: { _all: true },
        _sum: {
          monthSalary: true,
          penaltyAmount: true,
          latenessAmount: true,
          adjustmentAdditions: true,
          adjustmentDeductions: true,
          net: true,
        },
      }),
      this.db.payrollLine.groupBy({
        by: ['runId'],
        where: { AND: [{ runId: { in: ids }, employee: scope }, flaggedWhere(salaryScope)] },
        _count: { _all: true },
      }),
    ]);
    for (const s of sums) {
      totals.set(s.runId, {
        employees: s._count._all,
        monthSalary: s._sum.monthSalary ?? 0,
        penaltyAmount: s._sum.penaltyAmount ?? 0,
        latenessAmount: s._sum.latenessAmount ?? 0,
        adjustmentAdditions: s._sum.adjustmentAdditions ?? 0,
        adjustmentDeductions: s._sum.adjustmentDeductions ?? 0,
        net: s._sum.net ?? 0,
        flagged: 0,
      });
    }
    for (const f of flagged) totals.get(f.runId)!.flagged = f._count._all;
    return totals;
  }

  /** The run's lines matching `filter`, of the employees in `scope` (R5; `{}`: all). */
  findLines(
    runId: string,
    filter: LineFilter = {},
    scope: Prisma.EmployeeWhereInput = {},
  ): Promise<LineRow[]> {
    return this.db.payrollLine.findMany({
      where: lineWhere(runId, filter, scope),
      select: LINE_SELECT,
      orderBy: { employeeCode: 'asc' },
    });
  }

  /** One page of the lines matching `filter` (by code; `limit` ≤ 500), and how many match. */
  async findLinesPage(
    runId: string,
    filter: LineFilter,
    scope: Prisma.EmployeeWhereInput,
    page: number = PAGINATION.defaultPage,
    limit: number = PAGINATION.defaultLimit,
    salaryScope?: Prisma.EmployeeWhereInput,
  ): Promise<{ rows: LineRow[]; total: number; page: number; limit: number }> {
    const take = Math.min(Math.max(1, limit), PAYROLL_PAGINATION.maxLimit);
    const current = Math.max(1, page);
    const where = lineWhere(runId, filter, scope, salaryScope);
    const [rows, total] = await Promise.all([
      this.db.payrollLine.findMany({
        where,
        select: LINE_SELECT,
        orderBy: { employeeCode: 'asc' },
        skip: (current - 1) * take,
        take,
      }),
      this.db.payrollLine.count({ where }),
    ]);
    return { rows, total, page: current, limit: take };
  }

  /** The net and line count of the run's lines in `scope`, per payment method (§6 split). */
  async netByPaymentMethod(
    runId: string,
    scope: Prisma.EmployeeWhereInput = {},
  ): Promise<{ paymentMethod: PaymentMethod; employees: number; net: number }[]> {
    const groups = await this.db.payrollLine.groupBy({
      by: ['paymentMethod'],
      where: { runId, employee: scope },
      _count: { _all: true },
      _sum: { net: true },
    });
    return groups.map((g) => ({ paymentMethod: g.paymentMethod, employees: g._count._all, net: g._sum.net ?? 0 }));
  }

  /** One page of the run's Cash lines (by code, `limit` ≤ 500), how many there are and their total net. */
  async findCashListPage(
    runId: string,
    page: number = PAGINATION.defaultPage,
    limit: number = PAYROLL_PAGINATION.maxLimit,
  ): Promise<{ rows: CashListRow[]; total: number; page: number; limit: number; totalNet: number }> {
    const take = Math.min(Math.max(1, limit), PAYROLL_PAGINATION.maxLimit);
    const current = Math.max(1, page);
    const where: Prisma.PayrollLineWhereInput = { runId, paymentMethod: 'CASH' };
    const [rows, sum] = await Promise.all([
      this.db.payrollLine.findMany({
        where,
        select: CASH_LIST_SELECT,
        orderBy: { employeeCode: 'asc' },
        skip: (current - 1) * take,
        take,
      }),
      this.db.payrollLine.aggregate({ where, _count: { _all: true }, _sum: { net: true } }),
    ]);
    return { rows, total: sum._count._all, page: current, limit: take, totalNet: sum._sum.net ?? 0 };
  }

  /** Every Cash line of the run, by code (the cash list's Excel export). */
  findCashList(runId: string): Promise<CashListRow[]> {
    return this.db.payrollLine.findMany({
      where: { runId, paymentMethod: 'CASH' },
      select: CASH_LIST_SELECT,
      orderBy: { employeeCode: 'asc' },
    });
  }

  /** Lines in `scope` whose last calculation flagged PENDING penalties. */
  countPendingPenaltyLines(runId: string, scope: Prisma.EmployeeWhereInput = {}): Promise<number> {
    return this.db.payrollLine.count({
      where: { runId, employee: scope, flags: { has: PayrollFlag.PENDING_PENALTIES } },
    });
  }

  /** Every line of a run as accounting reads it (§10), with the insurance taken at approval. */
  findAccountingLines(runId: string): Promise<AccountingLineSource[]> {
    return this.db.payrollLine.findMany({
      where: { runId },
      select: ACCOUNTING_LINE_SELECT,
      orderBy: { employeeCode: 'asc' },
    });
  }

  /**
   * Accounting sent an APPROVED run back (§10): a DRAFT again, unlocked, with the reason. Only while
   * it isn't transferred. False when the run was no longer approved-and-not-transferred (nothing written).
   */
  async returnToDraft(runId: string, reason: string): Promise<boolean> {
    const { count } = await this.db.payrollRun.updateMany({
      where: { id: runId, status: PayrollStatus.APPROVED, transferredAt: null },
      data: {
        status: PayrollStatus.DRAFT,
        approvedAt: null,
        approvedById: null,
        returnedAt: new Date(),
        returnReason: reason,
      },
    });
    return count === 1;
  }

  /** Accounting marked an APPROVED run's salaries transferred. False when it wasn't approved or already was. */
  async markTransferred(runId: string, at: Date): Promise<boolean> {
    const { count } = await this.db.payrollRun.updateMany({
      where: { id: runId, status: PayrollStatus.APPROVED, transferredAt: null },
      data: { transferredAt: at },
    });
    return count === 1;
  }

  findAccountingBreakdowns(runId: string): Promise<AccountingBreakdownSource[]> {
    return this.db.payrollLine.findMany({ where: { runId }, select: ACCOUNTING_BREAKDOWN_SELECT });
  }

  /** One line, or null when unknown or its employee is outside `scope` (R5 — the caller 404s). */
  findLine(
    runId: string,
    lineId: string,
    scope: Prisma.EmployeeWhereInput = {},
  ): Promise<LineRow | null> {
    return this.db.payrollLine.findFirst({
      where: { id: lineId, runId, employee: scope },
      select: LINE_SELECT,
    });
  }

  findLineByEmployee(runId: string, employeeId: string): Promise<LineRow | null> {
    return this.db.payrollLine.findUnique({
      where: { runId_employeeId: { runId, employeeId } },
      select: LINE_SELECT,
    });
  }

  /** One employee's lines across runs, newest month first (one query + one count). */
  async listEmployeeLines(
    employeeId: string,
    page: number = PAGINATION.defaultPage,
    limit: number = PAGINATION.defaultLimit,
  ): Promise<Paginated<EmployeeLineRow>> {
    const take = Math.min(Math.max(1, limit), PAYROLL_PAGINATION.maxLimit);
    const current = Math.max(1, page);
    const where: Prisma.PayrollLineWhereInput = { employeeId };
    const [data, total] = await Promise.all([
      this.db.payrollLine.findMany({
        where,
        select: EMPLOYEE_LINE_SELECT,
        orderBy: { run: { month: 'desc' } },
        skip: (current - 1) * take,
        take,
      }),
      this.db.payrollLine.count({ where }),
    ]);
    return {
      data,
      total,
      page: current,
      limit: take,
      hasNextPage: current * take < total,
      hasPreviousPage: current > 1,
    };
  }

  /** The run's adjustments (one employee's, with `employeeId`), of the employees in `scope`. */
  findAdjustments(
    runId: string,
    employeeId?: string,
    scope: Prisma.EmployeeWhereInput = {},
  ): Promise<AdjustmentRow[]> {
    return this.db.payrollAdjustment.findMany({
      where: { runId, employee: scope, ...(employeeId ? { employeeId } : {}) },
      select: ADJUSTMENT_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  /** The run's adjustments of `employeeIds` (a page of lines), of the employees in `scope`, oldest first. */
  findAdjustmentsOf(
    runId: string,
    employeeIds: readonly string[],
    scope: Prisma.EmployeeWhereInput = {},
  ): Promise<AdjustmentRow[]> {
    if (!employeeIds.length) return Promise.resolve([]);
    return this.db.payrollAdjustment.findMany({
      where: { runId, employeeId: { in: [...employeeIds] }, employee: scope },
      select: ADJUSTMENT_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * The run's adjustments, of the employees in `scope`, whose employee has no line in the run
   * (deactivated, removed on recalculation) — kept on record, not counted. Oldest first.
   */
  findNotAppliedAdjustments(runId: string, scope: Prisma.EmployeeWhereInput = {}): Promise<AdjustmentRow[]> {
    return this.db.payrollAdjustment.findMany({
      where: { runId, employee: { AND: [scope, { payrollLines: { none: { runId } } }] } },
      select: ADJUSTMENT_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Whether `userId` made an adjustment on `employeeId`'s line of the run (§6 separation of duties). */
  async hasAdjustmentBy(runId: string, employeeId: string, userId: string): Promise<boolean> {
    const count = await this.db.payrollAdjustment.count({
      where: { runId, employeeId, createdById: userId },
    });
    return count > 0;
  }

  findAdjustment(runId: string, adjustmentId: string): Promise<AdjustmentRow | null> {
    return this.db.payrollAdjustment.findFirst({
      where: { id: adjustmentId, runId },
      select: ADJUSTMENT_SELECT,
    });
  }

  /**
   * A DRAFT run with its lines, in one transaction. Returns null when the month already has a run
   * (the unique month decides between two concurrent creates).
   */
  async createRun(
    month: string,
    createdById: string | null,
    lines: LineData[],
  ): Promise<string | null> {
    try {
      return await this.txHost.withTransaction(async () => {
      const tx = this.txHost.tx;
        const run = await tx.payrollRun.create({
          data: { month, createdById, status: PayrollStatus.DRAFT },
          select: { id: true },
        });
        if (lines.length) {
          await tx.payrollLine.createMany({ data: lines.map((l) => ({ ...l, runId: run.id })) });
        }
        return run.id;
      });
    } catch (error) {
      // not reported: a duplicate (P2002) is the month's run made meanwhile — the caller's answer; anything else is re-thrown.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  /**
   * Rebuilds a DRAFT run's lines: employees no longer in `lines` are removed, the rest updated
   * (same line id) or added. With `approvedById` set, the run is APPROVED in the same transaction. Returns false
   * when the run was no longer DRAFT (nothing written).
   */
  async replaceLines(
    runId: string,
    lines: LineData[],
    approve?: { approvedById: string | null },
  ): Promise<boolean> {
    return this.txHost.withTransaction(async () => {
      const tx = this.txHost.tx;
      if (!(await this.claimDraft(tx, runId))) return false;
      // Upsert by employee so a line keeps its id across recalculations.
      await tx.payrollLine.deleteMany({
        where: { runId, employeeId: { notIn: lines.map((l) => l.employeeId) } },
      });
      for (const line of lines) {
        await tx.payrollLine.upsert({
          where: { runId_employeeId: { runId, employeeId: line.employeeId } },
          create: { ...line, runId },
          update: line,
          select: { id: true },
        });
      }
      await tx.payrollRun.update({
        where: { id: runId },
        data: {
          calculatedAt: new Date(),
          // Calculated now: its payslip splits day shares by largest remainder (owner Q14).
          payslipShareMethod: 'LARGEST_REMAINDER',
          ...(approve
            ? {
                status: PayrollStatus.APPROVED,
                approvedById: approve.approvedById,
                approvedAt: new Date(),
                // Approved again after Accounting sent it back: the return is dealt with.
                returnedAt: null,
                returnReason: null,
              }
            : {}),
        },
        select: { id: true },
      });
      return true;
    });
  }

  /**
   * Adds an adjustment and updates its employee's line from all of that employee's adjustments
   * (`recompute`). Returns false when the run was no longer DRAFT.
   */
  async addAdjustment(
    runId: string,
    data: { employeeId: string; type: AdjustmentType; amount: number; reason: string },
    createdById: string | null,
    recompute: (line: LineRow, adjustments: AdjustmentRow[]) => LineAdjustmentUpdate,
  ): Promise<boolean> {
    return this.txHost.withTransaction(async () => {
      const tx = this.txHost.tx;
      if (!(await this.claimDraft(tx, runId))) return false;
      await tx.payrollAdjustment.create({
        data: { ...data, runId, createdById },
        select: { id: true },
      });
      await this.updateLineAdjustments(tx, runId, data.employeeId, recompute);
      return true;
    });
  }

  /** Deletes an adjustment and updates its employee's line. False when the run wasn't DRAFT. */
  async deleteAdjustment(
    runId: string,
    adjustment: { id: string; employeeId: string },
    recompute: (line: LineRow, adjustments: AdjustmentRow[]) => LineAdjustmentUpdate,
  ): Promise<boolean> {
    return this.txHost.withTransaction(async () => {
      const tx = this.txHost.tx;
      if (!(await this.claimDraft(tx, runId))) return false;
      await tx.payrollAdjustment.deleteMany({ where: { id: adjustment.id, runId } });
      await this.updateLineAdjustments(tx, runId, adjustment.employeeId, recompute);
      return true;
    });
  }

  /** Locks the run row for this transaction if it is still DRAFT. */
  private async claimDraft(tx: Tx, runId: string): Promise<boolean> {
    const { count } = await tx.payrollRun.updateMany({
      where: { id: runId, status: PayrollStatus.DRAFT },
      data: { updatedAt: new Date() },
    });
    return count === 1;
  }

  private async updateLineAdjustments(
    tx: Tx,
    runId: string,
    employeeId: string,
    recompute: (line: LineRow, adjustments: AdjustmentRow[]) => LineAdjustmentUpdate,
  ): Promise<void> {
    const line = await tx.payrollLine.findUnique({
      where: { runId_employeeId: { runId, employeeId } },
      select: LINE_SELECT,
    });
    // An adjustment whose employee left the run keeps no line to update (recalculate removed it).
    if (!line) return;
    const adjustments = await tx.payrollAdjustment.findMany({
      where: { runId, employeeId },
      select: ADJUSTMENT_SELECT,
    });
    await tx.payrollLine.update({
      where: { id: line.id },
      data: recompute(line, adjustments),
      select: { id: true },
    });
  }
}
