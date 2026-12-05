import type { Prisma } from '@prisma/client';
import { HR_SETTINGS_DEFAULTS, PAYROLL_LINE_MONEY_FIELDS } from '@school-erp/shared';
import type { DomainEvents } from '../../../../core/events';
import type { SettingsService } from '../../../../core/settings';
import { fakeAccess } from '../../access/hr-access.testing';
import type { EmployeeScope } from '../../access/employee-scope.pure';
import type { EmployeesService } from '../../employees/services/employees.service';
import type { PenaltyRecordsService } from '../../penalties/services/penalty-records.service';
import type { HrSettingsService } from '../../settings/hr-settings.service';
import type { LatenessService } from '../../staff-attendance/services/lateness.service';
import type { LineRow, PayrollRunsRepository } from '../repositories/payroll-runs.repository';
import { PayrollService, totalsMoneyVisible } from './payroll.service';

/*
 * P4 — payroll as each role sees it. The rule (R7, documented in shared `PayrollRunSummary`):
 * lines, adjustments and payslips only for the employees `hr.payroll.view` covers (else 404);
 * a line's money only when `hr.employees.view_salary` covers its employee; run totals always for a
 * whole-school viewer (the principal's "payroll totals"), and for a narrower viewer only when their
 * salary scope covers it all.
 */

const PRIMARY: EmployeeScope = { kind: 'stage', stageIds: ['primary'] };

const line = (employeeId: string): LineRow => ({
  id: `l-${employeeId}`,
  employeeId,
  employeeCode: employeeId,
  nameEn: employeeId,
  nameAr: employeeId,
  nationalId: null,
  departmentId: 'd1',
  departmentNameEn: 'D',
  departmentNameAr: 'D',
  basicSalary: 900000,
  workSystem: 'FULL_TIME',
  monthSalary: 900000,
  dayValue: 30000,
  penaltyDays: 1 as unknown as Prisma.Decimal,
  penaltyAmount: 30000,
  penaltyDaysAmount: 30000,
  latenessMinutes: 0,
  latenessGraceMinutes: 0,
  latenessDays: 0 as unknown as Prisma.Decimal,
  latenessAmount: 0,
  adjustmentAdditions: 0,
  adjustmentDeductions: 0,
  net: 870000,
  paymentMethod: 'BANK',
  flags: [],
});

const TOTALS = {
  employees: 2,
  monthSalary: 1800000,
  penaltyAmount: 30000,
  latenessAmount: 0,
  adjustmentAdditions: 0,
  adjustmentDeductions: 0,
  net: 1770000,
  flagged: 0,
};

const ADJUSTMENT = {
  id: 'a1',
  employeeId: 'e1',
  type: 'ADDITION',
  amount: 5000,
  reason: 'Bonus',
  createdAt: new Date(),
  employee: { code: 'e1', nameEn: 'e1', nameAr: 'e1' },
};

function makeService(scopes: Parameters<typeof fakeAccess>[0], salaryIds: string[] = []) {
  const repository = {
    findRun: jest.fn().mockResolvedValue({ id: 'r1', month: '2026-10', status: 'APPROVED', approvedAt: new Date(), calculatedAt: new Date() }),
    returnToDraft: jest.fn().mockResolvedValue(true),
    markTransferred: jest.fn().mockResolvedValue(true),
    findAccountingBreakdowns: jest.fn().mockResolvedValue([
      {
        employeeId: 'e1',
        departmentNameEn: 'Teaching',
        departmentNameAr: 'التدريس',
        monthSalary: 1_000_000,
        penaltyDays: '1.5',
        penaltyAmount: 50_000,
        latenessDays: '0',
        latenessAmount: 0,
        adjustmentAdditions: 0,
        adjustmentDeductions: 0,
      },
    ]),
    list: jest.fn().mockResolvedValue({
      data: [{ id: 'r1', month: '2026-10', status: 'APPROVED', approvedAt: null }],
      total: 1,
      page: 1,
      limit: 10,
      hasNextPage: false,
      hasPreviousPage: false,
    }),
    totalsFor: jest.fn().mockResolvedValue(new Map([['r1', { ...TOTALS }]])),
    findLines: jest.fn().mockResolvedValue([line('e1')]),
    findLinesPage: jest.fn().mockResolvedValue({ rows: [line('e1')], total: 1, page: 1, limit: 10 }),
    countPendingPenaltyLines: jest.fn().mockResolvedValue(0),
    netByPaymentMethod: jest.fn().mockResolvedValue([{ paymentMethod: 'BANK', employees: 2, net: 1770000 }]),
    findLine: jest.fn().mockResolvedValue(line('e1')),
    findAdjustments: jest.fn().mockResolvedValue([ADJUSTMENT]),
    // The run screen: the adjustments of the page's lines, and those of employees with no line.
    findAdjustmentsOf: jest.fn().mockResolvedValue([ADJUSTMENT]),
    findNotAppliedAdjustments: jest.fn().mockResolvedValue([]),
    listEmployeeLines: jest.fn().mockResolvedValue({
      data: [{ id: 'l-e1', net: 870000, run: { id: 'r1', month: '2026-10', status: 'APPROVED' } }],
      total: 1,
      page: 1,
      limit: 10,
      hasNextPage: false,
      hasPreviousPage: false,
    }),
  };
  const employees = {
    assertInScope: jest.fn().mockResolvedValue(undefined),
    filterInScope: jest.fn().mockResolvedValue(new Set(salaryIds)),
    // §6 B2: nobody here has left (a leaver's "Left <date>" is the e2e's).
    leftOnOf: jest.fn().mockResolvedValue(new Map()),
  };
  const penalties = {
    pendingCountInMonth: jest.fn().mockResolvedValue(0),
    recountedInMonthSince: jest.fn().mockResolvedValue(false),
    payrollInputs: jest.fn().mockResolvedValue({ approved: new Map(), pending: new Map() }),
    approvedInMonth: jest.fn().mockResolvedValue([
      {
        date: '2026-10-05',
        violationNameEn: 'Late',
        violationNameAr: 'تأخير',
        level: 1,
        action: { id: 'a-days', nameEn: 'Deduct days', nameAr: 'خصم أيام', effect: 'DEDUCT_DAYS', percentBase: null },
        days: 1,
        percent: null,
        fixedAmount: null,
      },
    ]),
  };
  const notifications = { payrollReturned: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const school = { getSchoolSettings: jest.fn().mockResolvedValue({ nameEn: 'S', nameAr: 'S', logoUrl: null }) };
  const service = new PayrollService(
    repository as unknown as PayrollRunsRepository,
    employees as unknown as EmployeesService,
    penalties as unknown as PenaltyRecordsService,
    {} as unknown as LatenessService,
    // An extra key beside the HR rules: the run must pass on the rules only.
    { get: jest.fn().mockResolvedValue({ ...HR_SETTINGS_DEFAULTS, extra: { secret: 1 } }) } as unknown as HrSettingsService,
    school as unknown as SettingsService,
    { publish: jest.fn() } as unknown as DomainEvents,
    fakeAccess(scopes),
    audit as never,
    { inTransaction: (fn: () => unknown) => fn(), run: (fn: () => unknown) => Promise.resolve(fn()) } as never,
    { payrollRunCreated: jest.fn(), payrollRunApproved: jest.fn() } as never,
    notifications as never,
  );
  return { service, repository, employees, notifications, audit };
}

const PRINCIPAL = { 'hr.employees.view_salary': null } as const;
/** The Accountant: every run, with salaries. */
const ACCOUNTANT = {} as const;

describe('payroll — a leaver’s "Left" note (§6 B2)', () => {
  it('left within the run’s month (20 Oct on October’s run) → the line says when', async () => {
    const { service, employees } = makeService(ACCOUNTANT);
    employees.leftOnOf.mockResolvedValue(new Map([['e1', '2026-10-20']]));
    const run = await service.get('r1');
    expect(run.lines[0]).toMatchObject({ employeeId: 'e1', leftOn: '2026-10-20' });
  });

  it('left after the run’s month (an old run of someone who left later) → no note', async () => {
    const { service, employees } = makeService(ACCOUNTANT);
    employees.leftOnOf.mockResolvedValue(new Map([['e1', '2026-11-01']]));
    const run = await service.get('r1');
    expect(run.lines[0]).not.toHaveProperty('leftOn');
  });
});

describe('payroll — the run carries its rules (no hr.settings.view needed)', () => {
  it.each([
    ['principal', PRINCIPAL],
    ['accountant', ACCOUNTANT],
  ])('%s: the run holds the HR rules, and nothing but them', async (_who, scopes) => {
    const run = await makeService(scopes).service.get('r1');
    const { lateness, payroll, penalties } = HR_SETTINGS_DEFAULTS;
    expect(run.rules).toEqual({ lateness, payroll, penalties });
    // Not the employee rule (N0's probation length) either: the run's figures don't use it.
    expect(Object.keys(run.rules).sort()).toEqual(['lateness', 'payroll', 'penalties']);
  });

  it('the rules hold no money, whatever the viewer’s salary scope', async () => {
    const run = await makeService(PRINCIPAL).service.get('r1');
    const json = JSON.stringify(run.rules);
    for (const field of PAYROLL_LINE_MONEY_FIELDS) expect(json).not.toContain(field);
  });
});

describe('payroll — salary (R7)', () => {
  it('edge case 4 — a payroll viewer without the salary key sees lines without money', async () => {
    const { service } = makeService(PRINCIPAL);
    const run = await service.get('r1');
    expect(run.lines[0].salaryVisible).toBe(false);
    for (const field of PAYROLL_LINE_MONEY_FIELDS) expect(field in run.lines[0]).toBe(false);
    expect(run.lines[0]).toMatchObject({ employeeCode: 'e1', penaltyDays: 1 });
    expect(run.lines[0].adjustments[0]).toMatchObject({ salaryVisible: false, reason: 'Bonus', applied: true });
    expect('amount' in run.lines[0].adjustments[0]).toBe(false);
  });

  it('…but a whole-school viewer keeps the run totals (the principal’s payroll totals)', async () => {
    const { service } = makeService(PRINCIPAL);
    const run = await service.get('r1');
    expect(run.salaryVisible).toBe(true);
    expect(run.totals.net).toBe(1770000);
    const page = await service.list({});
    expect(page.data[0].totals.net).toBe(1770000);
  });

  it('with the salary key, every amount is present', async () => {
    const { service } = makeService({});
    const run = await service.get('r1');
    expect(run.lines[0]).toMatchObject({ salaryVisible: true, net: 870000, basicSalary: 900000 });
    expect(run.lines[0].adjustments[0].amount).toBe(5000);
  });

  it('adjustments come grouped on their lines; those of an employee with no line come apart, not applied', async () => {
    const { service, repository } = makeService({});
    repository.findNotAppliedAdjustments.mockResolvedValue([
      { ...ADJUSTMENT, id: 'a9', employeeId: 'e9', reason: 'Left', employee: { code: 'e9', nameEn: 'e9', nameAr: 'e9' } },
    ]);
    const run = await service.get('r1');
    expect(repository.findAdjustmentsOf).toHaveBeenCalledWith('r1', ['e1'], {});
    expect(run.lines[0].adjustments.map((a) => a.id)).toEqual(['a1']);
    expect(run.notAppliedAdjustments).toEqual([
      expect.objectContaining({ id: 'a9', employeeCode: 'e9', applied: false, amount: 5000, salaryVisible: true }),
    ]);
  });

  it('a payslip without the salary key has no amounts anywhere', async () => {
    const { service } = makeService(PRINCIPAL);
    const slip = await service.payslip('r1', 'l-e1');
    expect(slip.salaryVisible).toBe(false);
    expect('net' in slip).toBe(false);
    expect('amount' in slip.penalties[0]).toBe(false);
    expect('amount' in slip.adjustments[0]).toBe(false);
    // Owner Q4: the written-off amount is money too.
    expect('notDeducted' in slip).toBe(false);
  });

  it('a payslip with the key itemises the penalty amount', async () => {
    const { service } = makeService({});
    const slip = await service.payslip('r1', 'l-e1');
    expect(slip.penalties[0].amount).toBe(30000);
    expect(slip.adjustments[0].amount).toBe(5000);
    // Not floored: nothing written off.
    expect(slip.notDeducted).toBe(0);
  });

  it('the profile Payroll tab: net only with the salary key', async () => {
    const hidden = await makeService(PRINCIPAL).service.employeeLines('e1', {});
    expect(hidden.data[0]).toMatchObject({ salaryVisible: false });
    expect('net' in hidden.data[0]).toBe(false);
    const shown = await makeService({ 'hr.employees.view_salary': PRIMARY }, ['e1']).service.employeeLines('e1', {});
    expect(shown.data[0]).toMatchObject({ salaryVisible: true, net: 870000 });
  });

  it('the bank sheet lists every net, so it needs every salary → 403 without it', async () => {
    const { service } = makeService({ 'hr.employees.view_salary': PRIMARY });
    await expect(service.bankSheet('r1', 'en')).rejects.toMatchObject({ status: 403 });
  });
});

describe('payroll — payment method (§6, 2026-11-30)', () => {
  it('principal_without_salary_access_sees_no_method_on_lines_and_no_split (scenario 14, decision 8)', async () => {
    const run = await makeService(PRINCIPAL).service.get('r1');
    expect('paymentMethod' in run.lines[0]).toBe(false);
    expect(run).not.toHaveProperty('paymentSplit');
    // The run's net still shows (the principal's payroll totals).
    expect(run.totals.net).toBe(1770000);
  });

  it('a_stage_head_whose_salary_scope_covers_only_part_of_the_lines_sees_no_split', async () => {
    const run = await makeService({ 'hr.employees.view_salary': PRIMARY }).service.get('r1');
    expect(run).not.toHaveProperty('paymentSplit');
  });

  it('the_split_is_the_sum_of_the_lines_nets_by_method_and_bank_plus_cash_is_the_run_net', async () => {
    const { service, repository } = makeService(ACCOUNTANT);
    // Three real lines — two Bank, one Cash — and the repository's two aggregates worked out from
    // them the way the database does (sum of nets; per method, sum and count).
    const lines: LineRow[] = [
      { ...line('e1'), net: 870_000, paymentMethod: 'BANK' },
      { ...line('e2'), net: 1_234_567, paymentMethod: 'BANK' },
      { ...line('e3'), net: 450_001, paymentMethod: 'CASH' },
    ];
    repository.findLinesPage.mockResolvedValue({ rows: lines, total: 3, page: 1, limit: 10 });
    repository.totalsFor.mockResolvedValue(new Map([['r1', { ...TOTALS, employees: 3, net: lines.reduce((n, l) => n + l.net, 0) }]]));
    repository.netByPaymentMethod.mockImplementation(() =>
      Promise.resolve(
        (['BANK', 'CASH'] as const).map((paymentMethod) => {
          const of = lines.filter((l) => l.paymentMethod === paymentMethod);
          return { paymentMethod, employees: of.length, net: of.reduce((n, l) => n + l.net, 0) };
        }),
      ),
    );
    const run = await service.get('r1');
    expect(run.lines.map((l) => l.paymentMethod)).toEqual(['BANK', 'BANK', 'CASH']);
    expect(run.paymentSplit).toEqual({ BANK: { employees: 2, net: 2_104_567 }, CASH: { employees: 1, net: 450_001 } });
    expect(run.paymentSplit!.BANK.net + run.paymentSplit!.CASH.net).toBe(run.totals.net);
  });

  it('the_payslip_says_paid_by_only_with_salary_access (decision 14)', async () => {
    expect((await makeService({}).service.payslip('r1', 'l-e1')).paymentMethod).toBe('BANK');
    expect('paymentMethod' in (await makeService(PRINCIPAL).service.payslip('r1', 'l-e1'))).toBe(false);
  });

  it('the_bank_sheet_reads_only_the_bank_lines; none → 409 NOTHING_TO_EXPORT', async () => {
    const { service, repository } = makeService(ACCOUNTANT);
    repository.findLines.mockResolvedValue([]);
    await expect(service.bankSheet('r1', 'en')).rejects.toMatchObject({ code: 'NOTHING_TO_EXPORT' });
    expect(repository.findLines).toHaveBeenCalledWith('r1', { paymentMethod: 'BANK' });
  });

  it('the_cash_list_needs_every_salary_like_the_bank_sheet (403 without it)', async () => {
    const { service } = makeService({ 'hr.employees.view_salary': PRIMARY });
    await expect(service.cashListPage('r1')).rejects.toMatchObject({ status: 403 });
    await expect(service.cashList('r1', 'en')).rejects.toMatchObject({ status: 403 });
  });

  it('an_empty_cash_list_export_is_409_NOTHING_TO_EXPORT', async () => {
    const { service, repository } = makeService(ACCOUNTANT);
    Object.assign(repository, { findCashList: jest.fn().mockResolvedValue([]) });
    await expect(service.cashList('r1', 'en')).rejects.toMatchObject({ code: 'NOTHING_TO_EXPORT' });
  });
});

describe('payroll — scopes (R5)', () => {
  it('a scoped payroll viewer gets only their employees’ lines, adjustments and totals', async () => {
    const { service, repository } = makeService({ 'hr.payroll.view': PRIMARY });
    await service.get('r1');
    expect(repository.findLinesPage).toHaveBeenCalledWith('r1', { search: undefined, departmentId: undefined, flagged: undefined }, { OR: [{ stageId: { in: ['primary'] } }, { otherStages: { some: { stageId: { in: ['primary'] } } } }] }, undefined, undefined, undefined);
    expect(repository.findAdjustmentsOf).toHaveBeenCalledWith('r1', ['e1'], { OR: [{ stageId: { in: ['primary'] } }, { otherStages: { some: { stageId: { in: ['primary'] } } } }] });
    expect(repository.findNotAppliedAdjustments).toHaveBeenCalledWith('r1', { OR: [{ stageId: { in: ['primary'] } }, { otherStages: { some: { stageId: { in: ['primary'] } } } }] });
    // The last argument: the salary scope "flagged" may count NET_FLOORED in — undefined, every line's pay.
    expect(repository.totalsFor).toHaveBeenCalledWith(['r1'], { OR: [{ stageId: { in: ['primary'] } }, { otherStages: { some: { stageId: { in: ['primary'] } } } }] }, undefined);
  });

  it('a scoped viewer’s totals hide money unless their salary scope covers it', async () => {
    const without = await makeService({ 'hr.payroll.view': PRIMARY, 'hr.employees.view_salary': null }).service.get('r1');
    expect(without.salaryVisible).toBe(false);
    expect('net' in without.totals).toBe(false);
    expect(without.totals.employees).toBe(2);
    const covered = await makeService({ 'hr.payroll.view': PRIMARY, 'hr.employees.view_salary': PRIMARY }).service.get('r1');
    expect(covered.totals.net).toBe(1770000);
  });

  it('edge case 3 — a payslip outside the scope is 404', async () => {
    const { service, repository } = makeService({ 'hr.payroll.view': PRIMARY });
    repository.findLine.mockResolvedValueOnce(null);
    await expect(service.payslip('r1', 'l-e9')).rejects.toMatchObject({ status: 404 });
    expect(repository.findLine).toHaveBeenCalledWith('r1', 'l-e9', { OR: [{ stageId: { in: ['primary'] } }, { otherStages: { some: { stageId: { in: ['primary'] } } } }] });
  });

  it('edge case 3 — an employee’s payroll lines outside the scope are 404', async () => {
    const { service, employees } = makeService({ 'hr.payroll.view': PRIMARY });
    employees.assertInScope.mockRejectedValueOnce(Object.assign(new Error('nf'), { status: 404 }));
    await expect(service.employeeLines('e9', {})).rejects.toMatchObject({ status: 404 });
    expect(employees.assertInScope).toHaveBeenCalledWith('hr.payroll.view', 'e9');
  });

  it('totalsMoneyVisible: whole school always; a narrower view only when salary covers it', () => {
    expect(totalsMoneyVisible({ lines: { kind: 'all' }, salary: { kind: 'none' } })).toBe(true);
    expect(totalsMoneyVisible({ lines: PRIMARY, salary: { kind: 'none' } })).toBe(false);
    expect(totalsMoneyVisible({ lines: PRIMARY, salary: PRIMARY })).toBe(true);
    expect(totalsMoneyVisible({ lines: PRIMARY, salary: { kind: 'all' } })).toBe(true);
  });
});

describe('payroll — approvedLineBreakdowns (for accounting, §10)', () => {
  it("an approved run: each line's breakdown keyed by employee, days as numbers", async () => {
    const { service } = makeService({});
    const map = await service.approvedLineBreakdowns('r1');
    expect(map?.get('e1')).toEqual(expect.objectContaining({ monthSalary: 1_000_000, penaltyDays: 1.5, latenessDays: 0 }));
    expect(map?.get('e1')).not.toHaveProperty('employeeId');
  });

  it('a draft run → null', async () => {
    const { service, repository } = makeService({});
    repository.findRun.mockResolvedValueOnce({ id: 'r1', month: '2026-10', status: 'DRAFT', approvedAt: null, calculatedAt: new Date() });
    await expect(service.approvedLineBreakdowns('r1')).resolves.toBeNull();
    expect(repository.findAccountingBreakdowns).not.toHaveBeenCalled();
  });
});

describe('payroll — returned by / transferred in Accounting (§10)', () => {
  const approved = (over: Record<string, unknown> = {}) => ({
    id: 'r1', month: '2026-10', status: 'APPROVED', approvedAt: new Date(), calculatedAt: new Date(),
    transferredAt: null, returnedAt: null, returnReason: null, ...over,
  });

  it('return: the approved run is a draft again with the reason, and its approvers are told', async () => {
    const { service, repository, notifications } = makeService({});
    repository.findRun.mockResolvedValueOnce(approved());
    await service.returnFromAccounting('r1', 'Fix EMP-0003', 'u1');
    expect(repository.returnToDraft).toHaveBeenCalledWith('r1', 'Fix EMP-0003');
    expect(notifications.payrollReturned).toHaveBeenCalledWith({ id: 'r1', month: '2026-10', reason: 'Fix EMP-0003' }, 'u1');
  });

  it("return is recorded on the run itself (hr.payroll.returned: APPROVED → DRAFT, with the reason)", async () => {
    const { service, repository, audit } = makeService({});
    repository.findRun.mockResolvedValueOnce(approved());
    await service.returnFromAccounting('r1', 'Fix EMP-0003', 'u1');
    expect(audit.record).toHaveBeenCalledWith({
      action: 'hr.payroll.returned',
      entity: { type: 'payroll_run', id: 'r1', label: '2026-10' },
      changes: [
        { field: 'status', before: 'APPROVED', after: 'DRAFT' },
        { field: 'reason', before: null, after: 'Fix EMP-0003' },
      ],
    });
  });

  it('transfer is recorded on the run itself (hr.payroll.transferred, with the moment)', async () => {
    const { service, repository, audit } = makeService({});
    repository.findRun.mockResolvedValueOnce(approved());
    const at = new Date('2026-11-20T10:00:00.000Z');
    await service.markTransferred('r1', at);
    expect(repository.markTransferred).toHaveBeenCalledWith('r1', at);
    expect(audit.record).toHaveBeenCalledWith({
      action: 'hr.payroll.transferred',
      entity: { type: 'payroll_run', id: 'r1', label: '2026-10' },
      changes: [{ field: 'transferredAt', before: null, after: '2026-11-20T10:00:00.000Z' }],
    });
  });

  it('a refused return or transfer records nothing', async () => {
    const { service, repository, audit } = makeService({});
    repository.findRun.mockResolvedValue(approved({ transferredAt: new Date() }));
    await expect(service.returnFromAccounting('r1', 'x', 'u1')).rejects.toMatchObject({ status: 409 });
    await expect(service.markTransferred('r1', new Date())).rejects.toMatchObject({ status: 409 });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a transferred run is never returned (409 PAYROLL_FINALIZED)', async () => {
    const { service, repository } = makeService({});
    repository.findRun.mockResolvedValueOnce(approved({ transferredAt: new Date() }));
    await expect(service.returnFromAccounting('r1', 'x', 'u1')).rejects.toMatchObject({ status: 409 });
    expect(repository.returnToDraft).not.toHaveBeenCalled();
  });

  it('a draft can be neither returned nor transferred (409 PAYROLL_NOT_APPROVED)', async () => {
    const { service, repository } = makeService({});
    repository.findRun.mockResolvedValue(approved({ status: 'DRAFT', approvedAt: null }));
    await expect(service.returnFromAccounting('r1', 'x', 'u1')).rejects.toMatchObject({ status: 409 });
    await expect(service.markTransferred('r1', new Date())).rejects.toMatchObject({ status: 409 });
    expect(repository.markTransferred).not.toHaveBeenCalled();
  });
});
