import { INestApplication } from '@nestjs/common';
import {
  ErrorCode,
  HrEvent,
  type CreateEmployeeRequest,
  type LatenessMonth,
  type PayrollRun,
  type Payslip,
  type ViolationLevelInput,
} from '@school-erp/shared';
import ExcelJS from 'exceljs';
import type { Response } from 'supertest';
import { todayIsoDate } from '../src/common/utils/dates.util';
import { DatabaseService } from '../src/database/database.service';
import { http, unique } from './helpers';
import { outboxEvents, outboxIdle } from './helpers/events';
import { createAppAsTestUser } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { ACTION_ID } from './helpers/penalty-actions';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * B2 (time-walk blocker, lead 2026-11-29): a month's payroll run has a line for every employee
 * active on any day of it — hired on or before its last day, and active now or deactivated on or
 * after its first day — on Create, Recalculate and Approve alike (§6). A leaver whose month is still
 * a draft is paid for it in full.
 *
 * The blind scenarios (2027 in the brief) run in a past year each (penalties can't be dated ahead):
 * "May" is `${year}-05`, "June" `${year}-06`. The app records a deactivation on today's school day;
 * a fixture backdates it to the scenario's day. Before each test every other employee is put out of
 * every month, so a run holds exactly the test's people and its totals can be checked by hand.
 */

/** Divisor 30, grace 0 (the defaults). Amal 9,000 (day 300), Bassem 12,000 (day 400). */
const AMAL = 900_000;
const BASSEM = 1_200_000;
const DINA = 750_000;

let yearSeq = 1981;
const usedMonths: string[] = [];
/** A fresh year per test: its May and June. */
const nextYear = () => {
  const y = yearSeq++;
  const may = `${y}-05`;
  const june = `${y}-06`;
  const april = `${y}-04`;
  usedMonths.push(april, may, june);
  return { april, may, june };
};
const day = (month: string, d: number) => `${month}-${String(d).padStart(2, '0')}`;

const binary = (res: Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('HR payroll — leavers and joiners in a month (B2, e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let stageId: string;
  let departmentId: string;
  let jobTitleId: string;
  let groupId: string;

  const employee = async (overrides: Partial<CreateEmployeeRequest> = {}) =>
    (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn: unique('Employee'),
          nameAr: unique('موظف'),
          gender: 'FEMALE',
          dateOfBirth: '1950-01-01',
          phone: '01000000000',
          hireDate: '1975-09-01',
          stageId,
          departmentId,
          jobTitleId,
          workSystem: 'FULL_TIME',
          basicSalary: AMAL,
          // Paid by bank (§3, 2026-11-30): the bank sheet lists them.
          bankAccountNumber: '0001',
          ...overrides,
        })
        .expect(201)
    ).body.data.id as string;

  /** Deactivates through the API with `isoDay` as the last working day (§3). */
  const deactivate = async (id: string, isoDay: string) => {
    const res = await http(app).post(`/hr/employees/${id}/deactivate`).send({ lastWorkingDay: isoDay }).expect(200);
    expect(res.body.data).toMatchObject({ status: 'INACTIVE', deactivatedOn: isoDay });
  };
  const reactivate = (id: string) => http(app).post(`/hr/employees/${id}/reactivate`).expect(200);

  const violation = async (levels: ViolationLevelInput[]) =>
    (
      await http(app)
        .post(`/hr/penalty-groups/${groupId}/violations`)
        .send({ nameEn: unique('Violation'), nameAr: unique('مخالفة'), levels })
        .expect(201)
    ).body.data.id as string;
  const recordPenalty = (employeeId: string, violationId: string, date: string) =>
    http(app).post('/hr/penalties').send({ employeeId, violationId, date });
  const approvePenalty = (id: string) => http(app).post(`/hr/penalties/${id}/approve`).expect(200);
  const deductDays = (days: number): ViolationLevelInput[] => [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days }];

  const setLateness = (month: string, employeeId: string, minutes: number) =>
    http(app).put(`/hr/lateness/${month}`).send({ entries: [{ employeeId, minutes }] });
  const latenessMonth = async (month: string) =>
    (await http(app).get('/hr/lateness').query({ month, limit: 100 }).expect(200)).body.data as LatenessMonth;

  const getRun = async (id: string) =>
    (await http(app).get(`/hr/payroll-runs/${id}`).query({ limit: '500' }).expect(200)).body.data as PayrollRun;
  const createRun = async (month: string) =>
    getRun((await http(app).post('/hr/payroll-runs').send({ month }).expect(201)).body.data.id);
  const recalculate = async (id: string) =>
    getRun((await http(app).post(`/hr/payroll-runs/${id}/recalculate`).expect(200)).body.data.id);
  const approve = (id: string) => http(app).post(`/hr/payroll-runs/${id}/approve`);
  const approveOk = async (id: string) => {
    await approve(id).expect(200);
    await outboxIdle(app);
    return getRun(id);
  };
  const addAdjustment = (id: string, body: Record<string, unknown>) =>
    http(app).post(`/hr/payroll-runs/${id}/adjustments`).send(body);
  const payslip = async (runId: string, lineId: string) =>
    (await http(app).get(`/hr/payroll-runs/${runId}/lines/${lineId}`).expect(200)).body.data as Payslip;
  const bankSheet = async (id: string) => {
    const res = await http(app).get(`/hr/payroll-runs/${id}/bank-sheet`).buffer(true).parse(binary).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    return wb.worksheets[0];
  };

  const lineOf = (run: PayrollRun, employeeId: string) => run.lines.find((l) => l.employeeId === employeeId);
  const inRun = (run: PayrollRun, employeeId: string) => lineOf(run, employeeId) !== undefined;

  beforeAll(async () => {
    ({ app } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    stageId = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    const mk = async (path: string) =>
      (await http(app).post(path).send({ nameEn: unique('x'), nameAr: unique('س') }).expect(201)).body.data.id as string;
    departmentId = await mk('/hr/departments');
    jobTitleId = await mk('/hr/job-titles');
    groupId = (
      await http(app).post('/hr/penalty-groups').send({ nameEn: unique('Group'), nameAr: unique('مجموعة') }).expect(201)
    ).body.data.id as string;
  });

  beforeEach(async () => {
    // Everyone from earlier tests (and suites) out of every month: a run holds only this test's people.
    await db.employee.updateMany({ data: { status: 'INACTIVE', deactivatedOn: new Date('1900-01-01T00:00:00.000Z') } });
  });

  afterAll(async () => {
    const runIds = (await db.payrollRun.findMany({ where: { month: { in: usedMonths } }, select: { id: true } })).map((r) => r.id);
    await db.accountingPayrollRun.deleteMany({ where: { OR: [{ hrRunId: { in: runIds } }, { month: { in: usedMonths } }] } });
    await db.payrollRun.deleteMany({ where: { month: { in: usedMonths } } });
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

  // ── the brief's walk through time ─────────────────────────────────────────

  it('walk: active → May draft → deactivated with last working day 2 June → recalculated → approved with full pay; June includes them (they worked 1–2 June); July does not', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const draft = await createRun(may);
    expect(lineOf(draft, amal)?.net).toBe(AMAL);

    await deactivate(amal, day(june, 2));
    const recalculated = await recalculate(draft.id);
    expect(lineOf(recalculated, amal)?.net).toBe(AMAL);
    // They left after May: May's run says nothing about it.
    expect(lineOf(recalculated, amal)?.leftOn).toBeUndefined();

    const approved = await approveOk(draft.id);
    expect(lineOf(approved, amal)).toMatchObject({ monthSalary: AMAL, net: AMAL });
    expect(approved.totals.net).toBe(AMAL);

    expect(inRun(await createRun(june), amal)).toBe(true);
    const july = `${june.slice(0, 4)}-07`;
    usedMonths.push(july);
    expect(inRun(await createRun(july), amal)).toBe(false);
  });

  it('walk: contract ends 31 May; HR deactivates on 2 June with last working day 31 May → in May (full pay, "Left 31 May"), not in June', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const draft = await createRun(may);
    // The click comes on 2 June; the day is the contract's last, 31 May.
    await deactivate(amal, day(may, 31));
    const approved = await approveOk((await recalculate(draft.id)).id);
    expect(lineOf(approved, amal)).toMatchObject({ net: AMAL, leftOn: day(may, 31) });
    expect(inRun(await createRun(june), amal)).toBe(false);
  });

  it('contract ended 31 May, May approved on 1 June, HR deactivates on 5 June with last working day 31 May → allowed, May unchanged, not in June', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const approved = await approveOk((await createRun(may)).id);
    await deactivate(amal, day(may, 31));
    const after = await getRun(approved.id);
    // The approved month never changes (the screen may now say "Left 31 May" on it).
    expect(after.totals).toEqual(approved.totals);
    expect(lineOf(after, amal)).toMatchObject({ net: AMAL, leftOn: day(may, 31) });
    expect(inRun(await createRun(june), amal)).toBe(false);
  });

  it('a last working day after today or before the hire date → 400 LAST_WORKING_DAY_INVALID; no body → today', async () => {
    const amal = await employee({ hireDate: '1980-03-10' });
    for (const lastWorkingDay of ['1980-03-09', '2999-01-01']) {
      const res = await http(app).post(`/hr/employees/${amal}/deactivate`).send({ lastWorkingDay }).expect(400);
      expect(res.body.error).toBe(ErrorCode.LAST_WORKING_DAY_INVALID);
    }
    const res = await http(app).post(`/hr/employees/${amal}/deactivate`).expect(200);
    expect(res.body.data.deactivatedOn).toBe(todayIsoDate());
    // The audit entry has the day.
    const entry = await db.auditEntry.findFirstOrThrow({
      where: { entityId: amal, action: 'hr.employee.deactivate' },
      orderBy: { at: 'desc' },
    });
    expect(JSON.stringify(entry.changes)).toContain(todayIsoDate());
  });

  it('the penalty picker (§4 gap 3): active employees and leavers whose last working day is in an open month; not one in an approved month', async () => {
    const { april, may } = nextYear();
    const stays = await employee();
    const leftInOpen = await employee();
    const leftInApproved = await employee();
    await deactivate(leftInApproved, day(april, 20));
    await approveOk((await createRun(april)).id);
    await deactivate(leftInOpen, day(may, 20));
    // Searched by code (the API's search), as the picker does.
    const listed = async (id: string) => {
      const { code } = await db.employee.findUniqueOrThrow({ where: { id }, select: { code: true } });
      const found = (await http(app).get('/hr/employees').query({ penaltyRecordable: 'true', search: code }).expect(200)).body
        .data as { id: string; deactivatedOn?: string }[];
      return found.find((e) => e.id === id);
    };
    expect(await listed(stays)).toBeDefined();
    expect((await listed(leftInOpen))?.deactivatedOn).toBe(day(may, 20));
    expect(await listed(leftInApproved)).toBeUndefined();
  });

  // ── blind scenarios ───────────────────────────────────────────────────────

  it('includes_employee_deactivated_mid_month_when_run_created_after_month_end (scenario 1)', async () => {
    const { may } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 20));
    const run = await createRun(may);
    expect(lineOf(run, amal)).toMatchObject({ monthSalary: AMAL, net: AMAL });
  });

  it('recalculate_keeps_employee_deactivated_after_run_was_created (scenario 2)', async () => {
    const { may } = nextYear();
    const amal = await employee();
    const run = await createRun(may);
    await deactivate(amal, day(may, 20));
    expect(lineOf(await recalculate(run.id), amal)?.net).toBe(AMAL);
  });

  it('approve_keeps_mid_month_leaver_and_totals_include_them (scenario 3)', async () => {
    const { may } = nextYear();
    const amal = await employee();
    const bassem = await employee({ basicSalary: BASSEM });
    const run = await createRun(may);
    await deactivate(amal, day(may, 20));
    await recalculate(run.id);

    const approved = await approveOk(run.id);
    expect(lineOf(approved, amal)?.net).toBe(AMAL);
    expect(lineOf(approved, bassem)?.net).toBe(BASSEM);
    expect(approved.totals.net).toBe(AMAL + BASSEM);
    expect(await outboxEvents(db, HrEvent.PAYROLL_APPROVED, { runId: run.id })).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ totals: expect.objectContaining({ net: AMAL + BASSEM }) }) }),
    ]);
    const sheet = await bankSheet(run.id);
    expect(sheet.actualRowCount - 2).toBe(2); // header, 2 rows, total
    expect(sheet.getRow(sheet.actualRowCount).getCell(8).value).toBe((AMAL + BASSEM) / 100);
  });

  it('next_month_run_excludes_previous_month_leaver (scenario 4)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const bassem = await employee({ basicSalary: BASSEM });
    await deactivate(amal, day(may, 20));
    const run = await createRun(june);
    expect(inRun(run, amal)).toBe(false);
    expect(inRun(await recalculate(run.id), amal)).toBe(false);
    const approved = await approveOk(run.id);
    expect(inRun(approved, amal)).toBe(false);
    expect(lineOf(approved, bassem)?.net).toBe(BASSEM);
    expect(approved.lines).toHaveLength(1);
  });

  it('excludes_employee_deactivated_on_day_before_month_start (scenario 5)', async () => {
    const { april, may } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(april, 30));
    expect(inRun(await createRun(may), amal)).toBe(false);
  });

  it('includes_employee_deactivated_on_first_day_of_month (scenario 6)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 1));
    expect(lineOf(await createRun(may), amal)?.net).toBe(AMAL);
    expect(inRun(await createRun(june), amal)).toBe(false);
  });

  it('includes_employee_deactivated_on_last_day_of_month_and_not_next_month (scenario 7)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 31));
    expect(lineOf(await createRun(may), amal)?.net).toBe(AMAL);
    expect(inRun(await createRun(june), amal)).toBe(false);
  });

  it('employee_deactivated_on_first_of_next_month_is_paid_both_months (scenario 8)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(june, 1));
    expect(lineOf(await createRun(may), amal)?.net).toBe(AMAL);
    expect(lineOf(await createRun(june), amal)?.net).toBe(AMAL);
  });

  it('recalculate_adds_employee_hired_mid_month (scenario 9)', async () => {
    const { may } = nextYear();
    await employee();
    const run = await createRun(may);
    const dina = await employee({ basicSalary: DINA, hireDate: day(may, 17) });
    expect(inRun(run, dina)).toBe(false);
    expect(lineOf(await recalculate(run.id), dina)?.net).toBe(DINA);
  });

  it('includes_employee_hired_on_last_day_of_month (scenario 10)', async () => {
    const { may } = nextYear();
    const dina = await employee({ basicSalary: DINA, hireDate: day(may, 31) });
    expect(lineOf(await createRun(may), dina)?.net).toBe(DINA);
  });

  it('excludes_employee_hired_on_first_day_of_next_month (scenario 11)', async () => {
    const { may, june } = nextYear();
    await employee();
    const run = await createRun(may);
    const dina = await employee({ basicSalary: DINA, hireDate: day(june, 1) });
    expect(inRun(await recalculate(run.id), dina)).toBe(false);
    expect(lineOf(await createRun(june), dina)?.net).toBe(DINA);
  });

  it('hire_date_moved_past_month_end_removes_line_and_marks_adjustment_not_applied (scenario 12)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const dina = await employee({ basicSalary: DINA, hireDate: day(may, 17) });
    const run = await createRun(may);
    await addAdjustment(run.id, { employeeId: dina, type: 'ADDITION', amount: 50_000, reason: 'Bonus' }).expect(201);
    await http(app).patch(`/hr/employees/${dina}`).send({ hireDate: day(june, 3) }).expect(200);

    const after = await recalculate(run.id);
    expect(inRun(after, dina)).toBe(false);
    expect(after.notAppliedAdjustments.find((a) => a.employeeId === dina)).toMatchObject({ applied: false, amount: 50_000 });
    expect(after.totals.net).toBe(AMAL);
    expect(lineOf(after, amal)?.net).toBe(AMAL);
  });

  it('leaver_last_month_applies_approved_penalty_and_adjustment (scenario 13)', async () => {
    const { may } = nextYear();
    const bassem = await employee({ basicSalary: BASSEM });
    const penalty = (await recordPenalty(bassem, await violation(deductDays(0.5)), day(may, 12)).expect(201)).body.data.id as string;
    await approvePenalty(penalty);
    const run = await createRun(may);
    await addAdjustment(run.id, { employeeId: bassem, type: 'ADDITION', amount: 150_000, reason: 'Exam bonus' }).expect(201);
    await deactivate(bassem, day(may, 25));

    const approved = await approveOk(run.id);
    expect(lineOf(approved, bassem)).toMatchObject({ penaltyAmount: 20_000, adjustmentAdditions: 150_000, net: 1_330_000 });
  });

  it('leaver_pending_penalty_blocks_month_approval_then_counts (scenario 14)', async () => {
    const { may } = nextYear();
    const bassem = await employee({ basicSalary: BASSEM });
    const penalty = (await recordPenalty(bassem, await violation(deductDays(1)), day(may, 22)).expect(201)).body.data.id as string;
    await deactivate(bassem, day(may, 25));
    const run = await createRun(may);

    const refused = await approve(run.id).expect(409);
    expect(refused.body.error).toBe(ErrorCode.PENDING_PENALTIES);
    expect(lineOf(await getRun(run.id), bassem)?.flags).toEqual(['PENDING_PENALTIES']);

    // A leaver's pending penalty can still be decided (the stage here has no head: HR's step only).
    await approvePenalty(penalty);
    const approved = await approveOk(run.id);
    expect(lineOf(approved, bassem)).toMatchObject({ penaltyAmount: 40_000, net: 1_160_000 });
  });

  it('leaver_lateness_in_last_month_is_deducted (scenario 15)', async () => {
    const { may } = nextYear();
    const amal = await employee();
    await setLateness(may, amal, 90).expect(200);
    await deactivate(amal, day(may, 20));
    const run = await createRun(may);

    const approved = await approveOk(run.id);
    const line = lineOf(approved, amal)!;
    expect(line).toMatchObject({ latenessMinutes: 90, latenessDays: 0.75, latenessAmount: 22_500, net: 877_500 });
    expect(await payslip(run.id, line.id)).toMatchObject({ latenessMinutes: 90, latenessGraceMinutes: 0, latenessDays: 0.75 });
  });

  it('leaver_lateness_in_last_month_is_deducted, variant: minutes entered after deactivation → allowed, same result (scenario 15, gap 3)', async () => {
    const { may } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 20));
    // The leaver is on May's lateness list, with the day they left.
    expect((await latenessMonth(may)).items.find((r) => r.employee.id === amal)).toMatchObject({ leftOn: day(may, 20) });
    await setLateness(may, amal, 90).expect(200);
    const run = await createRun(may);
    expect(lineOf(await approveOk(run.id), amal)).toMatchObject({ latenessAmount: 22_500, net: 877_500 });
  });

  it('gap 3 — lateness for a leaver in a month whose run they are not in → 409, nothing written; not on that month’s list', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 20));
    const res = await setLateness(june, amal, 30).expect(409);
    expect(res.body.error).toBe(ErrorCode.EMPLOYEE_INACTIVE);
    expect((await latenessMonth(june)).items.find((r) => r.employee.id === amal)).toBeUndefined();
    expect(await db.latenessEntry.count({ where: { employeeId: amal } })).toBe(0);
  });

  it('gap 3 — a leaver’s penalty dated on or before the deactivation day → recorded; after it → 409', async () => {
    const { may } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 20));
    await recordPenalty(amal, await violation(deductDays(1)), day(may, 19)).expect(201);
    await recordPenalty(amal, await violation(deductDays(1)), day(may, 20)).expect(201);
    const after = await recordPenalty(amal, await violation(deductDays(1)), day(may, 21)).expect(409);
    expect(after.body.error).toBe(ErrorCode.EMPLOYEE_INACTIVE);
  });

  it('gap 4 — an adjustment can be added to and removed from a leaver’s draft line', async () => {
    const { may } = nextYear();
    const amal = await employee();
    await deactivate(amal, day(may, 20));
    const run = await createRun(may);
    await addAdjustment(run.id, { employeeId: amal, type: 'DEDUCTION', amount: 10_000, reason: 'Advance' }).expect(201);
    // Read back with every line: the adjustment rides on the leaver's line.
    const adjustment = lineOf(await getRun(run.id), amal)!.adjustments[0];
    expect(adjustment.applied).toBe(true);
    expect(lineOf(await getRun(run.id), amal)?.net).toBe(AMAL - 10_000);
    await http(app).delete(`/hr/payroll-runs/${run.id}/adjustments/${adjustment.id}`).expect(200);
    expect(lineOf(await getRun(run.id), amal)?.net).toBe(AMAL);
  });

  it('part_time_leaver_lateness_and_unscaled_fixed_fine (scenario 16)', async () => {
    const { may } = nextYear();
    const carim = await employee({ workSystem: 'PART_TIME_3', basicSalary: 1_000_000 });
    const fine = (
      await http(app)
        .post('/hr/penalty-actions')
        .send({ nameEn: unique('Fixed fine'), nameAr: unique('غرامة'), effect: 'DEDUCT_AMOUNT' })
        .expect(201)
    ).body.data.id as string;
    const penalty = (await recordPenalty(carim, await violation([{ level: 1, actionId: fine, amount: 20_000 }]), day(may, 14)).expect(201))
      .body.data.id as string;
    await approvePenalty(penalty);
    await setLateness(may, carim, 130).expect(200);
    await deactivate(carim, day(may, 31));

    const approved = await approveOk((await createRun(may)).id);
    expect(lineOf(approved, carim)).toMatchObject({
      monthSalary: 600_000,
      latenessDays: 1.25,
      latenessAmount: 25_000,
      penaltyAmount: 20_000,
      net: 555_000,
    });
  });

  it('deactivated_then_reactivated_is_included_in_both_months (scenario 17)', async () => {
    const { may, june } = nextYear();
    const amal = await employee();
    const run = await createRun(may);
    await deactivate(amal, day(may, 10));
    // While away, May keeps them — "active now only" would drop them here.
    expect(lineOf(await recalculate(run.id), amal)).toMatchObject({ net: AMAL, leftOn: day(may, 10) });
    await reactivate(amal);
    expect(lineOf(await recalculate(run.id), amal)).toMatchObject({ net: AMAL });
    expect(lineOf(await recalculate(run.id), amal)?.leftOn).toBeUndefined();
    expect(lineOf(await createRun(june), amal)?.net).toBe(AMAL);
  });

  it('approved_run_never_changes_after_reactivation_or_record_edits (scenario 18)', async () => {
    const { april, may, june } = nextYear();
    const amal = await employee();
    const bassem = await employee({ basicSalary: BASSEM });
    await deactivate(bassem, day(april, 20));
    await deactivate(amal, day(may, 20));
    const approved = await approveOk((await createRun(may)).id);
    expect(lineOf(approved, amal)?.net).toBe(AMAL);
    expect(inRun(approved, bassem)).toBe(false);

    await reactivate(bassem);
    await http(app).patch(`/hr/employees/${amal}`).send({ basicSalary: 950_000 }).expect(200);
    expect((await http(app).post(`/hr/payroll-runs/${approved.id}/recalculate`).expect(409)).body.error).toBe(ErrorCode.PAYROLL_APPROVED);
    expect(
      (await addAdjustment(approved.id, { employeeId: amal, type: 'ADDITION', amount: 100, reason: 'x' }).expect(409)).body.error,
    ).toBe(ErrorCode.PAYROLL_APPROVED);

    const again = await getRun(approved.id);
    expect(again.totals).toEqual(approved.totals);
    expect(again.lines.map(({ leftOn: _l, ...l }) => l)).toEqual(approved.lines.map(({ leftOn: _l, ...l }) => l));
    expect(inRun(again, bassem)).toBe(false);
    expect(lineOf(await createRun(june), bassem)?.net).toBe(BASSEM);
  });

  it('approved_run_never_changes_after_reactivation_or_record_edits, variant: May still a draft → the reactivated April leaver is included (scenario 18, accepted edge, gap 2)', async () => {
    const { april, may } = nextYear();
    const bassem = await employee({ basicSalary: BASSEM });
    await deactivate(bassem, day(april, 20));
    const run = await createRun(may);
    expect(inRun(run, bassem)).toBe(false);
    await reactivate(bassem);
    // Only the last deactivation is kept (GUESS): once active again, every month from the hire date.
    expect(lineOf(await recalculate(run.id), bassem)?.net).toBe(BASSEM);
  });
});
