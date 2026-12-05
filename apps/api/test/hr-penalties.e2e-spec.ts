import { INestApplication } from '@nestjs/common';
import {
  ErrorCode,
  HrCatalogueKey,
  type CreateEmployeeRequest,
  type PenaltyRecord,
  type RepetitionWindow,
  type ViolationLevelInput,
} from '@school-erp/shared';
import { todayIsoDate } from '../src/common/utils/dates.util';
import { DatabaseService } from '../src/database/database.service';
import { http, unique } from './helpers';
import { createAppAsTestUser } from './helpers/as-test-user';
import { historyMark, historyRows, waitForCount } from './helpers/history';
import { deleteEmployees } from './helpers/employees';
import { ACTION, ACTION_ID } from './helpers/penalty-actions';
import { cleanUpSideEffects } from './helpers/side-effects';

const LEVELS_5: ViolationLevelInput[] = [
  { level: 1, actionId: ACTION_ID.NOTICE },
  { level: 2, actionId: ACTION_ID.WARNING },
  { level: 3, actionId: ACTION_ID.DEDUCT_DAYS, days: 1 },
  { level: 4, actionId: ACTION_ID.DEDUCT_DAYS, days: 2 },
  { level: 5, actionId: ACTION_ID.DEDUCT_DAYS, days: 5 },
];
const DEDUCT_1: ViolationLevelInput[] = [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 1 }];

/** Months this suite puts payroll runs in (far from other suites' data). */
const LOCKED_MONTH = '2024-03';

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('HR penalty catalogue and records (e2e)', () => {
  let app: INestApplication;
  let userId: string;
  let db: DatabaseService;
  let stageId: string;
  let departmentId: string;
  let jobTitleId: string;
  let groupId: string;

  const employee = async (overrides: Partial<CreateEmployeeRequest> = {}) => {
    const res = await http(app)
      .post('/hr/employees')
      .send({
        nameEn: unique('Employee'),
        nameAr: unique('موظف'),
        gender: 'MALE',
        dateOfBirth: '1990-01-01',
        phone: '01000000000',
        hireDate: '2020-09-01',
        stageId,
        departmentId,
        jobTitleId,
        workSystem: 'FULL_TIME',
        basicSalary: 1_000_000,
        ...overrides,
      })
      .expect(201);
    return res.body.data.id as string;
  };

  const newViolation = (levels: ViolationLevelInput[] = LEVELS_5, note?: string) =>
    http(app)
      .post(`/hr/penalty-groups/${groupId}/violations`)
      .send({ nameEn: unique('Violation'), nameAr: unique('مخالفة'), note, levels });

  const violation = async (levels: ViolationLevelInput[] = LEVELS_5, note?: string) =>
    (await newViolation(levels, note).expect(201)).body.data.id as string;

  /** A violation that repeats within a day (§4: once per day off). */
  const repeatingViolation = async () =>
    (
      await http(app)
        .post(`/hr/penalty-groups/${groupId}/violations`)
        .send({ nameEn: unique('Violation'), nameAr: unique('مخالفة'), oncePerDay: false, levels: LEVELS_5 })
        .expect(201)
    ).body.data.id as string;

  const record = (employeeId: string, violationId: string, date: string, note?: string) =>
    http(app).post('/hr/penalties').send({ employeeId, violationId, date, note });

  const recordOk = async (employeeId: string, violationId: string, date: string) =>
    (await record(employeeId, violationId, date).expect(201)).body.data as PenaltyRecord;

  const approve = (id: string) => http(app).post(`/hr/penalties/${id}/approve`);
  const approveOk = async (id: string) =>
    (await approve(id).expect(200)).body.data as PenaltyRecord;
  const cancel = (id: string, reason?: string) =>
    http(app).post(`/hr/penalties/${id}/cancel`).send(reason === undefined ? {} : { reason });

  /** Records and approves one penalty; returns the approved record. */
  const approvedOn = async (employeeId: string, violationId: string, date: string) =>
    approveOk((await recordOk(employeeId, violationId, date)).id);

  const getRecord = async (id: string) =>
    (await http(app).get(`/hr/penalties/${id}`).expect(200)).body.data as PenaltyRecord;

  const preview = (employeeId: string, violationId: string, date: string) =>
    http(app).get('/hr/penalties/preview').query({ employeeId, violationId, date });

  const setWindow = (repetitionWindow: RepetitionWindow) =>
    http(app).patch('/hr/settings').send({ penalties: { repetitionWindow } }).expect(200);

  const tomorrow = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return todayIsoDate(d);
  };

  // History is read from the append-only audit log: only what this suite wrote.
  let mark = BigInt(0);

  beforeAll(async () => {
    ({ app, user: { id: userId } } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    mark = await historyMark(db);
    stageId = (await db.stage.create({ data: { nameEn: 'Primary', nameAr: 'ابتدائي' } })).id;
    const mk = async (path: string) =>
      (await http(app).post(path).send({ nameEn: unique('x'), nameAr: unique('س') }).expect(201))
        .body.data.id as string;
    departmentId = await mk('/hr/departments');
    jobTitleId = await mk('/hr/job-titles');
    groupId = (
      await http(app)
        .post('/hr/penalty-groups')
        .send({ nameEn: 'General table A', nameAr: 'الجدول العام أ' })
        .expect(201)
    ).body.data.id as string;
  });

  afterEach(async () => {
    await setWindow('CONTRACT_YEAR');
  });

  afterAll(async () => {
    await db.payrollRun.deleteMany({ where: { month: LOCKED_MONTH } });
    await db.penaltyRecord.deleteMany({});
    await db.violationLevel.deleteMany({});
    await db.violation.deleteMany({});
    await db.penaltyGroup.deleteMany({});
    await deleteEmployees(db);
    await db.department.deleteMany({});
    await db.jobTitle.deleteMany({});
    await db.stage.deleteMany({});
    await db.schoolSetting.deleteMany({ where: { key: { startsWith: 'hr.' } } });
    await app.close();
  });

  // ── Catalogue ─────────────────────────────────────────────────────────────

  it('DEDUCT_DAYS level without days, or days ≤ 0 → 400; NOTICE with days → 400', async () => {
    for (const levels of [
      [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS }],
      [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: null }],
      [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0 }],
      [{ level: 1, actionId: ACTION_ID.NOTICE, days: 1 }],
    ] as ViolationLevelInput[][]) {
      const res = await newViolation(levels).expect(400);
      expect(res.body.error).toBe(ErrorCode.INVALID_LEVELS);
    }
    await newViolation([{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: -1 }]).expect(400);
    // INVESTIGATION may carry days, or not.
    await newViolation([
      { level: 1, actionId: ACTION_ID.INVESTIGATION },
      { level: 2, actionId: ACTION_ID.INVESTIGATION, days: 2 },
    ]).expect(201);
  });

  it('Levels with a gap (1, 3) or more than 5 → 400', async () => {
    const gap = await newViolation([
      { level: 1, actionId: ACTION_ID.NOTICE },
      { level: 3, actionId: ACTION_ID.WARNING },
    ]).expect(400);
    expect(gap.body.error).toBe(ErrorCode.INVALID_LEVELS);
    const six = await newViolation([
      ...LEVELS_5,
      { level: 6, actionId: ACTION_ID.DISMISSAL },
    ]).expect(400);
    expect(six.body.error).toBe(ErrorCode.INVALID_LEVELS);
    const none = await newViolation([]).expect(400);
    expect(none.body.error).toBe(ErrorCode.INVALID_LEVELS);
    // The same rule applies to PATCH.
    const id = await violation();
    const patch = await http(app)
      .patch(`/hr/violations/${id}`)
      .send({ levels: [{ level: 2, actionId: ACTION_ID.NOTICE }] })
      .expect(400);
    expect(patch.body.error).toBe(ErrorCode.INVALID_LEVELS);
  });

  it('Level days 0.3 → 400; 0.25 and 5 → accepted; 30.25 → 400', async () => {
    await newViolation([{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0.3 }]).expect(400);
    await newViolation([{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 30.25 }]).expect(400);
    const ok = await newViolation([
      { level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 0.25 },
      { level: 2, actionId: ACTION_ID.DEDUCT_DAYS, days: 5 },
    ]).expect(201);
    expect(ok.body.data.levels).toEqual([
      { level: 1, action: { ...ACTION.DEDUCT_DAYS, isActive: true }, days: 0.25, percent: null, amount: null },
      { level: 2, action: { ...ACTION.DEDUCT_DAYS, isActive: true }, days: 5, percent: null, amount: null },
    ]);
  });

  it('Retiring a violation used by approved penalties → allowed; deleting is not possible', async () => {
    const emp = await employee();
    const v = await violation();
    await approvedOn(emp, v, '2025-10-01');
    const res = await http(app).patch(`/hr/violations/${v}`).send({ isActive: false }).expect(200);
    expect(res.body.data.isActive).toBe(false);
    await http(app).delete(`/hr/violations/${v}`).expect(404);
    await http(app).delete(`/hr/penalty-groups/${groupId}`).expect(404);
    expect(await db.violation.count({ where: { id: v } })).toBe(1);
    // Still listed (retired) in the catalogue.
    const groups = (await http(app).get('/hr/penalty-groups').expect(200)).body.data as {
      violations: { id: string; isActive: boolean }[];
    }[];
    const listed = groups.flatMap((g) => g.violations).find((x) => x.id === v);
    expect(listed).toMatchObject({ isActive: false });
  });

  it('Group create / PATCH works; catalogue edits write history', async () => {
    const created = await http(app)
      .post('/hr/penalty-groups')
      .send({ nameEn: 'Table B', nameAr: 'الجدول ب', sortOrder: 2 })
      .expect(201);
    const g = created.body.data as { id: string };
    expect(created.body.data).toMatchObject({ nameEn: 'Table B', sortOrder: 2, isActive: true });
    const patched = await http(app)
      .patch(`/hr/penalty-groups/${g.id}`)
      .send({ nameEn: 'Table B (edited)', isActive: false })
      .expect(200);
    expect(patched.body.data).toMatchObject({ nameEn: 'Table B (edited)', isActive: false });
    await http(app).patch(`/hr/penalty-groups/${g.id}`).send({ nameEn: null }).expect(400);
    await http(app).patch(`/hr/penalty-groups/${g.id}`).send({ nameEn: '  ' }).expect(400);

    const v = await violation();
    await http(app)
      .patch(`/hr/violations/${v}`)
      .send({ levels: [{ level: 1, actionId: ACTION_ID.WARNING }] })
      .expect(200);

    const idOf = (value: unknown) => (value as { id?: string } | null)?.id;
    const groupRows = async () =>
      (await historyRows(db, mark, HrCatalogueKey.PENALTY_GROUPS)).filter(
        (r) => r.scope === 'CATALOGUE' && r.changedById === userId && idOf(r.newValue) === g.id,
      ).length;
    expect(await waitForCount(groupRows, 2)).toBe(2);
    const violationRows = async () =>
      (await historyRows(db, mark, HrCatalogueKey.VIOLATIONS)).filter(
        (r) => r.scope === 'CATALOGUE' && idOf(r.newValue) === v,
      ).length;
    expect(await waitForCount(violationRows, 2)).toBe(2);
    const edit = (await historyRows(db, mark, HrCatalogueKey.VIOLATIONS)).find(
      (r) => idOf(r.oldValue) === v,
    );
    expect(edit?.action).toBe('hr.violation.update');
    expect(edit?.newValue).toMatchObject({ levels: [{ level: 1, action: { ...ACTION.WARNING, isActive: true }, days: null }] });
  });

  // ── Recording ─────────────────────────────────────────────────────────────

  it('Penalty for an inactive employee dated after the day they were deactivated → 409; on or before it → recorded (gap 3)', async () => {
    const emp = await employee();
    await http(app).post(`/hr/employees/${emp}/deactivate`).expect(200);
    await db.employee.update({ where: { id: emp }, data: { deactivatedOn: new Date('2025-09-30T00:00:00.000Z') } });
    const res = await record(emp, await violation(), '2025-10-01').expect(409);
    expect(res.body.error).toBe(ErrorCode.EMPLOYEE_INACTIVE);
    await record(emp, await violation(), '2025-09-30').expect(201);
    await record(emp, await violation(), '2025-09-12').expect(201);
  });

  it('Penalty for an inactive employee with no deactivation day (deactivated before it was kept) → 409', async () => {
    const emp = await employee();
    await http(app).post(`/hr/employees/${emp}/deactivate`).expect(200);
    await db.employee.update({ where: { id: emp }, data: { deactivatedOn: null } });
    const res = await record(emp, await violation(), '2025-09-01').expect(409);
    expect(res.body.error).toBe(ErrorCode.EMPLOYEE_INACTIVE);
  });

  it('Penalty dated in the future → 400', async () => {
    await record(await employee(), await violation(), tomorrow()).expect(400);
    // Today is fine.
    await record(await employee(), await violation(), todayIsoDate()).expect(201);
  });

  it('Record for a retired violation → 400', async () => {
    const v = await violation();
    await http(app).patch(`/hr/violations/${v}`).send({ isActive: false }).expect(200);
    const res = await record(await employee(), v, '2025-10-01').expect(400);
    expect(res.body.error).toBe(ErrorCode.VIOLATION_RETIRED);
  });

  it('Record a penalty dated in a month with an APPROVED run → 409 PAYROLL_APPROVED', async () => {
    const emp = await employee();
    const v = await violation();
    const pending = await recordOk(emp, v, `${LOCKED_MONTH}-10`);
    await db.payrollRun.create({
      data: { month: LOCKED_MONTH, status: 'APPROVED', approvedAt: new Date() },
    });
    try {
      const res = await record(emp, v, `${LOCKED_MONTH}-11`).expect(409);
      expect(res.body.error).toBe(ErrorCode.PAYROLL_APPROVED);

      // Approve or cancel when that month's payroll is APPROVED → 409 PAYROLL_APPROVED
      expect((await approve(pending.id).expect(409)).body.error).toBe(ErrorCode.PAYROLL_APPROVED);
      expect((await cancel(pending.id, 'typo').expect(409)).body.error).toBe(
        ErrorCode.PAYROLL_APPROVED,
      );
      expect((await getRecord(pending.id)).status).toBe('WAITING_HR');
    } finally {
      await db.payrollRun.deleteMany({ where: { month: LOCKED_MONTH } });
    }
  });

  it('Approve or cancel when that month’s payroll is APPROVED → 409 PAYROLL_APPROVED (approved record)', async () => {
    const emp = await employee();
    const approved = await approvedOn(emp, await violation(), `${LOCKED_MONTH}-05`);
    await db.payrollRun.create({
      data: { month: LOCKED_MONTH, status: 'APPROVED', approvedAt: new Date() },
    });
    try {
      const res = await cancel(approved.id, 'late correction').expect(409);
      expect(res.body.error).toBe(ErrorCode.PAYROLL_APPROVED);
      expect((await getRecord(approved.id)).status).toBe('APPROVED');
    } finally {
      await db.payrollRun.deleteMany({ where: { month: LOCKED_MONTH } });
    }
  });

  it('No DELETE route for penalty records', async () => {
    const rec = await recordOk(await employee(), await violation(), '2025-10-01');
    await http(app).delete(`/hr/penalties/${rec.id}`).expect(404);
    expect((await getRecord(rec.id)).status).toBe('WAITING_HR');
  });

  it('Preview: inactive employee → 409; future date → 400; retired violation → 400', async () => {
    const emp = await employee();
    const v = await violation();
    const ok = await preview(emp, v, '2025-10-01').expect(200);
    expect(ok.body.data).toEqual({ level: 1, action: ACTION.NOTICE, days: null, percent: null, amount: null, priorCount: 0, recount: [], recountElsewhere: 0, startsAs: 'WAITING_HR', reviewSkip: 'RECORDER_IS_HEAD' });
    expect(await db.penaltyRecord.count({ where: { employeeId: emp } })).toBe(0);

    await preview(emp, v, tomorrow()).expect(400);

    const retired = await violation();
    await http(app).patch(`/hr/violations/${retired}`).send({ isActive: false }).expect(200);
    expect((await preview(emp, retired, '2025-10-01').expect(400)).body.error).toBe(
      ErrorCode.VIOLATION_RETIRED,
    );

    await http(app).post(`/hr/employees/${emp}/deactivate`).expect(200);
    await db.employee.update({ where: { id: emp }, data: { deactivatedOn: new Date('2025-09-30T00:00:00.000Z') } });
    expect((await preview(emp, v, '2025-10-01').expect(409)).body.error).toBe(
      ErrorCode.EMPLOYEE_INACTIVE,
    );
  });

  // ── Level ─────────────────────────────────────────────────────────────────

  it('Level counts only APPROVED earlier records of the same violation for the same employee in the window; pending and cancelled ones don’t count', async () => {
    const emp = await employee();
    const v = await violation();
    await approvedOn(emp, v, '2025-09-01');
    await recordOk(emp, v, '2025-09-02'); // pending
    const cancelled = await recordOk(emp, v, '2025-09-03');
    await cancel(cancelled.id, 'entered by mistake').expect(200);

    const res = await preview(emp, v, '2025-09-10').expect(200);
    expect(res.body.data).toEqual({ level: 2, action: ACTION.WARNING, days: null, percent: null, amount: null, priorCount: 1, recount: [], recountElsewhere: 0, startsAs: 'WAITING_HR', reviewSkip: 'RECORDER_IS_HEAD' });
    const rec = await recordOk(emp, v, '2025-09-10');
    expect(rec).toMatchObject({ level: 2, action: ACTION.WARNING, status: 'WAITING_HR' });
  });

  it('Another employee’s or another violation’s approved record doesn’t count', async () => {
    const emp = await employee();
    const other = await employee();
    const v = await violation();
    const otherV = await violation();
    await approvedOn(other, v, '2025-09-01');
    await approvedOn(emp, otherV, '2025-09-01');
    const res = await preview(emp, v, '2025-09-10').expect(200);
    expect(res.body.data).toMatchObject({ level: 1, priorCount: 0 });
  });

  it('Window = contract year: an approved record from 31 May doesn’t count for a violation on 1 June', async () => {
    const emp = await employee();
    // Previews on the date of an approved one: a violation that may repeat in a day (§4).
    const v = await repeatingViolation();
    await approvedOn(emp, v, '2025-05-31');
    expect((await preview(emp, v, '2025-06-01').expect(200)).body.data).toMatchObject({
      level: 1,
      priorCount: 0,
    });
    // Same date: a not-yet-recorded penalty comes after the approved one (§4).
    expect((await preview(emp, v, '2025-05-31').expect(200)).body.data.priorCount).toBe(1);
    // Backdated before the approved 31 May one, same contract year: approving it moves 31 May up
    // a level (§4, owner 2026-11-20), so the approval confirms that.
    const june = await recordOk(emp, v, '2024-06-01');
    const recount = (await getRecord(june.id)).recount;
    expect(recount.map((c) => [c.date, c.before.level, c.after.level])).toEqual([['2025-05-31', 1, 2]]);
    await http(app)
      .post(`/hr/penalties/${june.id}/approve`)
      .send({ acknowledgedRecount: recount.map((c) => ({
        id: c.id,
        level: c.after.level,
        actionId: c.after.action.id,
        days: c.after.days,
        percent: c.after.percent,
        amount: c.after.amount,
      })) })
      .expect(200);
    expect((await preview(emp, v, '2025-05-31').expect(200)).body.data.priorCount).toBe(2);
  });

  it('CALENDAR_YEAR: approved on 31 Dec doesn’t count on 1 Jan; ROLLING_12_MONTHS: approved 2025-11-17 counts on 2026-11-16, not on 2026-11-18', async () => {
    const emp = await employee();
    const v = await repeatingViolation();
    await approvedOn(emp, v, '2024-12-31');
    await setWindow('CALENDAR_YEAR');
    expect((await preview(emp, v, '2025-01-01').expect(200)).body.data.priorCount).toBe(0);
    // Same date: the approved 31 Dec one counts for a new 31 Dec penalty (§4).
    expect((await preview(emp, v, '2024-12-31').expect(200)).body.data.priorCount).toBe(1);

    const emp2 = await employee();
    await approvedOn(emp2, v, '2025-11-17');
    await setWindow('ROLLING_12_MONTHS');
    const dates = ['2026-11-16', '2026-11-18'].filter((d) => d <= todayIsoDate());
    if (dates.includes('2026-11-16')) {
      expect((await preview(emp2, v, '2026-11-16').expect(200)).body.data.priorCount).toBe(1);
    }
    if (dates.includes('2026-11-18')) {
      expect((await preview(emp2, v, '2026-11-18').expect(200)).body.data.priorCount).toBe(0);
    }
    // Same rule one year back, so it never depends on today's date.
    const emp3 = await employee();
    await approvedOn(emp3, v, '2024-11-17');
    expect((await preview(emp3, v, '2025-11-16').expect(200)).body.data.priorCount).toBe(1);
    expect((await preview(emp3, v, '2025-11-18').expect(200)).body.data.priorCount).toBe(0);
  });

  it('PENDING dated 3 Nov and 10 Nov: approve 3 Nov then 10 Nov → levels 1, 2; 10 Nov first is refused (approve in date order)', async () => {
    const v = await violation();
    const a = await employee();
    const a3 = await recordOk(a, v, '2025-11-03');
    const a10 = await recordOk(a, v, '2025-11-10');
    expect((await approveOk(a3.id)).level).toBe(1);
    expect((await approveOk(a10.id)).level).toBe(2);

    const b = await employee();
    const b3 = await recordOk(b, v, '2025-11-03');
    const b10 = await recordOk(b, v, '2025-11-10');
    expect((await getRecord(b10.id)).earlierPending).toEqual({ id: b3.id, date: '2025-11-03' });
    expect((await approve(b10.id).expect(409)).body.error).toBe(ErrorCode.PENALTY_EARLIER_PENDING);
    expect((await approveOk(b3.id)).level).toBe(1);
    expect((await approveOk(b10.id)).level).toBe(2);
  });

  describe('approve in date order (§4, owner 2026-11-20)', () => {
    it("the owner's scenario: 18 approved, 19 + 20 pending → approving 20 is refused naming 19; then 19 → L2, 20 → L3", async () => {
      const emp = await employee();
      const v = await violation();
      const d18 = await approvedOn(emp, v, '2025-11-18');
      const d19 = await recordOk(emp, v, '2025-11-19');
      const d20 = await recordOk(emp, v, '2025-11-20');
      expect(d18.level).toBe(1);

      const before = await historyMark(db);
      const refused = await approve(d20.id).set('Accept-Language', 'en').expect(409);
      expect(refused.body.error).toBe(ErrorCode.PENALTY_EARLIER_PENDING);
      expect(refused.body.params).toEqual({ date: '2025-11-19' });
      expect(refused.body.message).toBe('Approve or cancel the 19 Nov 2025 penalty for this violation first.');
      const ar = await approve(d20.id).set('Accept-Language', 'ar').expect(409);
      expect(ar.body.message).not.toBe(refused.body.message);
      // A refused approval writes nothing: still pending, no audit entry.
      expect((await getRecord(d20.id)).status).toBe('WAITING_HR');
      expect(await db.auditEntry.count({ where: { seq: { gt: before }, entityId: d20.id } })).toBe(0);

      // The list and the record say why before anyone tries.
      expect((await getRecord(d20.id)).earlierPending).toEqual({ id: d19.id, date: '2025-11-19' });
      expect((await getRecord(d19.id)).earlierPending).toBeNull();
      const listed = (await http(app).get('/hr/penalties').query({ employeeId: emp }).expect(200)).body
        .data as PenaltyRecord[];
      expect(listed.find((r) => r.id === d20.id)?.earlierPending?.date).toBe('2025-11-19');

      expect((await approveOk(d19.id)).level).toBe(2);
      expect((await getRecord(d20.id)).earlierPending).toBeNull();
      expect((await approveOk(d20.id)).level).toBe(3);
      expect((await getRecord(d18.id)).level).toBe(1);
    });

    it('cancelling is always allowed — the blocked one and the earlier one — and frees the later one', async () => {
      const emp = await employee();
      const v = await violation();
      const d19 = await recordOk(emp, v, '2025-11-19');
      const d20 = await recordOk(emp, v, '2025-11-20');
      const d21 = await recordOk(emp, v, '2025-11-21');
      await approve(d20.id).expect(409);
      await cancel(d21.id, 'entered by mistake').expect(200);
      await cancel(d19.id, 'entered by mistake').expect(200);
      expect((await approveOk(d20.id)).level).toBe(1);
    });

    it('other violations and other employees do not block; a same-date one recorded later does not block the earlier one', async () => {
      const emp = await employee();
      const other = await employee();
      const v = await repeatingViolation();
      const otherV = await violation();
      await recordOk(emp, otherV, '2025-11-01');
      await recordOk(other, v, '2025-11-01');
      const first = await recordOk(emp, v, '2025-11-05');
      const second = await recordOk(emp, v, '2025-11-05');
      expect((await approve(second.id).expect(409)).body.params).toEqual({ date: '2025-11-05' });
      expect((await approveOk(first.id)).level).toBe(1);
      expect((await approveOk(second.id)).level).toBe(2);
    });

    it('concurrent approvals of 19 and 20 (18 approved): never two equal levels', async () => {
      const emp = await employee();
      const v = await violation();
      await approvedOn(emp, v, '2025-11-18');
      const d19 = await recordOk(emp, v, '2025-11-19');
      const d20 = await recordOk(emp, v, '2025-11-20');
      const [r19, r20] = await Promise.all([approve(d19.id), approve(d20.id)]);
      expect(r19.status).toBe(200);
      expect(r19.body.data.level).toBe(2);
      // 20 either ran after 19 under the pair lock (and counts it) or saw it pending (and was refused).
      if (r20.status === 200) expect(r20.body.data.level).toBe(3);
      else {
        expect(r20.body.error).toBe(ErrorCode.PENALTY_EARLIER_PENDING);
        expect((await approveOk(d20.id)).level).toBe(3);
      }
    });
  });

  it('Same violation date: record and approve three in order → levels 1, 2, 3; the preview counts them all', async () => {
    const emp = await employee();
    const v = await repeatingViolation();
    const first = await recordOk(emp, v, '2025-11-05');
    const second = await recordOk(emp, v, '2025-11-05');
    const third = await recordOk(emp, v, '2025-11-05');
    expect((await approveOk(first.id)).level).toBe(1);
    expect((await approveOk(second.id)).level).toBe(2);
    expect((await approveOk(third.id)).level).toBe(3);
    // Not recorded yet: it would come after all three on that date.
    expect((await preview(emp, v, '2025-11-05').expect(200)).body.data).toMatchObject({
      level: 4,
      priorCount: 3,
    });
  });

  it('Same violation date: a later-recorded one waits for the earlier-recorded ones; a pending one shows the count of the approved ones recorded before it', async () => {
    const emp = await employee();
    const v = await repeatingViolation();
    const first = await recordOk(emp, v, '2025-11-06');
    const second = await recordOk(emp, v, '2025-11-06');
    const third = await recordOk(emp, v, '2025-11-06');
    // `first` (recorded earlier, still pending) goes first.
    expect((await approve(second.id).expect(409)).body.error).toBe(ErrorCode.PENALTY_EARLIER_PENDING);
    expect((await getRecord(second.id)).earlierPending?.id).toBe(first.id);
    // The earliest pending one is named, not the nearest.
    expect((await getRecord(third.id)).earlierPending?.id).toBe(first.id);
    expect((await approveOk(first.id)).level).toBe(1);
    // `third` was recorded after `first`: shown (pending) as level 2.
    expect((await getRecord(third.id)).level).toBe(2);
    expect((await approveOk(second.id)).level).toBe(2);
    expect((await approveOk(third.id)).level).toBe(3);
  });

  it('Same date: a cancelled or another violation’s record recorded earlier doesn’t count', async () => {
    const emp = await employee();
    const v = await violation();
    const otherV = await violation();
    const cancelled = await approvedOn(emp, v, '2025-11-07');
    await cancel(cancelled.id, 'entered by mistake').expect(200);
    await approvedOn(emp, otherV, '2025-11-07');
    const rec = await recordOk(emp, v, '2025-11-07');
    expect((await approveOk(rec.id)).level).toBe(1);
  });

  it('"Doubles on repeat" note: level-5 record with 7 prior → level-5 days, not doubled', async () => {
    const emp = await employee();
    const v = await violation(LEVELS_5, 'doubles on repeat');
    for (let d = 1; d <= 7; d++) await approvedOn(emp, v, `2025-07-0${d}`);
    const res = await preview(emp, v, '2025-07-10').expect(200);
    expect(res.body.data).toEqual({ level: 5, action: ACTION.DEDUCT_DAYS, days: 5, percent: null, amount: null, priorCount: 7, recount: [], recountElsewhere: 0, startsAs: 'WAITING_HR', reviewSkip: 'RECORDER_IS_HEAD' });
    expect(await approvedOn(emp, v, '2025-07-10')).toMatchObject({ level: 5, days: 5 });
  });

  // ── Approve / cancel ──────────────────────────────────────────────────────

  it('Approve fixes level and action; editing the catalogue afterwards doesn’t change it', async () => {
    const emp = await employee();
    const v = await violation(DEDUCT_1);
    const approved = await approvedOn(emp, v, '2025-08-01');
    expect(approved).toMatchObject({
      status: 'APPROVED',
      level: 1,
      action: ACTION.DEDUCT_DAYS,
      days: 1,
      approvedBy: { id: userId },
    });
    await http(app)
      .patch(`/hr/violations/${v}`)
      .send({ levels: [{ level: 1, actionId: ACTION_ID.WARNING }] })
      .expect(200);
    expect(await getRecord(approved.id)).toMatchObject({ level: 1, action: ACTION.DEDUCT_DAYS, days: 1 });
  });

  it('Editing catalogue days changes a PENDING record’s shown days, not an APPROVED one’s', async () => {
    const emp = await employee();
    const v = await violation(DEDUCT_1);
    const approved = await approvedOn(emp, v, '2025-08-01');
    const pending = await recordOk(await employee(), v, '2025-08-02');
    expect(pending.days).toBe(1);

    await http(app)
      .patch(`/hr/violations/${v}`)
      .send({ levels: [{ level: 1, actionId: ACTION_ID.DEDUCT_DAYS, days: 2.5 }] })
      .expect(200);
    expect((await getRecord(pending.id)).days).toBe(2.5);
    expect((await getRecord(approved.id)).days).toBe(1);

    const list = await http(app).get('/hr/penalties').query({ employeeId: emp }).expect(200);
    expect((list.body.data as PenaltyRecord[]).map((r) => r.days)).toEqual([1]);
    // Each row's employee carries the avatar fields (photo, else a gendered silhouette).
    expect((list.body.data as PenaltyRecord[])[0].employee).toMatchObject({ id: emp, photoUrl: null, gender: 'MALE' });
    // Approval fixes the catalogue's current days.
    expect((await approveOk(pending.id)).days).toBe(2.5);
  });

  it('Approve twice → 409; cancel an approved record → allowed with reason; cancel without reason → 400', async () => {
    const emp = await employee();
    const rec = await recordOk(emp, await violation(), '2025-08-01');
    await approveOk(rec.id);
    expect((await approve(rec.id).expect(409)).body.error).toBe(ErrorCode.PENALTY_WRONG_STEP);
    await cancel(rec.id).expect(400);
    await cancel(rec.id, '   ').expect(400);
    const res = await cancel(rec.id, 'Investigation cleared the employee').expect(200);
    expect(res.body.data).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Investigation cleared the employee',
    });
  });

  it('Approve a CANCELLED record → 409; cancel a CANCELLED record → 409', async () => {
    const rec = await recordOk(await employee(), await violation(), '2025-08-01');
    await cancel(rec.id, 'duplicate').expect(200);
    expect((await approve(rec.id).expect(409)).body.error).toBe(ErrorCode.PENALTY_CANCELLED);
    expect((await cancel(rec.id, 'again').expect(409)).body.error).toBe(
      ErrorCode.PENALTY_CANCELLED,
    );
    expect(await getRecord(rec.id)).toMatchObject({ status: 'CANCELLED', cancelReason: 'duplicate' });
  });

  it('Cancel an APPROVED record (month open) with a reason → CANCELLED; other approved levels unchanged', async () => {
    const emp = await employee();
    const v = await violation();
    const first = await approvedOn(emp, v, '2025-09-01');
    const second = await approvedOn(emp, v, '2025-09-05');
    expect(second.level).toBe(2);
    await cancel(first.id, 'wrong employee').expect(200);
    expect(await getRecord(second.id)).toMatchObject({ status: 'APPROVED', level: 2 });
    // New records now count only the remaining approved one.
    expect((await preview(emp, v, '2025-09-10').expect(200)).body.data.priorCount).toBe(1);
  });

  describe('once per day (§4, owner 2026-11-18)', () => {
    const refused = (res: { status: number; body: { error?: string } }) => {
      expect(res.status).toBe(409);
      expect(res.body.error).toBe(ErrorCode.VIOLATION_ONCE_PER_DAY);
    };

    it('on by default: a second same-day penalty is refused while the first is pending or approved; the preview says so', async () => {
      const created = (await newViolation().expect(201)).body.data;
      expect(created.oncePerDay).toBe(true);
      const v = created.id as string;
      const emp = await employee();
      const first = await recordOk(emp, v, '2025-10-06');
      refused(await record(emp, v, '2025-10-06'));
      refused(await preview(emp, v, '2025-10-06'));
      await approveOk(first.id);
      refused(await record(emp, v, '2025-10-06'));
      // Another date, or another employee the same date, is fine.
      expect((await recordOk(emp, v, '2025-10-07')).level).toBe(2);
      await recordOk(await employee(), v, '2025-10-06');
      // Only one record for that day exists.
      expect(await db.penaltyRecord.count({ where: { employeeId: emp, violationId: v, date: new Date('2025-10-06') } })).toBe(1);
    });

    it('a cancelled one doesn’t block the day', async () => {
      const v = await violation();
      const emp = await employee();
      const first = await recordOk(emp, v, '2025-10-08');
      await cancel(first.id, 'recorded by mistake').expect(200);
      expect((await preview(emp, v, '2025-10-08').expect(200)).body.data.level).toBe(1);
      await recordOk(emp, v, '2025-10-08');
    });

    it('flag off: the same violation can be recorded several times a day', async () => {
      const v = await repeatingViolation();
      const emp = await employee();
      await recordOk(emp, v, '2025-10-09');
      await recordOk(emp, v, '2025-10-09');
      await preview(emp, v, '2025-10-09').expect(200);
    });

    it('re-checked at approval: two pending of one day (recorded while off) can’t both be approved once it is on; approved ones never change', async () => {
      const v = await repeatingViolation();
      const emp = await employee();
      const earlier = await approvedOn(emp, v, '2025-10-01');
      const a = await recordOk(emp, v, '2025-10-10');
      const b = await recordOk(emp, v, '2025-10-10');
      const turnedOn = await http(app).patch(`/hr/violations/${v}`).send({ oncePerDay: true }).expect(200);
      expect(turnedOn.body.data.oncePerDay).toBe(true);
      await approveOk(a.id);
      refused(await approve(b.id));
      expect((await getRecord(b.id)).status).toBe('WAITING_HR');
      // b can still be cancelled; an earlier approved penalty is untouched.
      await cancel(b.id, 'duplicate').expect(200);
      expect(await getRecord(earlier.id)).toMatchObject({ status: 'APPROVED', level: earlier.level });
    });

    it('concurrent recordings of the same day: exactly one succeeds', async () => {
      const v = await violation();
      const emp = await employee();
      const results = await Promise.all([record(emp, v, '2025-10-13'), record(emp, v, '2025-10-13')]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('PATCH oncePerDay: null or not a boolean → 400', async () => {
      const v = await violation();
      await http(app).patch(`/hr/violations/${v}`).send({ oncePerDay: null }).expect(400);
      await http(app).patch(`/hr/violations/${v}`).send({ oncePerDay: 'yes' }).expect(400);
    });
  });

  it('Concurrent approvals of the same record: exactly one succeeds', async () => {
    const rec = await recordOk(await employee(), await violation(), '2025-08-01');
    const results = await Promise.all([approve(rec.id), approve(rec.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('Unknown ids: employee or violation → 400; record → 404', async () => {
    const missing = '11111111-1111-4111-8111-111111111111';
    const emp = await employee();
    const v = await violation();
    expect((await record(missing, v, '2025-08-01').expect(400)).body.error).toBe(
      ErrorCode.FOREIGN_KEY_VIOLATION,
    );
    expect((await record(emp, missing, '2025-08-01').expect(400)).body.error).toBe(
      ErrorCode.FOREIGN_KEY_VIOLATION,
    );
    await approve(missing).expect(404);
    await cancel(missing, 'x').expect(404);
    await http(app).get(`/hr/penalties/${missing}`).expect(404);
    await http(app).patch(`/hr/violations/${missing}`).send({ isActive: false }).expect(404);
    await http(app)
      .post(`/hr/penalty-groups/${missing}/violations`)
      .send({ nameEn: 'a', nameAr: 'b', levels: DEDUCT_1 })
      .expect(404);
  });

  // ── Full flow ─────────────────────────────────────────────────────────────

  it('full flow: catalogue → preview → record → approve → repeat level → list → cancel', async () => {
    const group = (
      await http(app)
        .post('/hr/penalty-groups')
        .send({ nameEn: 'Educational violations', nameAr: 'مخالفات تربوية' })
        .expect(201)
    ).body.data.id as string;
    const v = (
      await http(app)
        .post(`/hr/penalty-groups/${group}/violations`)
        .send({ nameEn: 'Late to class', nameAr: 'التأخر عن الحصة', levels: LEVELS_5 })
        .expect(201)
    ).body.data.id as string;
    const emp = await employee();

    expect((await preview(emp, v, '2025-10-05').expect(200)).body.data.level).toBe(1);
    const first = await recordOk(emp, v, '2025-10-05');
    expect(first).toMatchObject({
      status: 'WAITING_HR',
      level: 1,
      action: ACTION.NOTICE,
      createdBy: { id: userId },
      approvedBy: null,
      violation: { id: v, nameEn: 'Late to class' },
      date: '2025-10-05',
    });
    await approveOk(first.id);

    for (const [date, level, action, days] of [
      ['2025-10-12', 2, 'WARNING', null],
      ['2025-10-19', 3, 'DEDUCT_DAYS', 1],
    ] as const) {
      expect((await preview(emp, v, date).expect(200)).body.data).toMatchObject({ level });
      const rec = await recordOk(emp, v, date);
      expect(await approveOk(rec.id)).toMatchObject({ level, action: ACTION[action], days });
    }

    const pendingRec = await recordOk(emp, v, '2025-10-26');
    expect(pendingRec.level).toBe(4);

    const all = await http(app)
      .get('/hr/penalties')
      .query({ employeeId: emp, month: '2025-10', limit: 2 })
      .expect(200);
    expect(all.body.meta).toMatchObject({ total: 4, page: 1, limit: 2, hasNextPage: true });
    expect((all.body.data as PenaltyRecord[]).map((r) => r.date)).toEqual([
      '2025-10-26',
      '2025-10-19',
    ]);
    const pendingOnly = await http(app)
      .get('/hr/penalties')
      .query({ employeeId: emp, status: 'WAITING_HR' })
      .expect(200);
    expect((pendingOnly.body.data as PenaltyRecord[]).map((r) => r.id)).toEqual([pendingRec.id]);
    await http(app).get('/hr/penalties').query({ month: '2025-13' }).expect(400);
    await http(app).get('/hr/penalties').query({ status: 'DONE' }).expect(400);

    const searched = await http(app).get('/hr/penalties').query({ search: 'late to CLASS' });
    expect((searched.body.data as PenaltyRecord[]).length).toBe(4);

    const cancelled = await cancel(pendingRec.id, 'Recorded twice').expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    const catalogue = (await http(app).get('/hr/penalty-groups').expect(200)).body.data as {
      id: string;
      violations: { id: string; levels: unknown[] }[];
    }[];
    const g = catalogue.find((x) => x.id === group);
    expect(g?.violations[0]).toMatchObject({ id: v, isActive: true, note: null });
    expect(g?.violations[0]?.levels).toHaveLength(5);
  });
});
