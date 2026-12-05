import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ErrorCode, JobQuestionType, type Application, type AuthUser, type EmployeeDraft, type Job } from '@school-erp/shared';
import { FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeService } from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Hired → employee (plan T6; spec → Hired → employee, F4; G-1, G-2, G-3) through the real endpoints,
 * HR's real `EmployeesService`, the database and the audit log. Named after the plan's edge cases
 * (E33–E36), the gaps (G-…) and the blind scenarios 26 and 27; the last block walks the plan's
 * time walk from Mon 15 Feb (hired) to Mon 1 Mar (employee created, job archived).
 *
 * Two clocks: recruitment's (`JobsService.now`, spied) and HR's hire-date rule (the DTO's
 * `IsNotFutureDate`, on the real `Date`). Most tests use a past hire date (2020) and one far in the
 * future (2099); the time walk fakes `Date` itself (only `Date`, so timers and I/O run as usual).
 */

const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
const cairo = (iso: string) => new Date(`${iso}+02:00`);

let phoneSeq = 0;
const nextPhone = () => `0103${String(Date.now() % 10_000).padStart(4, '0')}${String(phoneSeq++ % 1000).padStart(3, '0')}`;
let nidSeq = 0;
const nextNationalId = () => `2${String(Date.now()).slice(-9)}${String(nidSeq++ % 10_000).padStart(4, '0')}`;

/** Fakes only `Date` (the hire-date rule's clock); timers, I/O and the database run as usual. */
const fakeDate = (now: Date) =>
  jest.useFakeTimers({
    now,
    advanceTimers: true,
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment — hired → employee (e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let intake: ApplicationIntakeService;
  let files: FileStorageService;
  let notice: number;
  let clock = cairo('2027-02-10T09:00:00');
  let primary: string;
  let departmentId: string;
  let jobTitleId: string;
  const users: string[] = [];
  const roles: string[] = [];
  /** Every stage and department this file makes, deleted in afterAll. */
  const stageIds: string[] = [];
  const departmentIds: string[] = [];
  const jobIds: string[] = [];
  const who = { mona: '', recruiter: '', karim: '' };
  const KARIM_PHONE = `0112${String(Date.now() % 10_000_000).padStart(7, '0')}`;

  async function as<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const me = user.id;
    user.id = id;
    try {
      return await fn();
    } finally {
      user.id = me;
    }
  }

  const newUser = async (name: string, roleKeys: string[], employeeId: string | null = null) => {
    const id = (
      await db.user.create({
        data: { email: `${unique(name)}@example.test`, name, passwordHash: 'x', employeeId },
        select: { id: true },
      })
    ).id;
    users.push(id);
    await giveRoles(db, id, roleKeys);
    return id;
  };

  /** An Open job (create + publish): Primary, the department, the job title (unless null), part-time 4. */
  const openJob = async (over: { jobTitleId?: string | null; departmentId?: string } = {}): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('معلم رياضيات'),
          departmentId: over.departmentId ?? departmentId,
          stageId: primary,
          ...(over.jobTitleId === null ? {} : { jobTitleId: over.jobTitleId ?? jobTitleId }),
          employmentType: 'PART_TIME_4',
          openings: 1,
          deadline: '2027-12-31',
          descriptionEn: 'Teach maths.',
          questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  const apply = async (
    job: Job,
    over: { fullName?: string; phone?: string; email?: string; nationalId?: string } = {},
  ): Promise<string> => {
    const email = over.email ?? `${unique('applicant')}@mail.test`;
    await intake.submit({
      publicId: job.publicId,
      application: {
        fullName: over.fullName ?? 'Nour Hassan',
        phone: over.phone ?? nextPhone(),
        email,
        ...(over.nationalId ? { nationalId: over.nationalId } : {}),
        answers: [{ questionId: job.questions[0].id, value: true }],
        consent: true,
        privacyNoticeVersion: notice,
        language: 'en',
      },
      cv: PDF,
      actor: null,
    });
    const row = await db.recruitmentApplication.findFirst({
      where: { jobId: job.id, emailNorm: email.toLowerCase() },
      select: { id: true },
    });
    return row!.id;
  };

  const move = (id: string, fromStage: string, toStage: string) =>
    http(app).post(`/recruitment/applications/${id}/move`).send({ fromStage, toStage });

  /** New → Shortlisted → Interview → Offer → Hired. */
  const hire = async (id: string) => {
    for (const [from, to] of [
      ['NEW', 'SHORTLISTED'],
      ['SHORTLISTED', 'INTERVIEW'],
      ['INTERVIEW', 'OFFER'],
      ['OFFER', 'HIRED'],
    ]) {
      await move(id, from, to).expect(200);
    }
  };

  const hiredApplication = async (job?: Job, over: Parameters<typeof apply>[1] = {}) => {
    const id = await apply(job ?? (await openJob()), over);
    await hire(id);
    return id;
  };

  const draft = (id: string) => http(app).get(`/recruitment/applications/${id}/employee-draft`);
  const create = (id: string, body: Record<string, unknown>) => http(app).post(`/recruitment/applications/${id}/employee`).send(body);
  const link = (id: string, employeeId: string) =>
    http(app).post(`/recruitment/applications/${id}/employee-link`).send({ employeeId });
  const detail = async (id: string) => (await http(app).get(`/recruitment/applications/${id}`).expect(200)).body.data as Application;

  /** The Add employee body HR fills on top of the pre-fill. */
  const employeeBody = (d: EmployeeDraft, over: Record<string, unknown> = {}) => ({
    nameEn: d.nameEn || unique('Mona Ahmed'),
    nameAr: d.nameAr || unique('منى أحمد'),
    phone: d.phone,
    ...(d.email ? { email: d.email } : {}),
    ...(d.nationalId ? { nationalId: d.nationalId } : {}),
    stageId: d.stageId ?? primary,
    departmentId: d.departmentId ?? departmentId,
    jobTitleId: d.jobTitleId ?? jobTitleId,
    workSystem: d.workSystem ?? 'FULL_TIME',
    gender: 'FEMALE',
    dateOfBirth: '1995-05-05',
    hireDate: '2020-09-01',
    basicSalary: 800_000,
    ...over,
  });

  const entries = (entityId: string) => db.auditEntry.findMany({ where: { entityId }, orderBy: { seq: 'asc' } });
  const actionsOf = async (entityId: string) => (await entries(entityId)).map((e) => e.action);
  const linkOf = async (id: string) =>
    (await db.recruitmentApplication.findUniqueOrThrow({ where: { id }, select: { employeeId: true } })).employeeId;
  const employeesNamed = (nameEn: string) => db.employee.count({ where: { nameEn } });

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    intake = app.get(ApplicationIntakeService);
    files = app.get(FileStorageService);
    jest.spyOn(app.get(JobsService), 'now').mockImplementation(() => clock);
    notice = (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];

    primary = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('Maths'), nameAr: unique('رياضيات') }).expect(201)).body.data.id;
    stageIds.push(primary);
    departmentIds.push(departmentId);
    jobTitleId = (
      await http(app).post('/hr/job-titles').send({ nameEn: unique('Teacher'), nameAr: unique('معلم'), managesPeople: false }).expect(201)
    ).body.data.id;

    who.mona = await newUser('Mona', ['hr_officer']);
    // Scenario 27's "Recruiter": the recruitment keys, not hr.employees.create.
    const recruiter = await db.role.create({
      data: {
        key: unique('custom_e2e_t6_recruiter'),
        nameEn: unique('Recruiter'),
        nameAr: unique('مسؤول توظيف'),
        permissions: {
          create: [
            { permissionKey: 'recruitment.applications.view', scope: 'all' },
            { permissionKey: 'recruitment.applications.manage', scope: 'all' },
          ],
        },
      },
      select: { id: true, key: true },
    });
    roles.push(recruiter.id);
    who.recruiter = await newUser('Recruiter', [recruiter.key]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const apps = await db.recruitmentApplication.findMany({
      where: { jobId: { in: jobIds } },
      select: { id: true, cvUrl: true, employeeId: true },
    });
    for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
    const ids = apps.map((a) => a.id);
    const employeeIds = apps.map((a) => a.employeeId).filter((e): e is string => e !== null);
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationNote.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationRating.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: { startsWith: 'recruitment.' } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: { in: roles } } });
    // Every employee this suite made is in its own department (the job's, or the pre-fill's fallback).
    await deleteEmployees(db, {
      where: { OR: [{ id: { in: employeeIds } }, { departmentId: { in: departmentIds } }] },
    });
    // The structure this file made, once nothing points at it.
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.department.deleteMany({ where: { id: { in: departmentIds } } });
    await db.stage.deleteMany({ where: { id: { in: stageIds } } });
    await app.close();
  });

  describe('scenario 26 (G-2, G-3, E33, E34, E35)', () => {
    it('26 — create_employee_prefilled_linked_and_future_start_refused', async () => {
      const job = await openJob();
      const phone = nextPhone();
      const email = `${unique('mona.a')}@mail.com`;
      const nationalId = nextNationalId();
      const id = await apply(job, { fullName: 'منى أحمد', phone, email, nationalId });
      await as(who.mona, () => hire(id));

      // The pre-fill: the Arabic name in the Arabic field, contact, national ID, Primary, Maths, Teacher, part-time 4.
      const pre = (await as(who.mona, () => draft(id).expect(200))).body.data as EmployeeDraft;
      expect(pre).toEqual({
        applicationId: id,
        reference: expect.stringMatching(/^APP-\d{4,}$/),
        nameEn: '',
        nameAr: 'منى أحمد',
        phone,
        email,
        nationalId,
        stageId: primary,
        departmentId,
        jobTitleId,
        workSystem: 'PART_TIME_4',
        otherStages: [],
      });
      // Always shown for a hired application (G-2).
      expect((await detail(id)).actions.createEmployee).toBe(true);

      // The 10 Feb save with a hire date in the future → HR's own refusal; nothing linked, no entries.
      const englishName = unique('Mona Ahmed');
      const before = await actionsOf(id);
      const future = await as(who.mona, () => create(id, employeeBody(pre, { nameEn: englishName, hireDate: '2099-03-01' })).expect(400));
      expect(future.body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect(await linkOf(id)).toBeNull();
      expect(await employeesNamed(englishName)).toBe(0);
      expect(await actionsOf(id)).toEqual(before);
      expect((await detail(id)).employee).toBeNull();

      // The save with a hire date today or earlier: the employee and the link in one transaction.
      const saved = (await as(who.mona, () => create(id, employeeBody(pre, { nameEn: englishName })).expect(201))).body.data as Application;
      expect(saved.employee).toEqual({ id: expect.any(String), code: expect.stringMatching(/^EMP-/), nameEn: englishName, nameAr: 'منى أحمد', status: 'ACTIVE' });
      expect(saved.employeeId).toBe(saved.employee!.id);
      expect(saved.actions.createEmployee).toBe(false);
      expect(saved.actions.moves).toEqual([]);
      const employee = await db.employee.findUniqueOrThrow({
        where: { id: saved.employee!.id },
        select: { phone: true, email: true, nationalId: true, stageId: true, departmentId: true, jobTitleId: true, workSystem: true },
      });
      expect(employee).toEqual({ phone, email, nationalId, stageId: primary, departmentId, jobTitleId, workSystem: 'PART_TIME_4' });
      expect(await db.auditEntry.count({ where: { action: 'hr.employee.create', entityId: saved.employee!.id } })).toBe(1);
      const link = (await entries(id)).filter((e) => e.action === 'recruitment.application.employee_link');
      expect(link).toHaveLength(1);
      expect(link[0].entityLabel).toBe(saved.reference);
      expect(link[0].actorId).toBe(who.mona);
      expect(JSON.stringify(link[0].changes)).toContain(saved.employee!.code);

      // E33 — the second save → 409 with the link; still one employee.
      const again = await as(who.mona, () => create(id, employeeBody(pre, { nameEn: englishName })).expect(409));
      expect(again.body.error).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);
      expect(again.body.data).toEqual({ employee: saved.employee });
      expect(await employeesNamed(englishName)).toBe(1);
      // … and the pre-fill is gone too.
      expect((await draft(id).expect(409)).body.error).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);

      // E35 — Back to offer → 409 APPLICATION_HAS_EMPLOYEE.
      const back = await as(who.mona, () => move(id, 'HIRED', 'OFFER').expect(409));
      expect(back.body.error).toBe(ErrorCode.APPLICATION_HAS_EMPLOYEE);
      expect((await db.recruitmentApplication.findUniqueOrThrow({ where: { id }, select: { stage: true } })).stage).toBe('HIRED');
    });

    it('G-3 — a job with no job title: the pre-fill leaves it for HR, and the form still needs it (400 without)', async () => {
      const job = await openJob({ jobTitleId: null });
      const id = await hiredApplication(job, { fullName: 'Nour Hassan' });
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      expect([pre.nameEn, pre.nameAr, pre.jobTitleId]).toEqual(['Nour Hassan', '', null]);
      const body = employeeBody(pre) as Record<string, unknown>;
      delete body.jobTitleId;
      expect((await create(id, body).expect(400)).body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect(await linkOf(id)).toBeNull();
      await create(id, employeeBody(pre, { jobTitleId })).expect(201);
    });

    it('G-20 — a department hidden since the job was posted is left empty in the pre-fill; saving with it is HR’s refusal', async () => {
      const hiddenDept = (await http(app).post('/hr/departments').send({ nameEn: unique('Old'), nameAr: unique('قديم') }).expect(201)).body.data.id as string;
      departmentIds.push(hiddenDept);
      const job = await openJob({ departmentId: hiddenDept });
      const id = await hiredApplication(job);
      await db.department.update({ where: { id: hiddenDept }, data: { isActive: false } });
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      expect([pre.departmentId, pre.stageId, pre.jobTitleId]).toEqual([null, primary, jobTitleId]);
      const res = await create(id, employeeBody(pre, { departmentId: hiddenDept })).expect(400);
      expect(res.body.error).toBe(ErrorCode.LIST_ITEM_HIDDEN);
      expect(await linkOf(id)).toBeNull();
    });

    it('not hired yet: no pre-fill and no save (409 APPLICATION_NOT_HIRED), the action not offered', async () => {
      const job = await openJob();
      const id = await apply(job);
      await move(id, 'NEW', 'SHORTLISTED').expect(200);
      expect((await draft(id).expect(409)).body.error).toBe(ErrorCode.APPLICATION_NOT_HIRED);
      const name = unique('Early');
      const res = await create(id, employeeBody(fallbackDraft(id), { nameEn: name })).expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATION_NOT_HIRED);
      expect(await employeesNamed(name)).toBe(0);
      expect((await detail(id)).actions.createEmployee).toBe(false);
    });

    it('an unknown application → 404 for both', async () => {
      const ghost = '00000000-0000-4000-8000-000000000000';
      await draft(ghost).expect(404);
      await create(ghost, employeeBody(fallbackDraft(ghost))).expect(404);
    });
  });

  describe('scenario 27 (E34, E36)', () => {
    it('27 — create_employee_needs_both_permissions', async () => {
      const job = await openJob();
      const nationalId = nextNationalId();
      const id = await hiredApplication(job, { nationalId });
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;

      // The Recruiter (recruitment keys, no hr.employees.create): 403 on both; nothing written.
      await as(who.recruiter, async () => {
        await draft(id).expect(403);
        await create(id, employeeBody(pre)).expect(403);
        // … and linking needs hr.employees.view, which the Recruiter doesn't hold either (G-24).
        await link(id, '00000000-0000-4000-8000-000000000000').expect(403);
      });
      expect(await linkOf(id)).toBeNull();

      // Another employee already holds that national ID → HR's usual 409; no employee, unlinked, no entry.
      const otherName = unique('Holder');
      const holder = (await http(app).post('/hr/employees').send(employeeBody(pre, { nameEn: otherName, phone: nextPhone() })).expect(201)).body
        .data as { id: string; code: string; nameAr: string };
      const name = unique('Duplicate');
      const dup = await create(id, employeeBody(pre, { nameEn: name })).expect(409);
      expect(dup.body.error).toBe(ErrorCode.DUPLICATE_NATIONAL_ID);
      // G-24 — the refusal names the holder (the caller may view them), for "Link this employee instead".
      expect(dup.body.data).toEqual({
        employee: { id: holder.id, code: holder.code, nameEn: otherName, nameAr: holder.nameAr, status: 'ACTIVE' },
      });
      expect(await employeesNamed(name)).toBe(0);
      expect(await linkOf(id)).toBeNull();
      expect(await actionsOf(id)).not.toContain('recruitment.application.employee_link');

      // … and linking that employee instead works.
      const linked = (await link(id, holder.id).expect(200)).body.data as Application;
      expect(linked.employee?.id).toBe(holder.id);
    });

    it('a principal (no recruitment manage, no hr.employees.create) → 403', async () => {
      const principal = await newUser('Dr Adel', ['principal']);
      const id = await hiredApplication();
      await as(principal, async () => {
        await draft(id).expect(403);
        await create(id, employeeBody(fallbackDraft(id))).expect(403);
      });
    });
  });

  describe('G-6 and G-1', () => {
    it('G-6 — one’s own application: the pre-fill 404, the save 409 OWN_APPLICATION; nothing created', async () => {
      const job = await openJob();
      const id = await hiredApplication(job, { phone: KARIM_PHONE });
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      // Karim: HR officer linked to an employee with the application's phone — his own application.
      const karimEmployee = (await http(app).post('/hr/employees').send(employeeBody(pre, { nameEn: unique('Karim'), nationalId: undefined })).expect(201)).body
        .data.id as string;
      who.karim = await newUser('Karim', ['hr_officer'], karimEmployee);
      const name = unique('Own');
      await as(who.karim, async () => {
        await draft(id).expect(404);
        const res = await create(id, employeeBody(pre, { nameEn: name })).expect(409);
        expect(res.body.error).toBe(ErrorCode.OWN_APPLICATION);
      });
      expect(await employeesNamed(name)).toBe(0);
      expect(await linkOf(id)).toBeNull();
    });

    it('G-1 — Archive refused while the hire has no employee record; allowed once linked; then the job is read-only (409 JOB_ARCHIVED)', async () => {
      const job = await openJob();
      const id = await hiredApplication(job);
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      const refused = await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(409);
      expect([refused.body.error, refused.body.params]).toEqual([ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE, { count: 1 }]);
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      await create(id, employeeBody(pre)).expect(201);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
      expect((await draft(id).expect(409)).body.error).toBe(ErrorCode.JOB_ARCHIVED);
      expect((await create(id, employeeBody(pre)).expect(409)).body.error).toBe(ErrorCode.JOB_ARCHIVED);
      expect((await detail(id)).employee).not.toBeNull();
    });
  });

  describe('concurrency (E33)', () => {
    it('two saves at once: the row lock serialises them — one 201, one 409 APPLICATION_ALREADY_LINKED, one employee', async () => {
      const id = await hiredApplication();
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      const name = unique('Twice');
      const body = employeeBody(pre, { nameEn: name });
      const results = await Promise.all([create(id, body), create(id, body)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);
      expect(await employeesNamed(name)).toBe(1);
      expect((await actionsOf(id)).filter((a) => a === 'recruitment.application.employee_link')).toHaveLength(1);
    });
  });

  describe('scope (§2, G-21)', () => {
    // isolation: GET /recruitment/applications/:id/employee-draft, POST /recruitment/applications/:id/employee, POST /recruitment/applications/:id/employee-link
    it('a role scoped to another stage (view + manage own_stage, with hr.employees.create and …view): 404 on the pre-fill, the save and the link; nothing created', async () => {
      const kg = (await db.stage.create({ data: { nameEn: unique('KG'), nameAr: unique('رياض') } })).id;
      stageIds.push(kg);
      const scoped = await db.role.create({
        data: {
          key: unique('custom_e2e_t6_kg_recruiter'),
          nameEn: unique('KG recruiter'),
          nameAr: unique('مسؤول توظيف رياض'),
          permissions: {
            create: [
              { permissionKey: 'recruitment.applications.view', scope: 'own_stage' },
              { permissionKey: 'recruitment.applications.manage', scope: 'own_stage' },
              { permissionKey: 'hr.employees.create', scope: 'all' },
              { permissionKey: 'hr.employees.view', scope: 'all' },
              { permissionKey: 'hr.employees.view_salary', scope: 'all' },
            ],
          },
        },
        select: { id: true, key: true },
      });
      roles.push(scoped.id);
      const kgEmployee = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''), { stageId: kg })).expect(201)).body.data
        .id as string;
      const kgRecruiter = await newUser('KG recruiter', [scoped.key], kgEmployee);

      const id = await hiredApplication(); // a Primary job
      const holder = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''))).expect(201)).body.data.id as string;
      const name = unique('Out of stage');
      await as(kgRecruiter, async () => {
        // The requests spelled out (not the suite's helpers) so the S17 scan sees each route asserted.
        await http(app).get(`/recruitment/applications/${id}/employee-draft`).expect(404);
        await http(app).post(`/recruitment/applications/${id}/employee`).send(employeeBody(fallbackDraft(id), { nameEn: name })).expect(404);
        await http(app).post(`/recruitment/applications/${id}/employee-link`).send({ employeeId: holder }).expect(404);
      });
      expect(await employeesNamed(name)).toBe(0);
      expect(await linkOf(id)).toBeNull();
      expect(await actionsOf(id)).not.toContain('recruitment.application.employee_link');
    });
  });

  describe('link an existing employee (G-24)', () => {
    it('links a former employee already in HR; the application shows them as inactive; archive then allowed', async () => {
      const job = await openJob();
      const id = await hiredApplication(job);
      const former = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''))).expect(201)).body.data as {
        id: string;
        code: string;
      };
      await http(app).post(`/hr/employees/${former.id}/deactivate`).send({}).expect(200);
      const before = await db.employee.count({ where: { departmentId } });
      const linked = (await link(id, former.id).expect(200)).body.data as Application;
      expect(linked.employee).toMatchObject({ id: former.id, code: former.code, status: 'INACTIVE' });
      expect([linked.actions.createEmployee, linked.actions.moves]).toEqual([false, []]);
      expect(await db.employee.count({ where: { departmentId } })).toBe(before);
      const entries1 = (await entries(id)).filter((e) => e.action === 'recruitment.application.employee_link');
      expect(entries1).toHaveLength(1);
      expect(JSON.stringify(entries1[0].changes)).toContain('"employeeId"');
      expect(JSON.stringify(entries1[0].changes)).toContain(former.code);
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
    });

    it('double link → 409 APPLICATION_ALREADY_LINKED; another application’s employee → 409 EMPLOYEE_LINKED_TO_APPLICATION; unknown employee → 404; not hired → 409', async () => {
      const first = await hiredApplication();
      const second = await hiredApplication();
      const employee = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''))).expect(201)).body.data.id as string;
      const other = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''))).expect(201)).body.data.id as string;
      await link(first, employee).expect(200);
      const again = await link(first, other).expect(409);
      expect([again.body.error, again.body.data.employee.id]).toEqual([ErrorCode.APPLICATION_ALREADY_LINKED, employee]);
      expect((await link(second, employee).expect(409)).body.error).toBe(ErrorCode.EMPLOYEE_LINKED_TO_APPLICATION);
      expect(await linkOf(second)).toBeNull();
      await link(second, '00000000-0000-4000-8000-000000000000').expect(404);
      await link(second, 'not-a-uuid').expect(400);
      const shortlisted = await apply(await openJob());
      await move(shortlisted, 'NEW', 'SHORTLISTED').expect(200);
      expect((await link(shortlisted, other).expect(409)).body.error).toBe(ErrorCode.APPLICATION_NOT_HIRED);
      expect((await actionsOf(second)).filter((a) => a === 'recruitment.application.employee_link')).toHaveLength(0);
    });

    it('two applications linking one employee at once: one 200, one 409 EMPLOYEE_LINKED_TO_APPLICATION', async () => {
      const a = await hiredApplication();
      const b = await hiredApplication();
      const employee = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''))).expect(201)).body.data.id as string;
      const results = await Promise.all([link(a, employee), link(b, employee)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toBe(ErrorCode.EMPLOYEE_LINKED_TO_APPLICATION);
      expect(await db.recruitmentApplication.count({ where: { employeeId: employee } })).toBe(1);
    });

    it('G-6 — one’s own application: 409 OWN_APPLICATION, nothing linked', async () => {
      const phone = nextPhone();
      const id = await hiredApplication(undefined, { phone });
      const own = (await http(app).post('/hr/employees').send(employeeBody(fallbackDraft(''), { phone })).expect(201)).body.data.id as string;
      const omar = await newUser('Omar', ['hr_officer'], own);
      await as(omar, async () => {
        expect((await link(id, own).expect(409)).body.error).toBe(ErrorCode.OWN_APPLICATION);
      });
      expect(await linkOf(id)).toBeNull();
    });
  });

  describe('time walk (the plan’s hire rows)', () => {
    it('15 Feb hired → 28 Feb hire date 1 Mar refused (future) → 1 Mar created and linked, Back to offer gone, archive allowed → save again 409', async () => {
      clock = cairo('2027-02-10T10:00:00');
      const job = await openJob();
      const id = await apply(job, { fullName: 'Sara Ali' });
      for (const [from, to] of [
        ['NEW', 'SHORTLISTED'],
        ['SHORTLISTED', 'INTERVIEW'],
        ['INTERVIEW', 'OFFER'],
      ]) {
        await move(id, from, to).expect(200);
      }
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);

      // Mon 15 Feb — A → Hired: "Hired — employee record not created yet"; Create employee record and Back to offer shown.
      clock = cairo('2027-02-15T10:00:00');
      await move(id, 'OFFER', 'HIRED').expect(200);
      let a = await detail(id);
      expect([a.stage, a.employee, a.actions.createEmployee, a.actions.moves]).toEqual(['HIRED', null, true, ['OFFER']]);
      expect((await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(409)).body.error).toBe(
        ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE,
      );

      // Sun 28 Feb — hire date 1 Mar → refused (future, on the school's clock).
      clock = cairo('2027-02-28T12:00:00');
      fakeDate(clock);
      const pre = (await draft(id).expect(200)).body.data as EmployeeDraft;
      const name = unique('Sara Ali');
      const body = employeeBody(pre, { nameEn: name, nameAr: unique('سارة علي'), hireDate: '2027-03-01' });
      expect((await create(id, body).expect(400)).body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect(await linkOf(id)).toBeNull();
      jest.useRealTimers();

      // Mon 1 Mar — HR creates the employee (hire 1 Mar): linked; Back to offer gone; archive allowed.
      clock = cairo('2027-03-01T09:00:00');
      fakeDate(clock);
      a = (await create(id, body).expect(201)).body.data as Application;
      expect(a.employee?.nameEn).toBe(name);
      expect([a.actions.createEmployee, a.actions.moves]).toEqual([false, []]);
      const hired = await db.employee.findUniqueOrThrow({ where: { id: a.employee!.id }, select: { hireDate: true } });
      expect(hired.hireDate.toISOString().slice(0, 10)).toBe('2027-03-01');
      // Second click — save again → 409 already linked.
      expect((await create(id, body).expect(409)).body.error).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);
      jest.useRealTimers();
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
      expect(await employeesNamed(name)).toBe(1);
    });
  });

  /** A pre-fill-shaped body for calls that are refused before the form matters. */
  function fallbackDraft(id: string): EmployeeDraft {
    return {
      applicationId: id,
      reference: 'APP-0000',
      nameEn: unique('Someone'),
      nameAr: unique('شخص'),
      phone: nextPhone(),
      email: null,
      nationalId: null,
      stageId: primary,
      otherStages: [],
      departmentId,
      jobTitleId,
      workSystem: 'FULL_TIME',
    };
  }
});
