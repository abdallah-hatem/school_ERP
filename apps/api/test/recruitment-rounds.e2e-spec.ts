import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorCode,
  JobQuestionType,
  RECRUITMENT_LIMITS,
  SEEDED_INTERVIEW_TYPES,
  type Application,
  type ApplicationsPage,
  type AuthUser,
  type Job,
  type ListItem,
} from '@school-erp/shared';
import { FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeService } from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';

/*
 * Interview rounds (owner, 2026-12-05; plan docs/plans/2026-12-05-interview-rounds.md) through the real
 * endpoints, the database and the audit log: add, edit, result and cancel — only at Interview, one
 * entry each on the application, a stale screen refused naming who — the list's one line, the order
 * and numbering, the school's round types (Settings → Recruitment), and who may do what: managers
 * change rounds, viewers see them, a manager scoped to another stage gets 404. "Now" is fixed per
 * step (`JobsService.now`) on Cairo dates in 2027 (winter, UTC+2).
 *
 * Cast: Hana (HR manager: Settings too), Mona (HR officer), Dr. Adel (principal: reads), a KG recruiter
 * (view + manage scoped to KG).
 */

const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
const cairo = (iso: string) => new Date(`${iso}+02:00`);
const HR = SEEDED_INTERVIEW_TYPES[0].id;
const TECHNICAL = SEEDED_INTERVIEW_TYPES[1].id;

let phoneSeq = 0;
const nextPhone = () => `0103${String(Date.now() % 10_000).padStart(4, '0')}${String(phoneSeq++ % 1000).padStart(3, '0')}`;

describe('Recruitment — interview rounds (e2e)', () => {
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
  const typeIds: string[] = [];
  const who = { hana: '', mona: '', adel: '', kgRecruiter: '' };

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

  const employee = async (stageId: string, nameEn = unique('Staff')) => {
    const id = (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn,
          nameAr: unique('موظف'),
          gender: 'FEMALE',
          dateOfBirth: '1990-01-01',
          phone: nextPhone(),
          hireDate: '2015-09-01',
          stageId,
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

  const openJob = async (stageId: string = primary): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Science teacher'),
          titleAr: unique('معلم علوم'),
          departmentId,
          stageId,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline: '2027-12-31',
          descriptionEn: 'Teach science.',
          questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  const apply = async (job: Job): Promise<string> => {
    const email = `${unique('applicant')}@mail.test`;
    await intake.submit({
      publicId: job.publicId,
      application: {
        fullName: 'Omar Said',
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
    return (await db.recruitmentApplication.findFirstOrThrow({ where: { jobId: job.id, emailNorm: email.toLowerCase() }, select: { id: true } })).id;
  };

  const move = (id: string, fromStage: string, toStage: string) => http(app).post(`/recruitment/applications/${id}/move`).send({ fromStage, toStage });
  /** A new application walked to Interview. */
  const atInterview = async (job?: Job): Promise<string> => {
    const id = await apply(job ?? (await openJob()));
    await move(id, 'NEW', 'SHORTLISTED').expect(200);
    await move(id, 'SHORTLISTED', 'INTERVIEW').expect(200);
    return id;
  };
  const detail = async (id: string) => (await http(app).get(`/recruitment/applications/${id}`).expect(200)).body.data as Application;

  const addRound = (id: string, body: Record<string, unknown>) => http(app).post(`/recruitment/applications/${id}/rounds`).send(body);
  const editRound = (id: string, roundId: string, body: Record<string, unknown>) =>
    http(app).patch(`/recruitment/applications/${id}/rounds/${roundId}`).send(body);
  const setResult = (id: string, roundId: string, result: string, version: number) =>
    http(app).put(`/recruitment/applications/${id}/rounds/${roundId}/result`).send({ result, version });
  const cancelRound = (id: string, roundId: string, version: number) =>
    http(app).post(`/recruitment/applications/${id}/rounds/${roundId}/cancel`).send({ version });

  const entries = (entityId: string) => db.auditEntry.findMany({ where: { entityId }, orderBy: { seq: 'asc' } });
  const actions = async (entityId: string) => (await entries(entityId)).map((e) => e.action);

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
    who.adel = await newUser('Dr Adel', ['principal']);
    const scoped = await db.role.create({
      data: {
        key: unique('custom_e2e_rounds_kg'),
        nameEn: unique('KG recruiter'),
        nameAr: unique('مسؤول توظيف رياض'),
        permissions: {
          create: [
            { permissionKey: 'recruitment.jobs.view', scope: 'own_stage' },
            { permissionKey: 'recruitment.applications.view', scope: 'own_stage' },
            { permissionKey: 'recruitment.applications.manage', scope: 'own_stage' },
            { permissionKey: 'hr.employees.view', scope: 'all' },
          ],
        },
      },
      select: { id: true, key: true },
    });
    roles.push(scoped.id);
    who.kgRecruiter = await newUser('KG recruiter', [scoped.key], await employee(kg));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
    for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
    const ids = apps.map((a) => a.id);
    await db.recruitmentInterviewRound.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationNote.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationRating.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: { startsWith: 'recruitment.' } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.recruitmentInterviewType.deleteMany({ where: { id: { in: typeIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: { in: roles } } });
    await deleteEmployees(db, { where: { id: { in: employees } } });
    await app.close();
  });

  describe('add, edit, result, cancel — one entry each', () => {
    it('adds a Scheduled round with its type, time, place and interviewers; the entry names the type, never the place', async () => {
      clock = cairo('2027-03-02T09:00:00');
      const id = await atInterview();
      const interviewer = await employee(primary, unique('Interviewer'));
      const res = await addRound(id, {
        typeId: HR,
        scheduledAt: '2027-03-09T10:00:00+02:00',
        place: 'Room 12',
        interviewerIds: [interviewer, interviewer],
        note: 'Bring the CV.',
      }).expect(201);
      const page = res.body.data as Application;
      expect(page.rounds).toHaveLength(1);
      expect(page.rounds[0]).toMatchObject({
        number: 1,
        type: { id: HR, nameEn: 'HR' },
        scheduledAt: '2027-03-09T08:00:00.000Z',
        place: 'Room 12',
        result: 'SCHEDULED',
        note: 'Bring the CV.',
        cancelled: null,
        version: 1,
      });
      // The same person twice is one interviewer.
      expect(page.rounds[0].interviewers.map((i) => i.id)).toEqual([interviewer]);
      expect(page.actions.rounds).toBe(true);

      const [entry] = (await entries(id)).filter((e) => e.action === 'recruitment.application.round_add');
      const text = JSON.stringify(entry.changes);
      expect(text).toContain('"roundType"');
      expect(text).toContain('"HR"');
      expect(text).not.toContain('Room 12');
      expect(text).not.toContain('Bring the CV');
      expect(entry.entityLabel).toMatch(/^APP-\d{4,}$/);
    });

    it('edits only what changed (one entry); the same values again are a no-op; a stale screen gets 409 naming who', async () => {
      clock = cairo('2027-03-03T09:00:00');
      const id = await atInterview();
      const round = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-10T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      const body = { typeId: TECHNICAL, scheduledAt: '2027-03-10T11:30:00+02:00', place: 'Lab 2', interviewerIds: [], note: null, version: 1 };
      const edited = (await as(who.mona, () => editRound(id, round.id, body).expect(200))).body.data as Application;
      expect(edited.rounds[0]).toMatchObject({ type: { id: TECHNICAL }, scheduledAt: '2027-03-10T09:30:00.000Z', place: 'Lab 2', version: 2 });
      expect(edited.rounds[0].updated.by).toBe('Mona');
      const updates = () => actions(id).then((a) => a.filter((x) => x === 'recruitment.application.round_update').length);
      expect(await updates()).toBe(1);

      // A double click: the same values with the old version — nothing written, no 409.
      await editRound(id, round.id, body).expect(200);
      expect(await updates()).toBe(1);

      // A colleague's screen from before Mona's edit, with something else: 409 with her name.
      const stale = await editRound(id, round.id, { ...body, place: 'Hall', version: 1 }).expect(409);
      expect(stale.body.error).toBe(ErrorCode.INTERVIEW_ROUND_CHANGED);
      expect(stale.body.params).toMatchObject({ by: 'Mona' });
      expect((await detail(id)).rounds[0].place).toBe('Lab 2');
    });

    it('records a result, and Scheduled again undoes it; the same result twice is one entry', async () => {
      const id = await atInterview();
      const round = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-11T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      const passed = (await setResult(id, round.id, 'PASSED', 1).expect(200)).body.data as Application;
      expect(passed.rounds[0]).toMatchObject({ result: 'PASSED', version: 2 });
      await setResult(id, round.id, 'PASSED', 1).expect(200);
      expect((await actions(id)).filter((a) => a === 'recruitment.application.round_result')).toHaveLength(1);
      const undone = (await setResult(id, round.id, 'SCHEDULED', 2).expect(200)).body.data as Application;
      expect(undone.rounds[0].result).toBe('SCHEDULED');
      const last = (await entries(id)).filter((e) => e.action === 'recruitment.application.round_result').at(-1)!;
      expect(JSON.stringify(last.changes)).toContain('"PASSED"');
      expect(JSON.stringify(last.changes)).toContain('"SCHEDULED"');
    });

    it('cancel keeps the round, marked cancelled and without a number; again is a no-op; it can no longer change', async () => {
      clock = cairo('2027-03-04T12:00:00');
      const id = await atInterview();
      await addRound(id, { typeId: HR, scheduledAt: '2027-03-12T10:00:00+02:00' }).expect(201);
      const page = (await addRound(id, { typeId: TECHNICAL, scheduledAt: '2027-03-13T10:00:00+02:00' }).expect(201)).body.data as Application;
      const first = page.rounds[0];
      const after = (await as(who.hana, () => cancelRound(id, first.id, first.version).expect(200))).body.data as Application;
      expect(after.rounds.map((r) => [r.type?.id, r.number, r.cancelled?.by ?? null])).toEqual([
        [HR, null, 'Hana'],
        [TECHNICAL, 1, null],
      ]);
      expect(after.rounds[0].cancelled!.at).toBe(clock.toISOString());
      await cancelRound(id, first.id, 1).expect(200);
      expect((await actions(id)).filter((a) => a === 'recruitment.application.round_cancel')).toHaveLength(1);
      const refused = await setResult(id, first.id, 'PASSED', 2).expect(409);
      expect(refused.body.error).toBe(ErrorCode.INTERVIEW_ROUND_CANCELLED);
    });
  });

  describe('order, numbers and the list line', () => {
    it('rounds read in date order whatever order they were added; the list shows the first Scheduled one', async () => {
      const job = await openJob();
      const id = await atInterview(job);
      await addRound(id, { typeId: TECHNICAL, scheduledAt: '2027-03-20T10:00:00+02:00' }).expect(201);
      const page = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-18T10:00:00+02:00' }).expect(201)).body.data as Application;
      expect(page.rounds.map((r) => [r.number, r.type?.id])).toEqual([
        [1, HR],
        [2, TECHNICAL],
      ]);
      await setResult(id, page.rounds[0].id, 'PASSED', 1).expect(200);
      const list = (await http(app).get(`/recruitment/jobs/${job.id}/applications`).query({ limit: 10 }).expect(200)).body.data as ApplicationsPage;
      expect(list.items.find((i) => i.id === id)!.round).toEqual({
        number: 2,
        of: 2,
        type: { id: TECHNICAL, nameEn: 'Technical', nameAr: 'فنية', isActive: true },
        scheduledAt: '2027-03-20T08:00:00.000Z',
        result: 'SCHEDULED',
      });
    });

    it('at most 20 rounds: the 21st is 409 INTERVIEW_ROUNDS_FULL with the limit', async () => {
      const id = await atInterview();
      await db.recruitmentInterviewRound.createMany({
        data: Array.from({ length: RECRUITMENT_LIMITS.roundsMax }, (_, i) => ({
          applicationId: id,
          typeId: HR,
          scheduledAt: new Date(Date.UTC(2027, 3, 1 + i, 8)),
        })),
      });
      const res = await addRound(id, { typeId: HR, scheduledAt: '2027-05-01T10:00:00+02:00' }).expect(409);
      expect(res.body.error).toBe(ErrorCode.INTERVIEW_ROUNDS_FULL);
      expect(res.body.params).toEqual({ max: RECRUITMENT_LIMITS.roundsMax });
    });
  });

  describe('only at Interview; read only elsewhere', () => {
    it('before Interview: 409 APPLICATION_NOT_AT_INTERVIEW; after it the rounds stay on the page, read only, and back at Interview they change again', async () => {
      const job = await openJob();
      const early = await apply(job);
      await move(early, 'NEW', 'SHORTLISTED').expect(200);
      const res = await addRound(early, { typeId: HR, scheduledAt: '2027-03-20T10:00:00+02:00' }).expect(409);
      expect(res.body.error).toBe(ErrorCode.APPLICATION_NOT_AT_INTERVIEW);

      const id = await atInterview(job);
      const round = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-20T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      await move(id, 'INTERVIEW', 'OFFER').expect(200);
      const atOffer = await detail(id);
      expect(atOffer.rounds).toHaveLength(1);
      expect(atOffer.actions.rounds).toBe(false);
      expect(atOffer.round).toBeNull();
      expect((await setResult(id, round.id, 'PASSED', 1).expect(409)).body.error).toBe(ErrorCode.APPLICATION_NOT_AT_INTERVIEW);
      await move(id, 'OFFER', 'INTERVIEW').expect(200);
      await setResult(id, round.id, 'PASSED', 1).expect(200);
    });

    it('a type hidden in Settings: 400 LIST_ITEM_HIDDEN on a new round; a round that has it keeps it; an unknown one 400', async () => {
      const type = (await http(app).post('/recruitment/interview-types').send({ nameEn: unique('Panel'), nameAr: unique('لجنة') }).expect(201)).body
        .data as ListItem;
      typeIds.push(type.id);
      const id = await atInterview();
      const round = (await addRound(id, { typeId: type.id, scheduledAt: '2027-03-21T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      await http(app).patch(`/recruitment/interview-types/${type.id}`).send({ isActive: false }).expect(200);
      expect((await addRound(id, { typeId: type.id, scheduledAt: '2027-03-22T10:00:00+02:00' }).expect(400)).body.error).toBe(ErrorCode.LIST_ITEM_HIDDEN);
      // Editing the round's time keeps its hidden type.
      const kept = (
        await editRound(id, round.id, { typeId: type.id, scheduledAt: '2027-03-21T12:00:00+02:00', interviewerIds: [], version: 1 }).expect(200)
      ).body.data as Application;
      expect(kept.rounds[0].type).toMatchObject({ id: type.id, isActive: false });
      const unknown = await addRound(id, { typeId: '00000000-0000-4000-8000-00000000dead', scheduledAt: '2027-03-22T10:00:00+02:00' }).expect(400);
      expect(unknown.body.error).toBe(ErrorCode.FOREIGN_KEY_VIOLATION);
    });

    it('a round needs a type and a time; more than five interviewers is 400', async () => {
      const id = await atInterview();
      await addRound(id, { scheduledAt: '2027-03-21T10:00:00+02:00' }).expect(400);
      await addRound(id, { typeId: HR }).expect(400);
      const six = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
      await addRound(id, { typeId: HR, scheduledAt: '2027-03-21T10:00:00+02:00', interviewerIds: six }).expect(400);
      expect((await detail(id)).rounds).toEqual([]);
    });
  });

  describe('who may (§2)', () => {
    it('a viewer sees the rounds but cannot change them (403); an HR officer can', async () => {
      const id = await atInterview();
      const round = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-25T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      await as(who.adel, async () => {
        const seen = await detail(id);
        expect(seen.rounds).toHaveLength(1);
        await addRound(id, { typeId: HR, scheduledAt: '2027-03-26T10:00:00+02:00' }).expect(403);
        await setResult(id, round.id, 'PASSED', 1).expect(403);
      });
      await as(who.mona, () => setResult(id, round.id, 'PASSED', 1).expect(200));
    });

    // isolation: POST /recruitment/applications/:id/rounds, PATCH /recruitment/applications/:id/rounds/:roundId, PUT /recruitment/applications/:id/rounds/:roundId/result, POST /recruitment/applications/:id/rounds/:roundId/cancel
    it('a manager scoped to another stage: 404 on every round write of a Primary application; nothing written', async () => {
      const id = await atInterview(await openJob(primary));
      const round = (await addRound(id, { typeId: HR, scheduledAt: '2027-03-27T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      const before = await actions(id);
      await as(who.kgRecruiter, async () => {
        await http(app).post(`/recruitment/applications/${id}/rounds`).send({ typeId: HR, scheduledAt: '2027-03-28T10:00:00+02:00' }).expect(404);
        await http(app)
          .patch(`/recruitment/applications/${id}/rounds/${round.id}`)
          .send({ typeId: TECHNICAL, scheduledAt: '2027-03-28T10:00:00+02:00', interviewerIds: [], version: 1 })
          .expect(404);
        await http(app).put(`/recruitment/applications/${id}/rounds/${round.id}/result`).send({ result: 'PASSED', version: 1 }).expect(404);
        await http(app).post(`/recruitment/applications/${id}/rounds/${round.id}/cancel`).send({ version: 1 }).expect(404);
      });
      expect(await actions(id)).toEqual(before);
      expect((await detail(id)).rounds[0]).toMatchObject({ result: 'SCHEDULED', version: 1, cancelled: null });
    });

    it("a round of another application: 404 (the round must be the application's own)", async () => {
      const a = await atInterview();
      const b = await atInterview();
      const round = (await addRound(a, { typeId: HR, scheduledAt: '2027-03-27T10:00:00+02:00' }).expect(201)).body.data.rounds[0];
      await setResult(b, round.id, 'PASSED', 1).expect(404);
      await cancelRound(b, round.id, 1).expect(404);
    });
  });

  describe('round types (Settings → Recruitment)', () => {
    it('seeded HR, Technical, Demo lesson, Principal; add, rename, hide and move — each audited; an HR officer may read, not change', async () => {
      const list = (await http(app).get('/recruitment/interview-types').expect(200)).body.data as ListItem[];
      for (const seeded of SEEDED_INTERVIEW_TYPES) expect(list.map((t) => t.id)).toContain(seeded.id);

      const created = (await as(who.hana, () => http(app).post('/recruitment/interview-types').send({ nameEn: unique('Final'), nameAr: unique('نهائية') }).expect(201)))
        .body.data as ListItem;
      typeIds.push(created.id);
      expect(await actions(created.id)).toEqual(['recruitment.interview_type.create']);

      const renamed = (await http(app).patch(`/recruitment/interview-types/${created.id}`).send({ nameEn: `${created.nameEn} round` }).expect(200)).body
        .data as ListItem;
      expect(renamed.nameEn).toBe(`${created.nameEn} round`);

      // The new one is last: Move up swaps it with the one before; Move down at the end changes nothing.
      const all = (await http(app).get('/recruitment/interview-types').query({ includeHidden: 'true' }).expect(200)).body.data as ListItem[];
      expect(all.at(-1)!.id).toBe(created.id);
      const before = all.at(-2)!;
      const moved = (await http(app).post(`/recruitment/interview-types/${created.id}/move`).send({ direction: 'up' }).expect(200)).body.data as ListItem;
      const order = ((await http(app).get('/recruitment/interview-types').query({ includeHidden: 'true' }).expect(200)).body.data as ListItem[]).map((t) => t.id);
      expect(order.slice(-2)).toEqual([created.id, before.id]);
      expect(moved.sortOrder).toBeLessThan(order.length);
      const entriesBefore = (await actions(created.id)).length;
      await http(app).post(`/recruitment/interview-types/${before.id}/move`).send({ direction: 'down' }).expect(200);
      expect((await actions(created.id)).length).toBe(entriesBefore);

      await as(who.mona, async () => {
        await http(app).get('/recruitment/interview-types').expect(200);
        await http(app).post('/recruitment/interview-types').send({ nameEn: unique('X'), nameAr: unique('س') }).expect(403);
        await http(app).patch(`/recruitment/interview-types/${created.id}`).send({ isActive: false }).expect(403);
      });
    });
  });
});
