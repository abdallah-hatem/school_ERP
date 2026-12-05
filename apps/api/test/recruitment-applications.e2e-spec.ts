import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  JobQuestionType,
  type Application,
  type ApplicationsPage,
  type AuthUser,
  type Job,
  type SelectableApplications,
} from '@school-erp/shared';
import { FileFolders, FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeService } from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * The application pipeline (plan T5) through the real endpoints, the database, the audit log and the
 * notifications. Applications come in through the real intake service (the website's internal API,
 * T9, calls the same). "Now" is fixed per step (`JobsService.now`, the module's one clock) on Cairo
 * dates in 2027 (winter, UTC+2). Named after the plan's edge cases (E…), the gaps (G-…) and the
 * blind scenarios (S…, docs/specs/2026-12-03-recruitment-scenarios.md).
 *
 * Cast: Hana (HR manager), Mona and Karim (HR officers; Karim is linked to an employee whose phone
 * an application uses — his own), Dr. Adel (principal), Laila (stage head of Primary), Laila2 (stage
 * head of KG who also teaches in Primary), Sami (stage head of KG).
 */

const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
const cairo = (iso: string) => new Date(`${iso}+02:00`);

let phoneSeq = 0;
/** A distinct Egyptian mobile number per applicant (11 digits). */
const nextPhone = () => `0102${String(Date.now() % 10_000).padStart(4, '0')}${String(phoneSeq++ % 1000).padStart(3, '0')}`;

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment applications — the pipeline (e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let intake: ApplicationIntakeService;
  let files: FileStorageService;
  let notice: number;
  let clock = cairo('2027-03-01T09:00:00');
  let primary: string;
  let kg: string;
  let departmentId: string;
  let jobTitleId: string;
  const users: string[] = [];
  const roles: string[] = [];
  const employees: string[] = [];
  const jobIds: string[] = [];
  const who = { hana: '', mona: '', karim: '', adel: '', laila: '', laila2: '', sami: '', noLink: '' };
  const KARIM_PHONE = `0111${String(Date.now() % 10_000_000).padStart(7, '0')}`;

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

  const employee = async (stageId: string, phone: string, otherStageIds: string[] = []) => {
    const id = (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn: unique('Staff'),
          nameAr: unique('موظف'),
          gender: 'MALE',
          dateOfBirth: '1990-01-01',
          phone,
          hireDate: '2015-09-01',
          stageId,
          ...(otherStageIds.length ? { otherStageIds } : {}),
          departmentId,
          jobTitleId,
          workSystem: 'FULL_TIME',
          basicSalary: 1_000_000,
        })
        .expect(201)
    ).body.data.id as string;
    employees.push(id);
    return id;
  };

  /** An Open job (create + publish) on `stageId` (null: no stage), with one required yes/no question. */
  const openJob = async (stageId: string | null = primary, deadline = '2027-12-31'): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('معلم رياضيات'),
          departmentId,
          stageId,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline,
          descriptionEn: 'Teach maths.',
          questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  /** One application through the real intake; returns its id. */
  const apply = async (job: Job, over: { fullName?: string; phone?: string; email?: string } = {}): Promise<string> => {
    const phone = over.phone ?? nextPhone();
    const email = over.email ?? `${unique('applicant')}@mail.test`;
    await intake.submit({
      publicId: job.publicId,
      application: {
        fullName: over.fullName ?? 'Nour Hassan',
        phone,
        email,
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

  const get = (id: string) => http(app).get(`/recruitment/applications/${id}`);
  const detail = async (id: string) => (await get(id).expect(200)).body.data as Application;
  const listOf = async (jobId: string, query: Record<string, string | number> = {}) =>
    (await http(app).get(`/recruitment/jobs/${jobId}/applications`).query({ limit: 100, ...query }).expect(200)).body
      .data as ApplicationsPage;
  const move = (id: string, fromStage: string, toStage: string, extra: Record<string, unknown> = {}) =>
    http(app).post(`/recruitment/applications/${id}/move`).send({ fromStage, toStage, ...extra });
  const reject = (id: string, fromStage: string, reason = 'NOT_A_FIT', note?: string) =>
    http(app).post(`/recruitment/applications/${id}/reject`).send({ fromStage, reason, ...(note !== undefined ? { note } : {}) });
  const withdraw = (id: string, fromStage: string) => http(app).post(`/recruitment/applications/${id}/withdraw`).send({ fromStage });
  const reopen = (id: string, fromStage: string) => http(app).post(`/recruitment/applications/${id}/reopen`).send({ fromStage });
  const bulk = (jobId: string, items: { id: string; fromStage: string }[], reason = 'POSITION_FILLED', note?: string) =>
    http(app)
      .post(`/recruitment/jobs/${jobId}/applications/reject`)
      .send({ items, reason, ...(note !== undefined ? { note } : {}) });
  const selectable = (jobId: string, query: Record<string, string> = {}) =>
    http(app).get(`/recruitment/jobs/${jobId}/applications/selectable`).query(query);
  const remaining = (jobId: string, expectedCount: number, reason = 'POSITION_FILLED', note?: string) =>
    http(app)
      .post(`/recruitment/jobs/${jobId}/applications/reject-remaining`)
      .send({ expectedCount, reason, ...(note !== undefined ? { note } : {}) });
  const entries = (entityId: string) => db.auditEntry.findMany({ where: { entityId }, orderBy: { seq: 'asc' } });
  const actions = async (entityId: string) => (await entries(entityId)).map((e) => e.action);
  const stageOf = async (id: string) =>
    db.recruitmentApplication.findUniqueOrThrow({ where: { id }, select: { stage: true, decidedAt: true, decidedFromStage: true } });

  /** An audit entry's stored text (its changes, meta and label) — `seq` is a BigInt JSON can't print. */
  const entryText = (e: { changes: unknown; meta: unknown; entityLabel: string; actorName: string | null }) =>
    JSON.stringify([e.changes, e.meta, e.entityLabel, e.actorName]);
  /**
   * Opens a CV the way `GET /files/recruitment-cvs/:name` does after the session check (the folder's
   * permission, `canOpen` and the recorded opening) — as `userId`. True when it opens.
   */
  const openCv = (userId: string, url: string) => {
    const [, , folder, name] = url.split('/');
    return app
      .get(FileFolders)
      .assertCanOpen({ id: userId, email: 'x@example.test', name: 'x', mustChangePassword: false }, folder, name)
      .then(
        () => true,
        () => false,
      );
  };

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    intake = app.get(ApplicationIntakeService);
    files = app.get(FileStorageService);
    jest.spyOn(app.get(JobsService), 'now').mockImplementation(() => clock);
    notice = (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];

    primary = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    kg = (await db.stage.create({ data: { nameEn: unique('KG'), nameAr: unique('رياض') } })).id;
    departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('D'), nameAr: unique('ق') }).expect(201)).body.data.id;
    jobTitleId = (
      await http(app).post('/hr/job-titles').send({ nameEn: unique('Teacher'), nameAr: unique('معلم'), managesPeople: false }).expect(201)
    ).body.data.id;

    who.hana = await newUser('Hana', ['hr_manager']);
    who.mona = await newUser('Mona', ['hr_officer']);
    // Karim also reads the activity log (a custom role), to show his own application's entries stay hidden.
    const auditRole = await db.role.create({
      data: {
        key: unique('custom_e2e_t5_audit'),
        nameEn: unique('Audit reader'),
        nameAr: unique('قارئ السجل'),
        permissions: { create: [{ permissionKey: 'core.audit.view', scope: 'all' }] },
      },
      select: { id: true, key: true },
    });
    roles.push(auditRole.id);
    who.karim = await newUser('Karim', ['hr_officer', auditRole.key], await employee(primary, KARIM_PHONE));
    who.adel = await newUser('Dr Adel', ['principal']);
    who.laila = await newUser('Laila', ['stage_head'], await employee(primary, nextPhone()));
    who.laila2 = await newUser('Laila2', ['stage_head'], await employee(kg, nextPhone(), [primary]));
    who.sami = await newUser('Sami', ['stage_head'], await employee(kg, nextPhone()));
    who.noLink = await newUser('Unlinked head', ['stage_head']);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
    for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
    const ids = apps.map((a) => a.id);
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationNote.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationRating.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: { startsWith: 'recruitment.' } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: { in: roles } } });
    await deleteEmployees(db, { where: { id: { in: employees } } });
    // The structure this file made, once nothing points at it.
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.stage.deleteMany({ where: { id: { in: [primary, kg] } } });
    await app.close();
  });

  describe('moves (S17, S20)', () => {
    it('S17 — every allowed move and one step back, one entry each; decided at set by Hired, cleared by Back to offer', async () => {
      clock = cairo('2027-03-10T09:00:00');
      const job = await openJob();
      const id = await apply(job);
      // Closing the job doesn't limit the pipeline.
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      clock = cairo('2027-03-20T10:00:00');
      await as(who.mona, async () => {
        const steps: [string, string][] = [
          ['NEW', 'SHORTLISTED'],
          ['SHORTLISTED', 'NEW'],
          ['NEW', 'SHORTLISTED'],
          ['SHORTLISTED', 'INTERVIEW'],
          ['INTERVIEW', 'SHORTLISTED'],
          ['SHORTLISTED', 'INTERVIEW'],
          ['INTERVIEW', 'OFFER'],
          ['OFFER', 'INTERVIEW'],
          ['INTERVIEW', 'OFFER'],
          ['OFFER', 'HIRED'],
        ];
        for (const [from, to] of steps) {
          const extra = from === 'SHORTLISTED' && to === 'INTERVIEW' ? { interviewAt: '2027-03-20T10:00:00+02:00', interviewPlace: 'Room 12' } : {};
          const res = (await move(id, from, to, extra).expect(200)).body.data as Application;
          expect(res.stage).toBe(to);
        }
        expect((await stageOf(id)).decidedAt?.toISOString()).toBe(clock.toISOString());
        await move(id, 'HIRED', 'OFFER').expect(200);
        expect((await stageOf(id)).decidedAt).toBeNull();
        await move(id, 'OFFER', 'HIRED').expect(200);
        expect((await stageOf(id)).decidedAt).not.toBeNull();
        // Hired → Interview is off the table.
        const res = await move(id, 'HIRED', 'INTERVIEW').expect(409);
        expect(res.body.error).toBe(ErrorCode.APPLICATION_MOVE_NOT_ALLOWED);
      });
      const app1 = await detail(id);
      expect(app1.interviewAt).toBe('2027-03-20T08:00:00.000Z');
      expect(app1.interviewPlace).toBe('Room 12');
      expect(app1.stageChange).toEqual({ by: 'Mona', at: clock.toISOString() });
      const moves = (await entries(id)).filter((e) => e.action === 'recruitment.application.move');
      expect(moves).toHaveLength(12);
      for (const e of moves) {
        expect(e.entityLabel).toMatch(/^APP-\d{4,}$/);
        expect(entryText(e)).not.toContain('Nour');
      }
      expect(JSON.stringify(moves[3].changes)).toContain('"set"');
      expect(JSON.stringify(moves[3].changes)).not.toContain('Room 12');
    });

    it('E26 — New → Offer directly: 409 APPLICATION_MOVE_NOT_ALLOWED, nothing written', async () => {
      const job = await openJob();
      const id = await apply(job);
      const res = await move(id, 'NEW', 'OFFER').expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATION_MOVE_NOT_ALLOWED);
      expect((await stageOf(id)).stage).toBe('NEW');
      expect(await actions(id)).toEqual(['recruitment.application.submit']);
    });

    it('interview date and place only with a move to Interview (400 otherwise)', async () => {
      const job = await openJob();
      const id = await apply(job);
      const res = await move(id, 'NEW', 'SHORTLISTED', { interviewPlace: 'Room 1' }).expect(400);
      expect(res.body.error).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('E24 / E25 / S20 — double click is one move; a colleague on a stale screen gets 409 naming who and when; the same move again is a no-op', async () => {
      clock = cairo('2027-03-20T10:00:00');
      const job = await openJob();
      const id = await apply(job);
      await move(id, 'NEW', 'SHORTLISTED').expect(200);
      clock = cairo('2027-03-21T11:30:00');
      await as(who.mona, async () => {
        await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
        await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
      });
      expect((await actions(id)).filter((a) => a === 'recruitment.application.move')).toHaveLength(2);
      await as(who.hana, async () => {
        const res = await reject(id, 'SHORTLISTED').expect(409);
        expect(res.body.error).toBe(ErrorCode.APPLICATION_STAGE_CHANGED);
        expect(res.body.params).toEqual({ stage: 'INTERVIEW', by: 'Mona', at: clock.toISOString() });
        await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
      });
      expect((await stageOf(id)).stage).toBe('INTERVIEW');
      expect((await actions(id)).filter((a) => a.startsWith('recruitment.application.') && a !== 'recruitment.application.submit')).toHaveLength(2);
    });

    it('E25 / S12 — two act at once: the row lock serialises them, one wins and the other gets 409 APPLICATION_STAGE_CHANGED', async () => {
      const job = await openJob();
      const id = await apply(job);
      // Both as the test user: swapping users isn't safe while two requests are in flight.
      const results = await Promise.all([move(id, 'NEW', 'SHORTLISTED'), reject(id, 'NEW')]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toBe(ErrorCode.APPLICATION_STAGE_CHANGED);
      expect(['SHORTLISTED', 'REJECTED']).toContain((await stageOf(id)).stage);
      expect((await actions(id)).filter((x) => x !== 'recruitment.application.submit')).toHaveLength(1);
    });
  });

  describe('reject, withdraw, reopen (S18, E28b, E29, G-7, G-8)', () => {
    it('S18 — no reason 400; "other" with no note 400 on note; a reason rejects; reopen goes back to Interview with decided at cleared', async () => {
      clock = cairo('2027-03-22T09:00:00');
      const job = await openJob();
      const id = await apply(job);
      await move(id, 'NEW', 'SHORTLISTED').expect(200);
      await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
      await as(who.karim, async () => {
        await http(app).post(`/recruitment/applications/${id}/reject`).send({ fromStage: 'INTERVIEW' }).expect(400);
        const other = await reject(id, 'INTERVIEW', 'OTHER').expect(400);
        expect(other.body.error).toBe(ErrorCode.VALIDATION_FAILED);
        expect(JSON.stringify(other.body)).toContain('note');
        expect((await stageOf(id)).stage).toBe('INTERVIEW');
        const done = (await reject(id, 'INTERVIEW', 'NO_SHOW_INTERVIEW', 'Did not come').expect(200)).body.data as Application;
        expect(done).toMatchObject({ stage: 'REJECTED', rejectionReason: 'NO_SHOW_INTERVIEW', rejectionNote: 'Did not come' });
        expect(done.decidedAt).toBe(clock.toISOString());
        expect(done.actions).toMatchObject({ reopen: true, deleteNow: true, reject: false });
      });
      const rejectEntry = (await entries(id)).find((e) => e.action === 'recruitment.application.reject')!;
      expect(JSON.stringify(rejectEntry.changes)).toContain('NO_SHOW_INTERVIEW');
      expect(JSON.stringify(rejectEntry.changes)).toContain('added');
      expect(JSON.stringify(rejectEntry.changes)).not.toContain('Did not come');

      clock = cairo('2027-03-25T09:00:00');
      const back = (await reopen(id, 'REJECTED').expect(200)).body.data as Application;
      expect(back).toMatchObject({ stage: 'INTERVIEW', decidedAt: null, rejectionReason: null });
      // Reopen twice: the second is a no-op.
      await reopen(id, 'REJECTED').expect(200);
      expect((await actions(id)).filter((a) => a === 'recruitment.application.reopen')).toHaveLength(1);
      // A later rejection starts the clock from its own date (G-8).
      clock = cairo('2027-04-02T09:00:00');
      await reject(id, 'INTERVIEW').expect(200);
      expect((await stageOf(id)).decidedAt?.toISOString()).toBe(clock.toISOString());
    });

    it('withdrawn from Offer; reopen goes back to Offer; reject from Hired is not allowed', async () => {
      const job = await openJob();
      const id = await apply(job);
      for (const [f, t] of [['NEW', 'SHORTLISTED'], ['SHORTLISTED', 'INTERVIEW'], ['INTERVIEW', 'OFFER']]) await move(id, f, t).expect(200);
      await withdraw(id, 'OFFER').expect(200);
      await withdraw(id, 'OFFER').expect(200); // a second click
      expect((await actions(id)).filter((a) => a === 'recruitment.application.withdraw')).toHaveLength(1);
      expect((await reopen(id, 'WITHDRAWN').expect(200)).body.data.stage).toBe('OFFER');
      await move(id, 'OFFER', 'HIRED').expect(200);
      expect((await reject(id, 'HIRED').expect(409)).body.error).toBe(ErrorCode.APPLICATION_MOVE_NOT_ALLOWED);
    });

    it('E29 / G-1 — on an archived job every write but Delete now is 409 JOB_ARCHIVED (reopen, note, rating)', async () => {
      const job = await openJob();
      const id = await apply(job);
      await withdraw(id, 'NEW').expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
      for (const res of [
        await reopen(id, 'WITHDRAWN'),
        await http(app).post(`/recruitment/applications/${id}/notes`).send({ text: 'x' }),
        await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 3 }),
      ]) {
        expect(res.status).toBe(409);
        expect(res.body.error).toBe(ErrorCode.JOB_ARCHIVED);
      }
      // Read-only except Delete now (a privacy request is honoured on any job).
      expect((await detail(id)).actions).toEqual({ moves: [], reject: false, withdraw: false, reopen: false, deleteNow: true, createEmployee: false });
    });

    it('G-1 / E6 — Delete now on an archived job succeeds and is audited; every other write there stays 409 JOB_ARCHIVED', async () => {
      clock = cairo('2027-05-02T10:00:00');
      const job = await openJob();
      const id = await apply(job);
      await reject(id, 'NEW', 'POSITION_FILLED').expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
      for (const res of [
        await reopen(id, 'REJECTED'),
        await move(id, 'REJECTED', 'NEW'),
        await http(app).post(`/recruitment/applications/${id}/notes`).send({ text: 'x' }),
        await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 2 }),
        await bulk(job.id, [{ id, fromStage: 'REJECTED' }]),
      ]) {
        expect(res.status).toBe(409);
        expect(res.body.error).toBe(ErrorCode.JOB_ARCHIVED);
      }
      const deleted = await as(who.hana, async () =>
        (await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(200)).body.data as Application,
      );
      expect(deleted).toMatchObject({ deletionReason: 'APPLICANT_REQUEST', deletedAt: clock.toISOString(), fullName: null });
      const purge = (await entries(id)).filter((e) => e.action === 'recruitment.application.purge');
      expect(purge).toHaveLength(1);
      expect(purge[0].actorId).toBe(who.hana);
      expect(JSON.stringify(purge[0].changes)).toContain('APPLICANT_REQUEST');
      expect((await http(app).get(`/recruitment/jobs/${job.id}`).expect(200)).body.data.status).toBe('ARCHIVED');
    });

    it('a late Reopen after the application was reopened and moved on (even back) → 409 APPLICATION_STAGE_CHANGED with who and when', async () => {
      clock = cairo('2027-05-03T09:00:00');
      const job = await openJob();
      const id = await apply(job);
      await move(id, 'NEW', 'SHORTLISTED').expect(200);
      await reject(id, 'SHORTLISTED').expect(200);
      await reopen(id, 'REJECTED').expect(200);
      clock = cairo('2027-05-03T11:00:00');
      await as(who.mona, async () => {
        await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
        await move(id, 'INTERVIEW', 'SHORTLISTED').expect(200);
      });
      // A second tab still showing Rejected presses Reopen.
      const res = await reopen(id, 'REJECTED').expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATION_STAGE_CHANGED);
      expect(res.body.params).toEqual({ stage: 'SHORTLISTED', by: 'Mona', at: clock.toISOString() });
      expect((await actions(id)).filter((a) => a === 'recruitment.application.reopen')).toHaveLength(1);
    });

    it('a stale 409 on an application nobody has moved yet: `by` is null (the client words it)', async () => {
      clock = cairo('2027-05-04T09:00:00');
      const job = await openJob();
      const id = await apply(job);
      const res = await reject(id, 'SHORTLISTED').expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATION_STAGE_CHANGED);
      expect(res.body.data).toEqual({ stage: 'NEW', by: null, at: clock.toISOString() });
      expect(res.body.params).toEqual({ stage: 'NEW', at: clock.toISOString() });
    });
  });

  describe('interview date and place', () => {
    it('at Interview, a changed date or place updates them with one "changed" entry; the same values stay a no-op', async () => {
      clock = cairo('2027-05-05T09:00:00');
      const job = await openJob();
      const id = await apply(job);
      await move(id, 'NEW', 'SHORTLISTED').expect(200);
      await move(id, 'SHORTLISTED', 'INTERVIEW', { interviewAt: '2027-05-10T10:00:00+02:00', interviewPlace: 'Room 12' }).expect(200);
      const countMoves = async () => (await actions(id)).filter((a) => a === 'recruitment.application.move').length;
      expect(await countMoves()).toBe(2);

      // The same values again: nothing written.
      await move(id, 'INTERVIEW', 'INTERVIEW', { interviewAt: '2027-05-10T10:00:00+02:00', interviewPlace: 'Room 12' }).expect(200);
      expect(await countMoves()).toBe(2);

      // A new time and room.
      const res = (await move(id, 'INTERVIEW', 'INTERVIEW', { interviewAt: '2027-05-11T12:30:00+02:00', interviewPlace: 'Room 7' }).expect(200)).body
        .data as Application;
      expect(res).toMatchObject({ stage: 'INTERVIEW', interviewAt: '2027-05-11T10:30:00.000Z', interviewPlace: 'Room 7' });
      expect(await countMoves()).toBe(3);
      const last = (await entries(id)).filter((e) => e.action === 'recruitment.application.move').at(-1)!;
      const text = JSON.stringify(last.changes);
      expect(text).toContain('changed');
      expect(text).not.toContain('Room 7');
      expect(text).not.toContain('"stage"');

      // Only the place sent: the time stays.
      const placeOnly = (await move(id, 'INTERVIEW', 'INTERVIEW', { interviewPlace: 'Hall' }).expect(200)).body.data as Application;
      expect(placeOnly).toMatchObject({ interviewAt: '2027-05-11T10:30:00.000Z', interviewPlace: 'Hall' });
      expect(await countMoves()).toBe(4);
    });
  });

  describe('bulk reject (S19, E27, E28, G-5)', () => {
    it('E28 — 201 selected → 400 SELECTION_TOO_LARGE with the count, nothing touched', async () => {
      const job = await openJob();
      const items = Array.from({ length: 201 }, () => ({ id: randomUUID(), fromStage: 'NEW' }));
      const res = await bulk(job.id, items).expect(400);
      expect(res.body.error).toBe(ErrorCode.SELECTION_TOO_LARGE);
      expect(res.body.params).toEqual({ count: 201 });
    });

    it('S19 / E27 — one moved since the list loaded → 409 naming it, none rejected; then the retry skips the one already rejected; the same send twice → all skipped, no entries', async () => {
      clock = cairo('2027-04-05T09:00:00');
      const job = await openJob();
      const ids = [await apply(job), await apply(job), await apply(job), await apply(job)];
      const [a, shortlisted, rejectedByKarim, d] = ids;
      const refShortlisted = (await detail(shortlisted)).reference;
      await as(who.mona, () => move(shortlisted, 'NEW', 'SHORTLISTED').expect(200));
      await as(who.karim, () => reject(rejectedByKarim, 'NEW').expect(200));

      const all = ids.map((id) => ({ id, fromStage: 'NEW' }));
      const refused = await as(who.hana, () => bulk(job.id, all).expect(409));
      expect(refused.body.error).toBe(ErrorCode.APPLICATIONS_NOT_REJECTABLE);
      expect(refused.body.data).toEqual([refShortlisted]);
      expect((await stageOf(a)).stage).toBe('NEW');
      expect((await stageOf(d)).stage).toBe('NEW');

      const retry = all.filter((i) => i.id !== shortlisted);
      // The same id twice counts once.
      const done = await as(who.hana, () => bulk(job.id, [...retry, retry[0]]).expect(200));
      expect(done.body.data).toEqual({ rejected: 2, skipped: 1 });
      for (const id of [a, d]) {
        const row = await stageOf(id);
        expect(row.stage).toBe('REJECTED');
        expect(row.decidedAt?.toISOString()).toBe(clock.toISOString());
        expect(row.decidedFromStage).toBe('NEW');
        expect((await actions(id)).filter((x) => x === 'recruitment.application.reject')).toHaveLength(1);
      }
      expect((await actions(rejectedByKarim)).filter((x) => x === 'recruitment.application.reject')).toHaveLength(1);

      const again = await as(who.hana, () => bulk(job.id, retry).expect(200));
      expect(again.body.data).toEqual({ rejected: 0, skipped: 3 });
      for (const id of [a, d]) expect((await actions(id)).filter((x) => x === 'recruitment.application.reject')).toHaveLength(1);
    });

    it('a hired one in the selection → 409 with its reference; an id of another job → 404; "other" needs a note', async () => {
      const job = await openJob();
      const other = await openJob();
      const a = await apply(job);
      const hired = await apply(job);
      for (const [f, t] of [['NEW', 'SHORTLISTED'], ['SHORTLISTED', 'INTERVIEW'], ['INTERVIEW', 'OFFER'], ['OFFER', 'HIRED']]) await move(hired, f, t).expect(200);
      const res = await bulk(job.id, [{ id: a, fromStage: 'NEW' }, { id: hired, fromStage: 'NEW' }]).expect(409);
      expect(res.body.data).toEqual([(await detail(hired)).reference]);
      const foreign = await apply(other);
      await bulk(job.id, [{ id: a, fromStage: 'NEW' }, { id: foreign, fromStage: 'NEW' }]).expect(404);
      expect((await bulk(job.id, [{ id: a, fromStage: 'NEW' }], 'OTHER').expect(400)).body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect((await stageOf(a)).stage).toBe('NEW');
    });

    it('Select all N matching: the in-progress ones the stage and search match, each with its stage, newest first; never the decided ones', async () => {
      clock = cairo('2027-04-05T09:00:00');
      const job = await openJob();
      const older = await apply(job, { fullName: 'Rana Older' });
      clock = cairo('2027-04-05T10:00:00');
      const newer = await apply(job, { fullName: 'Rana Newer' });
      const other = await apply(job, { fullName: 'Omar Other' });
      const decided = await apply(job, { fullName: 'Rana Decided' });
      await move(newer, 'NEW', 'SHORTLISTED').expect(200);
      await reject(decided, 'NEW').expect(200);

      const all = (await selectable(job.id).expect(200)).body.data as SelectableApplications;
      expect(all.total).toBe(3);
      expect(all.items.map((i) => i.id).sort()).toEqual([older, newer, other].sort());
      expect(all.items.find((i) => i.id === newer)).toEqual({ id: newer, stage: 'SHORTLISTED', reference: (await detail(newer)).reference });

      const ranas = (await selectable(job.id, { search: 'Rana' }).expect(200)).body.data as SelectableApplications;
      expect(ranas).toEqual({
        total: 2,
        items: [
          { id: newer, stage: 'SHORTLISTED', reference: (await detail(newer)).reference },
          { id: older, stage: 'NEW', reference: (await detail(older)).reference },
        ],
      });
      const shortlisted = (await selectable(job.id, { stage: 'SHORTLISTED' }).expect(200)).body.data as SelectableApplications;
      expect(shortlisted.items.map((i) => i.id)).toEqual([newer]);
      // A decided stage has nothing to select.
      expect((await selectable(job.id, { stage: 'REJECTED' }).expect(200)).body.data).toEqual({ total: 0, items: [] });
    });

    it('Select all N matching over 200: 201 ids back (so the screen says "over 200") and the full count', async () => {
      const job = await openJob();
      for (let i = 0; i < 203; i++) await apply(job);
      const res = (await selectable(job.id).expect(200)).body.data as SelectableApplications;
      expect(res.total).toBe(203);
      expect(res.items).toHaveLength(201);
    }, 120_000);

    it('Select all N matching: Karim’s own application is never among them; an unknown job → 404', async () => {
      const job = await openJob();
      const other = await apply(job);
      await apply(job, { phone: KARIM_PHONE });
      const mine = (await as(who.karim, () => selectable(job.id).expect(200))).body.data as SelectableApplications;
      expect(mine.items.map((i) => i.id)).toEqual([other]);
      expect(mine.total).toBe(1);
      await selectable(randomUUID()).expect(404);
    });
  });

  describe('reject the remaining (the archive refusal’s offer)', () => {
    it('rejects every application in progress with one reason, one entry each, then the job archives; the decided ones untouched', async () => {
      clock = cairo('2027-04-06T09:00:00');
      const job = await openJob();
      const [a, b, c, done] = [await apply(job), await apply(job), await apply(job), await apply(job)];
      await move(b, 'NEW', 'SHORTLISTED').expect(200);
      await move(c, 'NEW', 'SHORTLISTED').expect(200);
      await move(c, 'SHORTLISTED', 'INTERVIEW').expect(200);
      await withdraw(done, 'NEW').expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);

      const res = await as(who.hana, () => remaining(job.id, 3).expect(200));
      expect(res.body.data).toEqual({ rejected: 3 });
      for (const [id, from] of [[a, 'NEW'], [b, 'SHORTLISTED'], [c, 'INTERVIEW']] as const) {
        const row = await stageOf(id);
        expect(row.stage).toBe('REJECTED');
        expect(row.decidedFromStage).toBe(from);
        expect(row.decidedAt?.toISOString()).toBe(clock.toISOString());
        expect((await actions(id)).filter((x) => x === 'recruitment.application.reject')).toHaveLength(1);
      }
      expect((await stageOf(done)).stage).toBe('WITHDRAWN');
      expect((await actions(done)).filter((x) => x === 'recruitment.application.reject')).toHaveLength(0);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
    });

    it('a count that changed since the screen loaded → 409 APPLICATIONS_COUNT_CHANGED with the fresh count, nothing rejected; a second send after success → 409 with 0', async () => {
      const job = await openJob();
      const a = await apply(job);
      const b = await apply(job);
      const res = await remaining(job.id, 3).expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATIONS_COUNT_CHANGED);
      expect(res.body.params).toEqual({ count: 2 });
      for (const id of [a, b]) {
        expect((await stageOf(id)).stage).toBe('NEW');
        expect(await actions(id)).not.toContain('recruitment.application.reject');
      }
      await remaining(job.id, 2).expect(200);
      expect((await remaining(job.id, 2).expect(409)).body.params).toEqual({ count: 0 });
    });

    it('one’s own application among them → 409 OWN_APPLICATION, none rejected; "other" needs a note; archived → 409 JOB_ARCHIVED; an unknown job → 404', async () => {
      const job = await openJob();
      const other = await apply(job);
      await apply(job, { phone: KARIM_PHONE });
      expect((await as(who.karim, () => remaining(job.id, 1).expect(409))).body.error).toBe(ErrorCode.OWN_APPLICATION);
      expect((await stageOf(other)).stage).toBe('NEW');
      expect((await remaining(job.id, 2, 'OTHER').expect(400)).body.error).toBe(ErrorCode.VALIDATION_FAILED);
      await remaining(randomUUID(), 2).expect(404);

      const archived = await openJob();
      await http(app).post(`/recruitment/jobs/${archived.id}/close`).expect(200);
      await http(app).post(`/recruitment/jobs/${archived.id}/archive`).expect(200);
      expect((await remaining(archived.id, 1).expect(409)).body.error).toBe(ErrorCode.JOB_ARCHIVED);
    });
  });

  describe('one’s own application (S21, E30, G-3, G-6)', () => {
    it('S21 — absent from Karim’s lists and counts, 404 to open (CV too), 409 OWN_APPLICATION on every write and in a bulk selection; not notified; Hana works it', async () => {
      clock = cairo('2027-04-01T09:00:00');
      const job = await openJob();
      const other = await apply(job);
      // Arrives with Karim's linked employee's phone (another email, written in +20 form).
      const own = await apply(job, { phone: `+20 ${KARIM_PHONE.slice(1)}`, email: 'karim.private@mail.test' });
      const ownRow = await db.recruitmentApplication.findUniqueOrThrow({ where: { id: own }, select: { cvUrl: true } });

      await as(who.karim, async () => {
        const page = await listOf(job.id);
        expect(page.items.map((i) => i.id)).toEqual([other]);
        expect(page.counts.NEW).toBe(1);
        expect(page.total).toBe(1);
        const all = (await http(app).get('/recruitment/applications').query({ jobId: job.id }).expect(200)).body.data as ApplicationsPage;
        expect(all.items.map((i) => i.id)).toEqual([other]);
        const searched = (await http(app).get('/recruitment/applications').query({ search: KARIM_PHONE }).expect(200)).body.data as ApplicationsPage;
        expect(searched.items.map((i) => i.id)).not.toContain(own);
        const jobPage = (await http(app).get(`/recruitment/jobs/${job.id}`).expect(200)).body.data as Job;
        expect(jobPage.applications.NEW).toBe(1);

        await get(own).expect(404);
        expect(await openCv(who.karim, ownRow.cvUrl!)).toBe(false);
        for (const res of [
          await move(own, 'NEW', 'SHORTLISTED'),
          await http(app).put(`/recruitment/applications/${own}/rating`).send({ stars: 5 }),
          await http(app).post(`/recruitment/applications/${own}/notes`).send({ text: 'Mine' }),
          await bulk(job.id, [{ id: other, fromStage: 'NEW' }, { id: own, fromStage: 'NEW' }]),
        ]) {
          expect(res.status).toBe(409);
          expect(res.body.error).toBe(ErrorCode.OWN_APPLICATION);
        }

        // T4 security review — his own application's entries ("received") are hidden from him too:
        // its History is not found, and Activity's search by its reference finds none of them.
        const ownRef = (await db.recruitmentApplication.findUniqueOrThrow({ where: { id: own } })).reference;
        await http(app).get(`/audit/records/recruitment_application/${own}`).expect(404);
        await http(app).get(`/audit/records/recruitment_application/${other}`).expect(200);
        const activity = (await http(app).get('/audit').query({ q: ownRef, limit: 100 }).expect(200)).body.data as { entityId: string }[];
        expect(activity.map((e) => e.entityId)).not.toContain(own);
      });
      // Hana (no linked employee) reads its History.
      await as(who.hana, () => http(app).get(`/audit/records/recruitment_application/${own}`).expect(200));
      expect((await stageOf(other)).stage).toBe('NEW');
      expect(await actions(own)).toEqual(['recruitment.application.submit']);

      // Notified: Hana and Mona, never Karim.
      const notified = await db.notificationItem.findMany({
        where: { type: 'recruitment.application.received', dedupeKey: { contains: own } },
        select: { recipientId: true },
      });
      const recipients = notified.map((n) => n.recipientId);
      expect(recipients).toEqual(expect.arrayContaining([who.hana, who.mona]));
      expect(recipients).not.toContain(who.karim);

      await as(who.hana, () => move(own, 'NEW', 'SHORTLISTED').expect(200));
    });

    it('E30 — a user with no linked employee is never matched; a deleted application (NULL email and phone) stays in everyone’s lists', async () => {
      const job = await openJob();
      const id = await apply(job, { phone: `0${KARIM_PHONE.slice(1)}` });
      await reject(id, 'NEW').expect(200);
      await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(200);
      await as(who.karim, async () => {
        // Deleted: no email or phone left, so it is nobody's own — Karim sees its bare line and its History.
        expect((await listOf(job.id)).items.map((i) => i.id)).toEqual([id]);
        expect((await detail(id)).fullName).toBeNull();
        await http(app).get(`/audit/records/recruitment_application/${id}`).expect(200);
      });
      // The test user (no linked employee) sees everything.
      expect((await listOf(job.id)).total).toBe(1);
    });
    it('T5 review — the raw-SQL "all but mine" path: Karim’s summary, people picker and day totals leave out his own application’s entries', async () => {
      const job = await openJob();
      const zedName = unique('Zed');
      const zed = await newUser(zedName, ['hr_officer']);
      const dbNow = async () => (await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0].now;
      const from = await dbNow();
      // Only these two entries fall in the window: the website's "received" and Zed's move, both on Karim's own application.
      const own = await apply(job, { phone: KARIM_PHONE, email: `${unique('karim-own')}@mail.test` });
      await as(zed, () => move(own, 'NEW', 'SHORTLISTED').expect(200));
      const to = new Date((await dbNow()).getTime() + 1);
      const period = `${from.toISOString()}/${to.toISOString()}`;

      const read = async () => ({
        summary: (await http(app).get('/audit/summary').query({ from: from.toISOString(), to: to.toISOString() }).expect(200)).body
          .data as { actions: number; people: number },
        // By id: the swapped test user keeps the test user's name on its entries.
        actors: ((await http(app).get('/audit/actors').query({ id: zed }).expect(200)).body.data as { id: string }[]).map((a) => a.id),
        days: (await http(app).get('/audit/day-totals').query({ periods: period }).expect(200)).body.data as number[],
      });
      const hana = await as(who.hana, read);
      expect(hana.summary.actions).toBe(2);
      expect(hana.actors).toContain(zed);
      expect(hana.days).toEqual([2]);

      const karim = await as(who.karim, read);
      expect(karim.summary).toMatchObject({ actions: 0, people: 0 });
      expect(karim.actors).not.toContain(zed);
      expect(karim.days).toEqual([0]);
    });
  });

  describe('notes and ratings (S22, E31)', () => {
    it('S22 — a note with author and time, no edit or delete route; ratings per person, average 3.0 → 3.5 → 2.0; entries without the text', async () => {
      clock = cairo('2027-03-22T12:00:00');
      const job = await openJob();
      const id = await apply(job);
      await as(who.adel, async () => {
        const res = (await http(app).post(`/recruitment/applications/${id}/notes`).send({ text: 'Strong candidate' }).expect(201)).body.data as Application;
        expect(res.notes).toEqual([{ id: expect.any(String), text: 'Strong candidate', authorName: 'Dr Adel', createdAt: expect.any(String) }]);
        const noteId = res.notes[0].id;
        for (const method of ['patch', 'put', 'delete'] as const) {
          const r = await http(app)[method](`/recruitment/applications/${id}/notes/${noteId}`).send({ text: 'Edited' });
          expect(r.status).toBe(404);
        }
      });
      await as(who.laila, () => http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 4 }).expect(200));
      const adel = await as(who.adel, async () => (await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 2 }).expect(200)).body.data as Application);
      expect(adel.ratings).toMatchObject({ average: 3, count: 2, mine: 2 });
      const laila = await as(who.laila, async () => (await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 5 }).expect(200)).body.data as Application);
      expect(laila.ratings).toMatchObject({ average: 3.5, count: 2, mine: 5 });
      // Rating the same again writes nothing.
      await as(who.laila, () => http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 5 }).expect(200));
      const cleared = await as(who.laila, async () => (await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: null }).expect(200)).body.data as Application);
      expect(cleared.ratings).toMatchObject({ average: 2, count: 1, mine: null });
      expect(cleared.ratings.items.map((r) => [r.name, r.stars])).toEqual([['Dr Adel', 2]]);
      await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 6 }).expect(400);

      const all = await entries(id);
      expect(all.filter((e) => e.action === 'recruitment.application.rate')).toHaveLength(4);
      const note = all.find((e) => e.action === 'recruitment.application.note_add')!;
      expect(entryText(note)).not.toContain('Strong candidate');
      expect(note.actorId).toBe(who.adel);
      expect((await detail(id)).notes).toHaveLength(1);
    });

    it('a stage head without …manage can note and rate but not move (403)', async () => {
      const job = await openJob();
      const id = await apply(job);
      await as(who.laila, () => move(id, 'NEW', 'SHORTLISTED').expect(403));
    });
  });

  describe('scope (S23, E10, G-21)', () => {
    it('S23 — Laila sees only Primary’s applications; KG’s and the no-stage job’s are 404; Laila2 (KG, also teaches in Primary) sees both; a head with no linked employee sees none', async () => {
      const pJob = await openJob(primary);
      const kJob = await openJob(kg);
      const nJob = await openJob(null);
      const p = await apply(pJob);
      const k = await apply(kJob);
      const n = await apply(nJob);
      await as(who.laila, async () => {
        // Filtered to each job: the file holds over 200 applications by now (Select all over 200), more than a page.
        const listed = async (jobId: string) => {
          const res = await http(app).get('/recruitment/applications').query({ jobId, limit: 100 });
          return res.status === 200 ? (res.body.data as ApplicationsPage).items.map((i) => i.id) : [];
        };
        expect(await listed(pJob.id)).toContain(p);
        expect(await listed(kJob.id)).not.toContain(k);
        expect(await listed(nJob.id)).not.toContain(n);
        await get(p).expect(200);
        await get(k).expect(404);
        await get(n).expect(404);
        expect((await http(app).get(`/recruitment/jobs/${kJob.id}/applications`).expect(404)).body.error).toBe(ErrorCode.JOB_NOT_FOUND);
        // Notes are open to …review in their stage only.
        await http(app).post(`/recruitment/applications/${k}/notes`).send({ text: 'x' }).expect(404);
      });
      await as(who.laila2, async () => {
        await get(p).expect(200);
        await get(k).expect(200);
        await get(n).expect(404);
      });
      await as(who.sami, async () => {
        await get(p).expect(404);
        await get(k).expect(200);
      });
      await as(who.noLink, async () => {
        const none = (await http(app).get('/recruitment/applications').expect(200)).body.data as ApplicationsPage;
        expect(none.total).toBe(0);
        await get(p).expect(404);
      });

      // E11 — the KG job moves to Primary: Laila gains its applications, Sami loses them.
      await http(app).patch(`/recruitment/jobs/${kJob.id}`).send({ stageId: primary }).expect(200);
      await as(who.laila, () => get(k).expect(200));
      await as(who.sami, () => get(k).expect(404));
    });

    // isolation: GET /recruitment/applications, GET /recruitment/applications/:id, POST /recruitment/applications/:id/move, POST /recruitment/applications/:id/reject, POST /recruitment/applications/:id/withdraw, POST /recruitment/applications/:id/reopen, POST /recruitment/applications/:id/notes, PUT /recruitment/applications/:id/rating, POST /recruitment/applications/:id/delete-now, GET /recruitment/jobs/:id/applications, POST /recruitment/jobs/:id/applications/reject, GET /recruitment/jobs/:id/applications/selectable, POST /recruitment/jobs/:id/applications/reject-remaining
    it('S17 — a Primary-scoped recruiter (view, manage, review) reaches none of a KG application by its id or its job’s (404, like a missing row); nothing changes', async () => {
      const role = await db.role.create({
        data: {
          key: unique('custom_e2e_primary_recruiter'),
          nameEn: unique('Primary recruiter'),
          nameAr: unique('موظف توظيف ابتدائي'),
          permissions: {
            create: [
              { permissionKey: 'recruitment.jobs.view', scope: 'own_stage' },
              { permissionKey: 'recruitment.applications.view', scope: 'own_stage' },
              { permissionKey: 'recruitment.applications.manage', scope: 'own_stage' },
              { permissionKey: 'recruitment.applications.review', scope: 'own_stage' },
              { permissionKey: 'recruitment.settings.edit', scope: 'all' },
            ],
          },
        },
        select: { id: true, key: true },
      });
      roles.push(role.id);
      const recruiter = await newUser('Primary recruiter', [role.key], await employee(primary, nextPhone()));
      const kJob = await openJob(kg);
      const k = await apply(kJob);
      const pJob = await openJob(primary);
      const p = await apply(pJob);
      await as(recruiter, async () => {
        // Positive control: the same recruiter reaches their own stage's application and job, so each
        // 404 below is the row hidden by the service, not a role that never got past the guard.
        await http(app).get(`/recruitment/applications/${p}`).expect(200);
        await http(app).get(`/recruitment/jobs/${pJob.id}/applications`).expect(200);
        await http(app).get(`/recruitment/applications/${k}`).expect(404);
        await http(app).post(`/recruitment/applications/${k}/move`).send({ fromStage: 'NEW', toStage: 'SHORTLISTED' }).expect(404);
        await http(app).post(`/recruitment/applications/${k}/reject`).send({ fromStage: 'NEW', reason: 'NOT_A_FIT' }).expect(404);
        await http(app).post(`/recruitment/applications/${k}/withdraw`).send({ fromStage: 'NEW' }).expect(404);
        await http(app).post(`/recruitment/applications/${k}/reopen`).send({ fromStage: 'REJECTED' }).expect(404);
        await http(app).post(`/recruitment/applications/${k}/notes`).send({ text: 'x' }).expect(404);
        await http(app).put(`/recruitment/applications/${k}/rating`).send({ stars: 3 }).expect(404);
        await http(app).post(`/recruitment/applications/${k}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(404);
        await http(app).get(`/recruitment/jobs/${kJob.id}/applications`).expect(404);
        await http(app)
          .post(`/recruitment/jobs/${kJob.id}/applications/reject`)
          .send({ items: [{ id: k, fromStage: 'NEW' }], reason: 'POSITION_FILLED' })
          .expect(404);
        await http(app).get(`/recruitment/jobs/${kJob.id}/applications/selectable`).expect(404);
        await http(app).post(`/recruitment/jobs/${kJob.id}/applications/reject-remaining`).send({ expectedCount: 1, reason: 'POSITION_FILLED' }).expect(404);
        // Every application filtered to the KG job: 200, none of it.
        const filtered = (await http(app).get('/recruitment/applications').query({ jobId: kJob.id, limit: 100 }).expect(200)).body
          .data as ApplicationsPage;
        expect(filtered.items.map((i) => i.id)).not.toContain(k);
      });
      expect(await stageOf(k)).toMatchObject({ stage: 'NEW', decidedAt: null });
      expect(await db.recruitmentApplicationNote.count({ where: { applicationId: k } })).toBe(0);
      expect(await db.recruitmentApplicationRating.count({ where: { applicationId: k } })).toBe(0);
      expect(await db.recruitmentApplication.count({ where: { id: k } })).toBe(1);
    });

    it('list: server paging, search by name, reference and the phone in another form; stage filter with counts per stage', async () => {
      const job = await openJob();
      const phone = nextPhone();
      const sara = await apply(job, { fullName: 'Sara Mahmoud', phone });
      const omar = await apply(job, { fullName: 'Omar Fathy' });
      await move(omar, 'NEW', 'SHORTLISTED').expect(200);
      const ref = (await detail(sara)).reference;

      const page1 = await listOf(job.id, { limit: 1, page: 1 });
      expect(page1.items).toHaveLength(1);
      expect(page1.total).toBe(2);
      expect(page1.counts).toMatchObject({ NEW: 1, SHORTLISTED: 1, total: 2, inProgress: 2 });
      expect((await listOf(job.id, { search: 'sara' })).items.map((i) => i.id)).toEqual([sara]);
      expect((await listOf(job.id, { search: ref })).items.map((i) => i.id)).toEqual([sara]);
      expect((await listOf(job.id, { search: `+20 ${phone.slice(1, 4)} ${phone.slice(4)}` })).items.map((i) => i.id)).toEqual([sara]);
      const shortlisted = await listOf(job.id, { stage: 'SHORTLISTED' });
      expect(shortlisted.items.map((i) => i.id)).toEqual([omar]);
      // The counts are over the search, before the stage filter.
      expect(shortlisted.counts).toMatchObject({ NEW: 1, SHORTLISTED: 1 });
    });

    it('other applications by the same contact, to jobs in reach', async () => {
      const a = await openJob(primary);
      const b = await openJob(kg);
      const email = `${unique('same')}@mail.test`;
      const first = await apply(a, { email });
      const second = await apply(b, { email });
      expect((await detail(first)).otherApplications.map((o) => o.id)).toEqual([second]);
      await as(who.laila, async () => expect((await detail(first)).otherApplications).toEqual([]));
    });
  });

  describe('CV opening (S24, E23)', () => {
    it('S24 — HR opens the PDF: one cv_open entry each time; Sami (KG) → 404, no entry; a deleted application’s CV → 404 for everyone', async () => {
      const job = await openJob(primary);
      const id = await apply(job);
      const cv = (await detail(id)).cv!;
      expect(cv.url).toMatch(/^\/files\/recruitment-cvs\//);
      expect(await openCv(who.mona, cv.url)).toBe(true);
      expect((await actions(id)).filter((a) => a === 'recruitment.application.cv_open')).toHaveLength(1);
      expect(await openCv(who.sami, cv.url)).toBe(false);
      expect((await actions(id)).filter((a) => a === 'recruitment.application.cv_open')).toHaveLength(1);

      await reject(id, 'NEW').expect(200);
      await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'ENTERED_BY_MISTAKE' }).expect(200);
      expect(await openCv(who.hana, cv.url)).toBe(false);
      expect(await openCv(user.id, cv.url)).toBe(false);
      expect((await detail(id)).cv).toBeNull();
    });
  });

  describe('Delete now (E40b, G-23)', () => {
    it('E40b — "other" without a note 400; with the applicant’s request: personal data, answers, notes and ratings gone, the reason on the deleted line, one purge entry', async () => {
      clock = cairo('2027-03-09T10:00:00');
      const job = await openJob();
      const id = await apply(job, { fullName: 'Nour Deleted' });
      await http(app).post(`/recruitment/applications/${id}/notes`).send({ text: 'A note' }).expect(201);
      await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 4 }).expect(200);
      // Still in progress: refused.
      expect((await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(409)).body.error).toBe(
        ErrorCode.APPLICATION_MOVE_NOT_ALLOWED,
      );
      await reject(id, 'NEW', 'NOT_A_FIT').expect(200);
      expect((await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'OTHER' }).expect(400)).body.error).toBe(
        ErrorCode.VALIDATION_FAILED,
      );
      // An HR officer lacks recruitment.settings.edit: 403.
      await as(who.mona, () => http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(403));

      const cvUrl = (await db.recruitmentApplication.findUniqueOrThrow({ where: { id } })).cvUrl!;
      const deleted = await as(who.hana, async () =>
        (await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(200)).body.data as Application,
      );
      expect(deleted).toMatchObject({
        fullName: null,
        email: null,
        phone: null,
        stage: 'REJECTED',
        deletionReason: 'APPLICANT_REQUEST',
        deletedAt: clock.toISOString(),
        answers: [],
        notes: [],
        cv: null,
      });
      expect(deleted.ratings.count).toBe(0);
      const row = await db.recruitmentApplication.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ fullName: null, emailNorm: null, phoneNorm: null, cvUrl: null, cvPendingDelete: false });
      expect(await files.readUrl(cvUrl)).toBeNull();
      const purge = (await entries(id)).filter((e) => e.action === 'recruitment.application.purge');
      expect(purge).toHaveLength(1);
      expect(JSON.stringify(purge[0].changes)).toContain('APPLICANT_REQUEST');
      expect(purge[0].entityLabel).toBe(row.reference);
      // A second click is a no-op; any other write is 409 APPLICATION_DELETED.
      await http(app).post(`/recruitment/applications/${id}/delete-now`).send({ reason: 'APPLICANT_REQUEST' }).expect(200);
      expect((await entries(id)).filter((e) => e.action === 'recruitment.application.purge')).toHaveLength(1);
      expect((await reopen(id, 'REJECTED').expect(409)).body.error).toBe(ErrorCode.APPLICATION_DELETED);
      // Searched by the old name: gone; by the reference: found.
      expect((await listOf(job.id, { search: 'Nour Deleted' })).total).toBe(0);
      expect((await listOf(job.id, { search: row.reference })).total).toBe(1);
    });
  });

  describe('notifications (E32)', () => {
    it('E32 — the "new application" item is resolved done, with the mover’s name, when it leaves New', async () => {
      const job = await openJob();
      const id = await apply(job);
      const open = () =>
        db.notificationItem.findMany({ where: { type: 'recruitment.application.received', dedupeKey: { contains: id }, resolvedAt: null } });
      expect((await open()).length).toBeGreaterThan(0);
      await as(who.mona, () => move(id, 'NEW', 'SHORTLISTED').expect(200));
      expect(await open()).toEqual([]);
      const done = await db.notificationItem.findMany({ where: { type: 'recruitment.application.received', dedupeKey: { contains: id } } });
      for (const item of done) {
        expect(item.resolution).toBe('done');
        expect(JSON.stringify(item.resolvedByName)).toContain('Mona');
      }
    });
  });

  describe('time walk (scenario 35, the plan’s application rows)', () => {
    it('35 — one application from New to deleted-ready: shortlist, applied again, interview, rating, note, CV, offer on a closed job, rejection, bulk the rest, archive, reopen refused', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob(primary, '2027-03-31');
      clock = cairo('2027-03-10T11:00:00');
      const email = `${unique('nour')}@mail.test`;
      const nour = await apply(job, { fullName: 'Nour', email });
      const b1 = await apply(job);
      const b2 = await apply(job);
      expect((await detail(nour)).stage).toBe('NEW');

      clock = cairo('2027-03-15T10:00:00');
      await as(who.mona, () => move(nour, 'NEW', 'SHORTLISTED').expect(200));
      // Shortlist again → 200 no-op.
      await as(who.mona, () => move(nour, 'NEW', 'SHORTLISTED').expect(200));

      clock = cairo('2027-03-20T10:00:00');
      await intake.submit({
        publicId: job.publicId,
        application: {
          fullName: 'Nour',
          phone: nextPhone(),
          email,
          answers: [{ questionId: job.questions[0].id, value: true }],
          consent: true,
          privacyNoticeVersion: notice,
          language: 'en',
        },
        cv: PDF,
        actor: null,
      });
      const again = await detail(nour);
      expect(again).toMatchObject({ stage: 'SHORTLISTED', appliedAgainCount: 1 });

      clock = cairo('2027-03-22T10:00:00');
      await as(who.karim, () => move(nour, 'SHORTLISTED', 'INTERVIEW', { interviewAt: '2027-03-25T10:00:00+02:00', interviewPlace: 'Room 12' }).expect(200));
      await as(who.laila, () => http(app).put(`/recruitment/applications/${nour}/rating`).send({ stars: 4 }).expect(200));
      await as(who.adel, () => http(app).post(`/recruitment/applications/${nour}/notes`).send({ text: 'Good' }).expect(201));
      expect(await openCv(who.hana, (await detail(nour)).cv!.url)).toBe(true);
      const at22 = await detail(nour);
      expect(at22).toMatchObject({ stage: 'INTERVIEW', interviewPlace: 'Room 12' });
      expect(at22.ratings.average).toBe(4);

      clock = cairo('2027-04-01T00:05:00');
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);

      clock = cairo('2027-04-05T10:00:00');
      await as(who.mona, () => move(nour, 'INTERVIEW', 'OFFER').expect(200));
      clock = cairo('2027-04-12T10:00:00');
      const rejected = await as(who.mona, async () => (await reject(nour, 'OFFER', 'DECLINED_AFTER_OFFER').expect(200)).body.data as Application);
      expect(rejected.decidedAt).toBe(clock.toISOString());

      clock = cairo('2027-04-20T10:00:00');
      const refused = await as(who.hana, () => http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(409));
      expect(refused.body.error).toBe(ErrorCode.JOB_HAS_OPEN_APPLICATIONS);
      expect(refused.body.params).toEqual({ count: 2 });
      expect((await as(who.hana, () => bulk(job.id, [{ id: b1, fromStage: 'NEW' }, { id: b2, fromStage: 'NEW' }]).expect(200))).body.data).toEqual({
        rejected: 2,
        skipped: 0,
      });
      await as(who.hana, () => http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200));

      clock = cairo('2027-04-21T10:00:00');
      expect((await as(who.mona, () => reopen(nour, 'REJECTED').expect(409))).body.error).toBe(ErrorCode.JOB_ARCHIVED);

      expect(await actions(nour)).toEqual([
        'recruitment.application.submit',
        'recruitment.application.move',
        'recruitment.application.applied_again',
        'recruitment.application.move',
        'recruitment.application.rate',
        'recruitment.application.note_add',
        'recruitment.application.cv_open',
        'recruitment.application.move',
        'recruitment.application.reject',
      ]);
    });

    it('plan time walk — 5 Feb bulk-rejected (decided at 5 Feb); 27 Feb reopened → New, decided at cleared; reopen again → no-op', async () => {
      clock = cairo('2027-01-05T09:00:00');
      const job = await openJob(primary, '2027-01-14');
      clock = cairo('2027-01-14T23:58:00');
      const b = await apply(job);
      clock = cairo('2027-02-05T10:00:00');
      await bulk(job.id, [{ id: b, fromStage: 'NEW' }]).expect(200);
      expect((await stageOf(b)).decidedAt?.toISOString()).toBe(clock.toISOString());
      // Bulk reject sent again → B skipped, nothing written.
      expect((await bulk(job.id, [{ id: b, fromStage: 'NEW' }]).expect(200)).body.data).toEqual({ rejected: 0, skipped: 1 });
      expect((await actions(b)).filter((a) => a === 'recruitment.application.reject')).toHaveLength(1);

      clock = cairo('2027-02-27T10:00:00');
      expect((await reopen(b, 'REJECTED').expect(200)).body.data).toMatchObject({ stage: 'NEW', decidedAt: null });
      await reopen(b, 'REJECTED').expect(200);
      expect((await actions(b)).filter((a) => a === 'recruitment.application.reopen')).toHaveLength(1);
    });
  });
});
