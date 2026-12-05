import { INestApplication } from '@nestjs/common';
import {
  BuiltInRole,
  ErrorCode,
  type AuditEntry,
  type AuthUser,
  type CashListPage,
  type CreateEmployeeRequest,
  type Employee,
  type PaymentMethod,
  type PayrollRun,
  type Payslip,
  type ViolationLevelInput,
} from '@school-erp/shared';
import ExcelJS from 'exceljs';
import type { Response } from 'supertest';
import { DatabaseService } from '../src/database/database.service';
import { http, unique } from './helpers';
import { outboxIdle } from './helpers/events';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { ACTION_ID } from './helpers/penalty-actions';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Payment method (§3 / §6, owner 2026-11-30): Bank or Cash on each employee, snapshotted on each
 * payroll line; the bank sheet lists the Bank lines, the cash list the Cash ones. Each test is one of
 * the blind scenarios (written from the docs alone, built to the lead's decisions 1–17), named after
 * it. The scenarios' 2027 runs in a past year each (penalties can't be dated ahead): "March" is
 * `${year}-03`. Before each test everyone else is put out of every month, so a run holds exactly
 * the scenario's four people and its totals can be checked by hand.
 *
 * The fixture (divisor 30; part-time 4 days = 80%): Amira 9,000 full-time with bank details, Bassem
 * 6,000 part-time 4 days (4,800 a month) without, Karim 12,000 with, Dina 4,500 without. Created
 * without a method, they get the backfill's rule: Amira and Karim Bank, Bassem and Dina Cash.
 */

const AMIRA = 900_000;
const BASSEM_MONTH = 480_000;
const KARIM = 1_200_000;
const DINA = 450_000;

let yearSeq = 1951;
const usedMonths: string[] = [];
/** A fresh year per test: `m(3)` is its March. */
const nextYear = () => {
  const y = yearSeq++;
  return (month: number) => {
    const key = `${y}-${String(month).padStart(2, '0')}`;
    if (!usedMonths.includes(key)) usedMonths.push(key);
    return key;
  };
};
const day = (month: string, d: number) => `${month}-${String(d).padStart(2, '0')}`;

const binary = (res: Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('HR payroll — payment method, Bank or Cash (blind scenarios, e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let stageId: string;
  let departmentId: string;
  let jobTitleId: string;
  let groupId: string;
  const tempUserIds: string[] = [];
  const tempRoleIds: string[] = [];

  const create = (body: Partial<CreateEmployeeRequest>) =>
    http(app)
      .post('/hr/employees')
      .send({
        nameEn: unique('Employee'),
        nameAr: unique('موظف'),
        gender: 'FEMALE',
        dateOfBirth: '1925-01-01',
        phone: '01000000000',
        hireDate: '1950-01-02',
        stageId,
        departmentId,
        jobTitleId,
        workSystem: 'FULL_TIME',
        basicSalary: AMIRA,
        ...body,
      });
  const employee = async (body: Partial<CreateEmployeeRequest>) => (await create(body).expect(201)).body.data as Employee;
  const patch = (id: string, body: Record<string, unknown>) => http(app).patch(`/hr/employees/${id}`).send(body);
  const getEmployee = async (id: string) => (await http(app).get(`/hr/employees/${id}`).expect(200)).body.data as Employee;

  /** The four people as at deploy (no method sent: the backfill's rule). */
  const fixture = async () => {
    const amira = await employee({ nameEn: unique('Amira Hassan'), bankName: 'Bank Misr', bankAccountNumber: '1001', iban: 'EG380019000500000000263180001' });
    const bassem = await employee({ nameEn: unique('Bassem Adel'), workSystem: 'PART_TIME_4', basicSalary: 600_000 });
    const karim = await employee({ nameEn: unique('Karim Fathy'), basicSalary: KARIM, bankName: 'NBE', bankAccountNumber: '1003', iban: 'EG380019000500000000263180003' });
    const dina = await employee({ nameEn: unique('Dina Samir'), basicSalary: DINA });
    return { amira: amira.id, bassem: bassem.id, karim: karim.id, dina: dina.id };
  };
  const toBank = (id: string, account: string) => patch(id, { paymentMethod: 'BANK', bankName: 'CIB', bankAccountNumber: account }).expect(200);
  const toCash = (id: string) => patch(id, { paymentMethod: 'CASH' }).expect(200);

  const violation = async (levels: ViolationLevelInput[]) =>
    (
      await http(app)
        .post(`/hr/penalty-groups/${groupId}/violations`)
        .send({ nameEn: unique('Violation'), nameAr: unique('مخالفة'), oncePerDay: false, levels })
        .expect(201)
    ).body.data.id as string;
  const action = async (body: Record<string, unknown>) =>
    (await http(app).post('/hr/penalty-actions').send({ nameEn: unique('Action'), nameAr: unique('إجراء'), ...body }).expect(201)).body.data
      .id as string;
  const approvedPenalty = async (employeeId: string, levels: ViolationLevelInput[], date: string) => {
    const id = (await http(app).post('/hr/penalties').send({ employeeId, violationId: await violation(levels), date }).expect(201)).body.data
      .id as string;
    await http(app).post(`/hr/penalties/${id}/approve`).expect(200);
  };
  const setLateness = (month: string, employeeId: string, minutes: number) =>
    http(app).put(`/hr/lateness/${month}`).send({ entries: [{ employeeId, minutes }] }).expect(200);

  const getRun = async (id: string, query: Record<string, string> = {}) =>
    (await http(app).get(`/hr/payroll-runs/${id}`).query({ limit: '500', ...query }).expect(200)).body.data as PayrollRun;
  const createRun = async (month: string) => getRun((await http(app).post('/hr/payroll-runs').send({ month }).expect(201)).body.data.id);
  const recalculate = async (id: string) => getRun((await http(app).post(`/hr/payroll-runs/${id}/recalculate`).expect(200)).body.data.id);
  const approve = async (id: string) => {
    await http(app).post(`/hr/payroll-runs/${id}/approve`).expect(200);
    await outboxIdle(app);
    return getRun(id);
  };
  const adjust = (runId: string, employeeId: string, type: 'ADDITION' | 'DEDUCTION', amount: number, reason: string) =>
    http(app).post(`/hr/payroll-runs/${runId}/adjustments`).send({ employeeId, type, amount, reason }).expect(201);

  const lineOf = (run: PayrollRun, employeeId: string) => run.lines.find((l) => l.employeeId === employeeId)!;
  const methods = (run: PayrollRun, ids: Record<string, string>) =>
    Object.fromEntries(Object.entries(ids).flatMap(([k, id]) => (lineOf(run, id) ? [[k, lineOf(run, id).paymentMethod]] : [])));
  const filtered = async (run: PayrollRun, paymentMethod?: PaymentMethod) =>
    (await getRun(run.id, paymentMethod ? { paymentMethod } : {})).lines.map((l) => l.employeeId).sort();
  /** Scenario 16: bank + cash = the run's net, to the piastre. */
  const expectSplit = (run: PayrollRun, bank: number, cash: number) => {
    expect(run.paymentSplit).toMatchObject({ BANK: { net: bank }, CASH: { net: cash } });
    expect(run.totals.net).toBe(bank + cash);
  };

  const readXlsx = async (res: Response) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    return wb.worksheets[0];
  };
  const bankSheetReq = (id: string) => http(app).get(`/hr/payroll-runs/${id}/bank-sheet`).buffer(true).parse(binary);
  const cashListReq = (id: string) => http(app).get(`/hr/payroll-runs/${id}/cash-list/export`).buffer(true).parse(binary);
  const bankSheet = async (id: string) => readXlsx(await bankSheetReq(id).set('Accept-Language', 'en').expect(200));
  const cashListFile = async (id: string, lang = 'en') => readXlsx(await cashListReq(id).set('Accept-Language', lang).expect(200));
  /** A refused export answers JSON (the error code), not a file: read without the binary parser. */
  const exportError = async (path: 'bank-sheet' | 'cash-list/export', id: string, status: number) =>
    (await http(app).get(`/hr/payroll-runs/${id}/${path}`).expect(status)).body.error as string;
  /** An audit entry as text (its id is a BigInt, which JSON can't write). */
  const entryText = (entry: unknown) => JSON.stringify(entry, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
  const cashList = async (id: string) => (await http(app).get(`/hr/payroll-runs/${id}/cash-list`).expect(200)).body.data as CashListPage;
  /** The data rows of a sheet (no header, no total): [code, net]. */
  const rowsOf = (sheet: ExcelJS.Worksheet, netCol: number) => {
    const out: [string, number][] = [];
    for (let r = 2; r < sheet.actualRowCount; r++) out.push([String(sheet.getRow(r).getCell(1).value), Number(sheet.getRow(r).getCell(netCol).value)]);
    return out;
  };
  const totalOf = (sheet: ExcelJS.Worksheet, netCol: number) => sheet.getRow(sheet.actualRowCount).getCell(netCol).value;
  const code = async (id: string) => (await getEmployee(id)).code;

  async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const own = user.id;
    user.id = userId;
    try {
      return await fn();
    } finally {
      user.id = own;
    }
  }
  const newUser = async (label: string, employeeId: string | null, roles: string[]) => {
    const row = await db.user.create({
      data: { email: `${unique(label)}@example.test`.toLowerCase(), name: label, passwordHash: 'x', employeeId },
      select: { id: true },
    });
    tempUserIds.push(row.id);
    await giveRoles(db, row.id, roles);
    return row.id;
  };
  /** A custom role: each key at scope `all`, or `[key, scope]`. */
  const customRole = async (permissions: (string | [string, 'all' | 'own_stage'])[]) => {
    const role = await db.role.create({
      data: {
        key: unique('custom_pm'),
        nameEn: 'Custom',
        nameAr: 'مخصص',
        permissions: {
          create: permissions.map((p) =>
            typeof p === 'string' ? { permissionKey: p, scope: 'all' as const } : { permissionKey: p[0], scope: p[1] },
          ),
        },
      },
      select: { id: true, key: true },
    });
    tempRoleIds.push(role.id);
    return role.key;
  };

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    stageId = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    const mk = async (path: string) =>
      (await http(app).post(path).send({ nameEn: unique('x'), nameAr: unique('س') }).expect(201)).body.data.id as string;
    departmentId = await mk('/hr/departments');
    jobTitleId = await mk('/hr/job-titles');
    groupId = (await http(app).post('/hr/penalty-groups').send({ nameEn: unique('Group'), nameAr: unique('مجموعة') }).expect(201)).body.data
      .id as string;
  });

  beforeEach(async () => {
    await db.employee.updateMany({ data: { status: 'INACTIVE', deactivatedOn: new Date('1900-01-01T00:00:00.000Z') } });
  });

  afterAll(async () => {
    const runIds = (await db.payrollRun.findMany({ where: { month: { in: usedMonths } }, select: { id: true } })).map((r) => r.id);
    await db.accountingPayrollRun.deleteMany({ where: { OR: [{ hrRunId: { in: runIds } }, { month: { in: usedMonths } }] } });
    await db.payrollRun.deleteMany({ where: { month: { in: usedMonths } } });
    await db.user.deleteMany({ where: { id: { in: tempUserIds } } });
    await db.role.deleteMany({ where: { id: { in: tempRoleIds } } });
    await db.latenessEntry.deleteMany({});
    await db.penaltyRecord.deleteMany({});
    await db.violationLevel.deleteMany({});
    await db.violation.deleteMany({});
    await db.penaltyGroup.deleteMany({});
    await db.penaltyAction.deleteMany({ where: { code: null } });
    await deleteEmployees(db);
    await db.department.deleteMany({});
    await db.jobTitle.deleteMany({});
    await db.stage.deleteMany({});
    await app.close();
  });

  // Scenario 1 (the backfill) is the migration's own e2e: payment-method-migration.e2e-spec.ts.

  it('new_employee_defaults_to_bank_and_bank_requires_bank_details (scenario 2)', async () => {
    const m = nextYear();
    // The form sends Bank by default; without an account number or an IBAN it is refused.
    const refused = await create({ hireDate: day(m(2), 15), paymentMethod: 'BANK' }).expect(400);
    expect(refused.body.error).toBe(ErrorCode.BANK_DETAILS_REQUIRED);
    const saved = await employee({ hireDate: day(m(2), 15), paymentMethod: 'CASH' });
    expect(saved).toMatchObject({ paymentMethod: 'CASH', bankAccountNumber: null });
    const entry = await db.auditEntry.findFirstOrThrow({ where: { entityId: saved.id, action: 'hr.employee.create' } });
    expect(entryText(entry)).toContain('CASH');
    // Hired on the 15th: in February's run, full month (no pro-rata), as Cash.
    const run = await createRun(m(2));
    expect(lineOf(run, saved.id)).toMatchObject({ paymentMethod: 'CASH', net: AMIRA });
  });

  it('draft_run_shows_bank_cash_split_and_filters_by_method (scenario 3)', async () => {
    const m = nextYear();
    const p = await fixture();
    await approvedPenalty(p.amira, [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0.5 }], day(m(3), 10));
    await setLateness(m(3), p.karim, 90);
    const run = await createRun(m(3));
    await adjust(run.id, p.bassem, 'ADDITION', 30_000, 'Exam invigilation');
    const draft = await recalculate(run.id);
    expect(lineOf(draft, p.amira)).toMatchObject({ paymentMethod: 'BANK', penaltyAmount: 15_000, net: 885_000 });
    expect(lineOf(draft, p.bassem)).toMatchObject({ paymentMethod: 'CASH', net: BASSEM_MONTH + 30_000 });
    expect(lineOf(draft, p.karim)).toMatchObject({ paymentMethod: 'BANK', latenessAmount: 30_000, net: 1_170_000 });
    expect(lineOf(draft, p.dina)).toMatchObject({ paymentMethod: 'CASH', net: DINA });
    expectSplit(draft, 2_055_000, 960_000);
    expect(await filtered(draft, 'CASH')).toEqual([p.bassem, p.dina].sort());
    expect(await filtered(draft, 'BANK')).toEqual([p.amira, p.karim].sort());
    expect(await filtered(draft)).toHaveLength(4);
    // A draft offers no bank sheet and no cash list.
    expect(await exportError('bank-sheet', run.id, 409)).toBe(ErrorCode.PAYROLL_NOT_APPROVED);
    expect((await http(app).get(`/hr/payroll-runs/${run.id}/cash-list`).expect(409)).body.error).toBe(ErrorCode.PAYROLL_NOT_APPROVED);
  });

  it('approved_bank_sheet_lists_only_bank_lines_with_bank_total (scenario 4) and approved_cash_list_lists_only_cash_lines_with_signature_and_total (scenario 5)', async () => {
    const m = nextYear();
    const p = await fixture();
    await approvedPenalty(p.amira, [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0.5 }], day(m(3), 10));
    await setLateness(m(3), p.karim, 90);
    const run = await createRun(m(3));
    await adjust(run.id, p.bassem, 'ADDITION', 30_000, 'Exam invigilation');
    const approved = await approve(run.id);
    expectSplit(approved, 2_055_000, 960_000);

    const sheet = await bankSheet(run.id);
    expect(sheet.getRow(1).values).toEqual([undefined, 'Employee code', 'Name (English)', 'Name (Arabic)', 'National ID', 'Bank', 'Account number', 'IBAN', 'Net (EGP)']);
    expect(rowsOf(sheet, 8)).toEqual([
      [await code(p.amira), 8_850],
      [await code(p.karim), 11_700],
    ]);
    // The bank total, not the run's 30,150.00.
    expect(totalOf(sheet, 8)).toBe(20_550);

    const cash = await cashListFile(run.id);
    expect(cash.getRow(1).values).toEqual([undefined, 'Employee code', 'Name', 'Department', 'Net (EGP)', 'Signature', 'Received on']);
    expect(rowsOf(cash, 4)).toEqual([
      [await code(p.bassem), 5_100],
      [await code(p.dina), 4_500],
    ]);
    expect([5, 6].map((c) => cash.getRow(2).getCell(c).value)).toEqual([null, null]);
    expect(totalOf(cash, 4)).toBe(9_600);
    // Print reads the same rows and total from the API; Arabic too.
    const page = await cashList(run.id);
    expect(page.items.map((i) => [i.employeeCode, i.net])).toEqual([
      [await code(p.bassem), 510_000],
      [await code(p.dina), DINA],
    ]);
    expect(page).toMatchObject({ total: 2, totalNet: 960_000 });
    const ar = await cashListFile(run.id, 'ar');
    expect(ar.getRow(1).getCell(5).value).toBe('التوقيع');
    expect(totalOf(ar, 4)).toBe(9_600);
  });

  it('method_switch_in_draft_applies_only_after_recalculate (scenario 6)', async () => {
    const m = nextYear();
    const p = await fixture();
    const run = await createRun(m(4));
    expectSplit(run, 2_100_000, 930_000);
    await toBank(p.dina, '2004');
    // Still Cash on the line, split unchanged, until the run is recalculated (decision 5: no banner).
    const before = await getRun(run.id);
    expect(lineOf(before, p.dina).paymentMethod).toBe('CASH');
    expectSplit(before, 2_100_000, 930_000);
    const after = await recalculate(run.id);
    expect(lineOf(after, p.dina).paymentMethod).toBe('BANK');
    expectSplit(after, 2_550_000, 480_000);
  });

  it('approval_recalculation_picks_up_switch_made_after_last_recalculate (scenario 7)', async () => {
    const m = nextYear();
    const p = await fixture();
    const run = await createRun(m(4));
    await toBank(p.dina, '2004');
    await recalculate(run.id);
    await toBank(p.bassem, '2002');
    const approved = await approve(run.id);
    expect(methods(approved, p)).toEqual({ amira: 'BANK', bassem: 'BANK', karim: 'BANK', dina: 'BANK' });
    expectSplit(approved, 3_030_000, 0);
  });

  it('switch_after_approval_keeps_approved_exports_and_applies_next_month (scenario 8) and all_bank_month_gives_empty_cash_list (scenario 13)', async () => {
    const m = nextYear();
    const p = await fixture();
    await toBank(p.bassem, '2002');
    await toBank(p.dina, '2004');
    const april = await approve((await createRun(m(4))).id);
    expectSplit(april, 3_030_000, 0);
    const sheetBefore = (await bankSheet(april.id)).getSheetValues();

    await toCash(p.amira);
    const after = await getRun(april.id);
    expect(lineOf(after, p.amira).paymentMethod).toBe('BANK');
    expect(after.paymentSplit).toEqual(april.paymentSplit);
    const sheet = await bankSheet(april.id);
    expect(sheet.getSheetValues()).toEqual(sheetBefore);
    expect(rowsOf(sheet, 8)).toHaveLength(4);
    expect(totalOf(sheet, 8)).toBe(30_300);
    // Scenario 13: no Cash line → nothing to list (the screen disables the button and says why).
    expect(await exportError('cash-list/export', april.id, 409)).toBe(ErrorCode.NOTHING_TO_EXPORT);
    expect(await cashList(april.id)).toMatchObject({ items: [], total: 0, totalNet: 0 });

    const may = await createRun(m(5));
    expect(lineOf(may, p.amira).paymentMethod).toBe('CASH');
  });

  it('leaver_paid_in_last_month_by_snapshot_method (scenario 9)', async () => {
    const m = nextYear();
    const p = await fixture();
    await toCash(p.amira);
    await toBank(p.bassem, '2002');
    await toBank(p.dina, '2004');
    const run = await createRun(m(5));
    await adjust(run.id, p.karim, 'DEDUCTION', 50_000, 'Unreturned laptop');
    await http(app).post(`/hr/employees/${p.karim}/deactivate`).send({ lastWorkingDay: day(m(5), 20) }).expect(200);
    const approved = await approve((await recalculate(run.id)).id);
    expect(lineOf(approved, p.karim)).toMatchObject({ paymentMethod: 'BANK', net: 1_150_000, leftOn: day(m(5), 20) });
    expectSplit(approved, 2_080_000, 900_000);
    expect(rowsOf(await bankSheet(run.id), 8)).toEqual([
      [await code(p.bassem), 4_800],
      [await code(p.karim), 11_500],
      [await code(p.dina), 4_500],
    ]);
    expect(totalOf(await bankSheet(run.id), 8)).toBe(20_800);
    expect(rowsOf(await cashListFile(run.id), 4)).toEqual([[await code(p.amira), 9_000]]);
    expect(lineOf(await createRun(m(6)), p.karim)).toBeUndefined();
  });

  it('cash_line_floored_at_zero_keeps_totals_consistent (scenario 10)', async () => {
    const m = nextYear();
    const p = await fixture();
    await http(app).post(`/hr/employees/${p.karim}/deactivate`).send({ lastWorkingDay: day(m(5), 20) }).expect(200);
    await toCash(p.amira);
    await toBank(p.bassem, '2002');
    // Dina is Cash (no bank details).
    const pct = await action({ effect: 'DEDUCT_PERCENT', percentBase: 'MONTH_SALARY' });
    const fine = await action({ effect: 'DEDUCT_AMOUNT' });
    await approvedPenalty(p.dina, [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 15 }], day(m(6), 3));
    await approvedPenalty(p.dina, [{ level: 1, actionId: pct, percent: 50 }], day(m(6), 4));
    await approvedPenalty(p.dina, [{ level: 1, actionId: fine, amount: 50_000 }], day(m(6), 5));
    const approved = await approve((await createRun(m(6))).id);
    const dina = lineOf(approved, p.dina);
    expect(dina).toMatchObject({ paymentMethod: 'CASH', penaltyAmount: 500_000, net: 0, flags: ['NET_FLOORED'] });
    const slip = (await http(app).get(`/hr/payroll-runs/${approved.id}/lines/${dina.id}`).expect(200)).body.data as Payslip;
    expect(slip).toMatchObject({ notDeducted: 50_000, paymentMethod: 'CASH' });
    expectSplit(approved, 480_000, 900_000);
    // Decision 6: the 0.00 line is on the cash list.
    expect(rowsOf(await cashListFile(approved.id), 4)).toEqual([
      [await code(p.amira), 9_000],
      [await code(p.dina), 0],
    ]);
    expect(totalOf(await cashListFile(approved.id), 4)).toBe(9_000);
    expect(await filtered(approved, 'CASH')).toEqual([p.amira, p.dina].sort());
  });

  it('bank_employee_cannot_lose_bank_details_without_switching_to_cash (scenario 11)', async () => {
    const m = nextYear();
    const p = await fixture();
    await toBank(p.bassem, '2002');
    const june = await approve((await createRun(m(6))).id);
    const refused = await patch(p.bassem, { bankAccountNumber: null, iban: null }).expect(400);
    expect(refused.body.error).toBe(ErrorCode.BANK_DETAILS_REQUIRED);
    expect(await getEmployee(p.bassem)).toMatchObject({ paymentMethod: 'BANK', bankAccountNumber: '2002' });
    // Decision 2: switching alone keeps the details.
    await toCash(p.bassem);
    expect(await getEmployee(p.bassem)).toMatchObject({ paymentMethod: 'CASH', bankAccountNumber: '2002' });
    await patch(p.bassem, { paymentMethod: 'BANK' }).expect(200);
    // Clearing and switching to Cash in one save: saved and audited.
    await patch(p.bassem, { bankAccountNumber: null, iban: null, bankName: null, paymentMethod: 'CASH' }).expect(200);
    const entry = await db.auditEntry.findFirstOrThrow({
      where: { entityId: p.bassem, action: 'hr.employee.update' },
      orderBy: { at: 'desc' },
    });
    expect(entryText(entry)).toContain('paymentMethod');
    // Decision 4: June's bank sheet reads today's details — his row stays, its cells empty.
    const sheet = await bankSheet(june.id);
    const row = sheet.getRow(sheet.getColumn(1).values.indexOf(await code(p.bassem)));
    expect([5, 6, 7].map((c) => row.getCell(c).value)).toEqual([null, null, null]);
    expect(row.getCell(8).value).toBe(4_800);
  });

  it('all_cash_month_gives_empty_bank_sheet (scenario 12)', async () => {
    const m = nextYear();
    const p = await fixture();
    await http(app).post(`/hr/employees/${p.karim}/deactivate`).send({ lastWorkingDay: day(m(6), 30) }).expect(200);
    await toCash(p.amira);
    const approved = await approve((await createRun(m(7))).id);
    expectSplit(approved, 0, 1_830_000);
    expect(rowsOf(await cashListFile(approved.id), 4)).toHaveLength(3);
    expect(totalOf(await cashListFile(approved.id), 4)).toBe(18_300);
    expect(await exportError('bank-sheet', approved.id, 409)).toBe(ErrorCode.NOTHING_TO_EXPORT);
    expect(await filtered(approved, 'BANK')).toEqual([]);
  });

  it('principal_without_salary_access_sees_no_payment_method (scenario 14)', async () => {
    const m = nextYear();
    const p = await fixture();
    await approvedPenalty(p.amira, [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0.5 }], day(m(3), 10));
    await setLateness(m(3), p.karim, 90);
    const run = await createRun(m(3));
    await adjust(run.id, p.bassem, 'ADDITION', 30_000, 'Exam invigilation');
    await approve(run.id);
    const principal = await newUser('principal', null, [BuiltInRole.PRINCIPAL]);
    await asUser(principal, async () => {
      const seen = await getRun(run.id);
      for (const line of seen.lines) expect(line).not.toHaveProperty('paymentMethod');
      expect(seen).not.toHaveProperty('paymentSplit');
      // The run's net still shows.
      expect(seen.totals.net).toBe(3_015_000);
      // A method filter matches nothing they can't see the pay of.
      expect(await filtered(seen, 'CASH')).toEqual([]);
      expect(await getEmployee(p.dina)).not.toHaveProperty('paymentMethod');
      await http(app).get(`/hr/payroll-runs/${run.id}/bank-sheet`).expect(403);
      await http(app).get(`/hr/payroll-runs/${run.id}/cash-list`).expect(403);
    });
    // The activity log says the method changed, without the values.
    await toBank(p.dina, '2004');
    const viewer = await newUser('no-salary-viewer', null, [await customRole(['core.audit.view', 'hr.employees.view'])]);
    const entries = await asUser(viewer, async () => (await http(app).get(`/audit/records/employee/${p.dina}`).expect(200)).body.data as AuditEntry[]);
    const update = entries.find((e) => e.action === 'hr.employee.update')!;
    expect(update.changes.find((c) => c.field === 'paymentMethod')).toEqual({ field: 'paymentMethod', hidden: true });
  });

  it('method_change_blocked_for_own_record_and_without_salary_access (scenario 15)', async () => {
    const p = await fixture();
    // An HR officer linked to their own record (Karim's, here) can't switch their own method.
    const officer = await newUser('hr-officer', p.karim, [BuiltInRole.HR_OFFICER]);
    const own = await asUser(officer, () => patch(p.karim, { paymentMethod: 'CASH' }).expect(403));
    expect(own.body.error).toBe(ErrorCode.OWN_PAY_CHANGE);
    // Someone who edits employees without salary access: the phone saves; the method is neither
    // shown nor changed; sending one is refused.
    const editor = await newUser('editor', null, [await customRole(['hr.employees.view', 'hr.employees.edit'])]);
    await asUser(editor, async () => {
      const saved = (await patch(p.dina, { phone: '01011111111' }).expect(200)).body.data as Employee;
      expect(saved).not.toHaveProperty('paymentMethod');
      await patch(p.dina, { paymentMethod: 'BANK' }).expect(403);
    });
    expect(await getEmployee(p.dina)).toMatchObject({ phone: '01011111111', paymentMethod: 'CASH' });
  });

  it('a_stage_head_whose_salary_scope_is_their_stage_filters_by_cash_and_sees_only_their_stage_cash_lines_and_no_split', async () => {
    const m = nextYear();
    const p = await fixture();
    // Another stage, with its own cash-paid employee.
    const otherStage = (await db.stage.create({ data: { nameEn: unique('Prep'), nameAr: unique('إعدادي') } })).id;
    const elsewhere = await employee({ stageId: otherStage, paymentMethod: 'CASH', basicSalary: 300_000 });
    const run = await createRun(m(3));
    expect(lineOf(run, elsewhere.id).paymentMethod).toBe('CASH');
    // Every run line, but salaries (and so the method) only of their own stage.
    const head = await newUser('stage-head-pm', p.amira, [
      await customRole([
        ['hr.employees.view', 'own_stage'],
        ['hr.employees.view_salary', 'own_stage'],
        'hr.payroll.view',
      ]),
    ]);
    await asUser(head, async () => {
      const cash = await getRun(run.id, { paymentMethod: 'CASH' });
      expect(cash.lines.map((l) => l.employeeId).sort()).toEqual([p.bassem, p.dina].sort());
      for (const line of cash.lines) expect(line.paymentMethod).toBe('CASH');
      expect(cash).not.toHaveProperty('paymentSplit');
      // The other stage's cash line is in the run, but without its method.
      const all = await getRun(run.id);
      expect(lineOf(all, elsewhere.id)).not.toHaveProperty('paymentMethod');
    });
  });

  it('bank_plus_cash_always_equals_run_net (scenario 16)', async () => {
    const m = nextYear();
    const p = await fixture();
    // Created, recalculated after a switch, approved, then a mixed month: every split and every
    // export total adds up to the run's net.
    const april = await createRun(m(4));
    expectSplit(april, 2_100_000, 930_000);
    await toBank(p.dina, '2004');
    expectSplit(await recalculate(april.id), 2_550_000, 480_000);
    const approved = await approve(april.id);
    expectSplit(approved, 2_550_000, 480_000);
    const bankTotal = Number(totalOf(await bankSheet(approved.id), 8)) * 100;
    const cashTotal = Number(totalOf(await cashListFile(approved.id), 4)) * 100;
    expect(bankTotal + cashTotal).toBe(approved.totals.net);
    expect((await cashList(approved.id)).totalNet).toBe(cashTotal);
  });
});
