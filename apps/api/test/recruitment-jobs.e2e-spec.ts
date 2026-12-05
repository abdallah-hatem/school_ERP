import type { INestApplication } from '@nestjs/common';
import {
  DECISION_STAGES,
  ErrorCode,
  normalizeApplicantEmail,
  normalizeApplicantPhone,
  type ApplicationStage,
  type AuthUser,
  type Job,
  type JobsPage,
} from '@school-erp/shared';
import { DatabaseService } from '../src/database/database.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { historyMark } from './helpers/history';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Recruitment job posts (plan T2, docs/plans/2026-12-03-recruitment-plan.md) through the API: the
 * whole lifecycle, the plan's edge cases E1–E11, the job rows of the time walk, the blind scenarios
 * T2 alone satisfies, permissions and the stage scope. The service's clock (`JobsService.now`) is
 * fixed per step; instants are written in UTC with their Cairo time beside them (UTC+2 in winter).
 *
 * Applications can't be created through the API yet (intake is T4), so the suites that need them
 * insert the rows directly — the stage and the employee link are all a job's rules read.
 */

const PDF_NOTE = 'inserted by the T2 e2e until T4 intake exists';

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment jobs (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let user: AuthUser;
  let admin: string;
  let nowSpy: jest.SpyInstance;
  let mark: bigint;
  let primary: string;
  let kg: string;
  let hiddenStage: string;
  let departmentId: string;
  let jobTitleId: string;
  const users: string[] = [];
  const employees: string[] = [];
  const jobs: string[] = [];

  /** Fixes the jobs' clock at a UTC instant. */
  const at = (iso: string) => nowSpy.mockReturnValue(new Date(iso));

  async function as<T>(id: string, fn: () => Promise<T>): Promise<T> {
    user.id = id;
    try {
      return await fn();
    } finally {
      user.id = admin;
    }
  }

  const newUser = async (label: string, roleKeys: string[], employeeId: string | null = null) => {
    const id = (
      await db.user.create({
        data: {
          email: `${unique(label)}@example.test`,
          name: label,
          passwordHash: 'x',
          employeeId,
        },
        select: { id: true },
      })
    ).id;
    users.push(id);
    await giveRoles(db, id, roleKeys);
    return id;
  };

  const employee = async (stageId: string, over: Record<string, unknown> = {}) => {
    const id = (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn: unique('Recruit'),
          nameAr: unique('توظيف'),
          gender: 'FEMALE',
          dateOfBirth: '1990-01-01',
          phone: '01000000000',
          hireDate: '2015-09-01',
          stageId,
          departmentId,
          jobTitleId,
          workSystem: 'FULL_TIME',
          basicSalary: 1_000_000,
          contractStart: '2026-06-01',
          contractEnd: '2027-05-31',
          ...over,
        })
        .expect(201)
    ).body.data.id as string;
    employees.push(id);
    return id;
  };

  const draft = async (over: Record<string, unknown> = {}): Promise<Job> => {
    const job = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('مدرس رياضيات'),
          departmentId,
          stageId: primary,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline: '2027-01-14',
          descriptionEn: 'Teach maths to the primary grades.',
          questions: [
            {
              labelEn: 'Years teaching?',
              labelAr: 'سنوات التدريس؟',
              type: 'SHORT_TEXT',
              required: true,
            },
          ],
          ...over,
        })
        .expect(201)
    ).body.data as Job;
    jobs.push(job.id);
    return job;
  };

  const getJob = async (id: string) =>
    (await http(app).get(`/recruitment/jobs/${id}`).expect(200)).body.data as Job;
  /** This suite's jobs (its department), 100 a page unless `query` sets the limit. */
  const list = async (query = '') => {
    const limit = query.includes('limit=') ? '' : '&limit=100';
    return (
      await http(app)
        .get(`/recruitment/jobs?departmentId=${departmentId}${limit}${query}`)
        .expect(200)
    ).body.data as JobsPage;
  };
  const act = (id: string, action: string, body: object = {}) =>
    http(app).post(`/recruitment/jobs/${id}/${action}`).send(body);
  const entries = (entityId: string, action?: string) =>
    db.auditEntry.findMany({
      where: {
        seq: { gt: mark },
        entityType: 'recruitment_job',
        entityId,
        ...(action ? { action } : {}),
      },
      orderBy: { seq: 'asc' },
    });

  let refSeq = 0;
  /** An application row (T4's intake doesn't exist yet: see the header). */
  const application = async (
    jobId: string,
    stage: ApplicationStage = 'NEW',
    employeeId: string | null = null,
  ) => {
    const email = `${unique('applicant')}@example.test`;
    const phone = `0101${String(1_000_000 + ++refSeq).slice(-7)}`;
    return db.recruitmentApplication.create({
      data: {
        reference: unique('APP-T2'),
        jobId,
        fullName: 'Sara Ahmed',
        email,
        emailNorm: normalizeApplicantEmail(email),
        phone,
        phoneNorm: normalizeApplicantPhone(phone),
        language: 'en',
        consentAt: new Date(),
        privacyNoticeVersion: 1,
        note: PDF_NOTE,
        stage,
        decidedAt: DECISION_STAGES.includes(stage) ? new Date() : null,
        employeeId,
      },
      select: { id: true },
    });
  };

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    admin = user.id;
    db = app.get(DatabaseService);
    nowSpy = jest.spyOn(app.get(JobsService), 'now');
    at('2027-01-04T08:00:00.000Z'); // Mon 4 Jan 2027, 10:00 Cairo
    mark = await historyMark(db);
    [primary, kg, hiddenStage] = [
      (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } }))
        .id,
      (await db.stage.create({ data: { nameEn: unique('KG'), nameAr: unique('روضة') } })).id,
      (await db.stage.create({ data: { nameEn: unique('Old'), nameAr: unique('قديم') } })).id,
    ];
    const mk = async (path: string) =>
      (
        await http(app)
          .post(path)
          .send({ nameEn: unique('x'), nameAr: unique('س') })
          .expect(201)
      ).body.data.id as string;
    departmentId = await mk('/hr/departments');
    jobTitleId = await mk('/hr/job-titles');
  });

  afterAll(async () => {
    nowSpy.mockRestore();
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobs } } });
    await db.recruitmentJob.deleteMany({ where: { OR: [{ id: { in: jobs } }, { departmentId }] } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await deleteEmployees(db, { where: { id: { in: employees } } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.stage.deleteMany({ where: { id: { in: [primary, kg, hiddenStage] } } });
    await app.close();
  });

  // Each test starts on Mon 4 Jan 2027, 10:00 Cairo; a test moves the clock itself.
  beforeEach(() => at('2027-01-04T08:00:00.000Z'));

  describe('lifecycle', () => {
    it('create → edit → publish → close → reopen → archive → copy, one entry each, the job read back each time', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft();
      expect(job).toMatchObject({
        status: 'DRAFT',
        deadline: '2027-01-14',
        accepting: false,
        questionsLocked: false,
      });
      expect(job.publicId).toMatch(/^[a-z0-9]{8}$/);
      expect(job.questions).toHaveLength(1);
      expect(job.applications).toMatchObject({ total: 0, inProgress: 0, NEW: 0 });

      const edited = (
        await http(app).patch(`/recruitment/jobs/${job.id}`).send({ openings: 2 }).expect(200)
      ).body.data as Job;
      expect(edited.openings).toBe(2);

      at('2027-01-05T08:00:00.000Z');
      const open = (await act(job.id, 'publish').expect(200)).body.data as Job;
      expect(open).toMatchObject({
        status: 'OPEN',
        accepting: true,
        publishedAt: '2027-01-05T08:00:00.000Z',
        closedAt: null,
      });

      at('2027-01-06T08:00:00.000Z');
      const closed = (await act(job.id, 'close').expect(200)).body.data as Job;
      expect(closed).toMatchObject({
        status: 'CLOSED',
        closedHow: 'BY_HAND',
        closedAt: '2027-01-06T08:00:00.000Z',
        accepting: false,
      });
      expect(closed.statusChange?.at).toBe('2027-01-06T08:00:00.000Z');

      const reopened = (await act(job.id, 'reopen', { deadline: '2027-01-20' }).expect(200)).body
        .data as Job;
      expect(reopened).toMatchObject({
        status: 'OPEN',
        deadline: '2027-01-20',
        closedAt: null,
        closedHow: null,
      });

      await act(job.id, 'close').expect(200);
      const archived = (await act(job.id, 'archive').expect(200)).body.data as Job;
      expect(archived).toMatchObject({
        status: 'ARCHIVED',
        archivedAt: '2027-01-06T08:00:00.000Z',
      });

      const copy = (await act(job.id, 'copy').expect(201)).body.data as Job;
      jobs.push(copy.id);
      expect(copy).toMatchObject({
        status: 'DRAFT',
        deadline: null,
        openings: 2,
        publishedAt: null,
        closedAt: null,
      });
      expect(copy.publicId).not.toBe(job.publicId);

      expect((await entries(job.id)).map((e) => e.action)).toEqual([
        'recruitment.job.create',
        'recruitment.job.update',
        'recruitment.job.publish',
        'recruitment.job.close',
        'recruitment.job.reopen',
        'recruitment.job.close',
        'recruitment.job.archive',
      ]);
      const [copied] = await entries(copy.id, 'recruitment.job.copy');
      expect(copied).toMatchObject({ actorId: admin, entityLabel: copy.titleEn });
    });

    it('audit entries: changed fields only, the description as a fingerprint, the actor; a rolled-back change leaves none', async () => {
      const job = await draft();
      await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ descriptionEn: 'A new description of the role.', openings: 3 })
        .expect(200);
      const [update] = await entries(job.id, 'recruitment.job.update');
      const changes = update.changes as { field: string; before: unknown; after: unknown }[];
      expect(changes.map((c) => c.field).sort()).toEqual(['descriptionEn', 'openings']);
      expect(JSON.stringify(changes)).not.toContain('new description');
      expect(update.actorId).toBe(admin);
      // Refused (hidden stage): nothing changed, no entry.
      await db.stage.update({ where: { id: hiddenStage }, data: { isActive: false } });
      await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ openings: 4, stageId: hiddenStage })
        .expect(400);
      expect(await entries(job.id, 'recruitment.job.update')).toHaveLength(1);
      expect((await getJob(job.id)).openings).toBe(3);
    });

    it('delete a draft: gone, one entry; its questions go with it', async () => {
      const job = await draft();
      await http(app).delete(`/recruitment/jobs/${job.id}`).expect(200);
      await http(app).get(`/recruitment/jobs/${job.id}`).expect(404);
      expect(await db.recruitmentJobQuestion.count({ where: { jobId: job.id } })).toBe(0);
      expect((await entries(job.id)).map((e) => e.action)).toEqual([
        'recruitment.job.create',
        'recruitment.job.delete',
      ]);
    });
  });

  describe('edge cases', () => {
    it('E1 — publish with a past deadline: 400 JOB_DEADLINE_PASSED, stays Draft', async () => {
      at('2027-01-15T08:00:00.000Z');
      const job = await draft({ deadline: '2027-01-14' });
      const res = await act(job.id, 'publish').expect(400);
      expect(res.body.error).toBe(ErrorCode.JOB_DEADLINE_PASSED);
      expect((await getJob(job.id)).status).toBe('DRAFT');
    });

    it('E2 — publish with no description in either language: 400 VALIDATION_FAILED naming both', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft({ descriptionEn: null });
      const res = await act(job.id, 'publish').expect(400);
      expect(res.body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect((res.body.details as string[]).map((l) => l.split(':')[0])).toEqual([
        'descriptionEn',
        'descriptionAr',
      ]);
    });

    it('E3 — publish twice / close twice / reopen twice: the second is 200 with no change and no entry', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'close').expect(200);
      const second = (await act(job.id, 'close').expect(200)).body.data as Job;
      expect(second.status).toBe('CLOSED');
      await act(job.id, 'reopen', { deadline: null }).expect(200);
      await act(job.id, 'reopen', { deadline: null }).expect(200);
      expect((await entries(job.id)).map((e) => e.action)).toEqual([
        'recruitment.job.create',
        'recruitment.job.publish',
        'recruitment.job.close',
        'recruitment.job.reopen',
      ]);
    });

    it('E4 — reopen a deadline-closed job keeping its deadline: 400; with a new one ≥ today or none: Open', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      at('2027-01-14T22:05:00.000Z'); // Fri 15 Jan 00:05 Cairo — stands in for T3's nightly close
      const closed = (await act(job.id, 'close').expect(200)).body.data as Job;
      expect(closed).toMatchObject({ closedHow: 'DEADLINE', closedAt: '2027-01-14T21:59:59.999Z' });
      at('2027-01-20T08:00:00.000Z');
      expect((await act(job.id, 'reopen', { deadline: '2027-01-14' }).expect(400)).body.error).toBe(
        ErrorCode.JOB_DEADLINE_PASSED,
      );
      expect(
        (await act(job.id, 'reopen', { deadline: '2027-01-20' }).expect(200)).body.data.status,
      ).toBe('OPEN');
    });

    it('E5 — archive with 2 in Interview: 409 JOB_HAS_OPEN_APPLICATIONS count 2', async () => {
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'close').expect(200);
      await application(job.id, 'INTERVIEW');
      await application(job.id, 'INTERVIEW');
      await application(job.id, 'REJECTED');
      const res = await act(job.id, 'archive').expect(409);
      expect([res.body.error, res.body.params]).toEqual([
        ErrorCode.JOB_HAS_OPEN_APPLICATIONS,
        { count: 2 },
      ]);
    });

    it('E6 — a hire without an employee record: 409 count 1; then with linked hires and rejections: Archived, read-only', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'close').expect(200);
      const hire = await application(job.id, 'HIRED');
      await application(job.id, 'REJECTED');
      const res = await act(job.id, 'archive').expect(409);
      expect([res.body.error, res.body.params]).toEqual([
        ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE,
        { count: 1 },
      ]);
      expect((await getJob(job.id)).hiredWithoutEmployee).toBe(1);
      await db.recruitmentApplication.update({
        where: { id: hire.id },
        data: { employeeId: await employee(primary) },
      });
      await act(job.id, 'archive').expect(200);
      // E7 — fully read-only.
      for (const [path, body] of [
        ['reopen', { deadline: null }],
        ['publish', {}],
        ['close', {}],
      ] as const) {
        expect((await act(job.id, path, body).expect(409)).body.error).toBe(ErrorCode.JOB_ARCHIVED);
      }
      expect((await act(job.id, 'archive').expect(200)).body.data.status).toBe('ARCHIVED');
    });

    it('E7 — edit an archived job: 409 JOB_ARCHIVED', async () => {
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'close').expect(200);
      await act(job.id, 'archive').expect(200);
      const res = await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ titleEn: 'New title' })
        .expect(409);
      expect(res.body.error).toBe(ErrorCode.JOB_ARCHIVED);
    });

    it('E8 — delete an Open job / a Closed job: 409 JOB_NOT_DRAFT', async () => {
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      expect((await http(app).delete(`/recruitment/jobs/${job.id}`).expect(409)).body.error).toBe(
        ErrorCode.JOB_NOT_DRAFT,
      );
      await act(job.id, 'close').expect(200);
      expect((await http(app).delete(`/recruitment/jobs/${job.id}`).expect(409)).body.error).toBe(
        ErrorCode.JOB_NOT_DRAFT,
      );
    });

    it('E9 — add a question after the first application: 409 JOB_QUESTIONS_LOCKED; fix a label: saved', async () => {
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      await application(job.id);
      const locked = await getJob(job.id);
      expect(locked.questionsLocked).toBe(true);
      const [q] = locked.questions;
      const add = [
        {
          id: q.id,
          labelEn: q.labelEn,
          labelAr: q.labelAr,
          type: q.type,
          required: q.required,
        },
        { labelEn: 'Start in Feb?', labelAr: 'البدء في فبراير؟', type: 'YES_NO', required: false },
      ];
      const res = await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ questions: add })
        .expect(409);
      expect(res.body.error).toBe(ErrorCode.JOB_QUESTIONS_LOCKED);
      const fix = [{ ...add[0], labelEn: 'Years of teaching?' }];
      const saved = (
        await http(app).patch(`/recruitment/jobs/${job.id}`).send({ questions: fix }).expect(200)
      ).body.data as Job;
      expect(saved.questions.map((x) => [x.id, x.labelEn])).toEqual([[q.id, 'Years of teaching?']]);
    });

    it('E10b — copy an Open job with a deadline, and an Archived one: drafts with every field but the deadline, no applications', async () => {
      const job = await draft({ jobTitleId, requirementsAr: 'خبرة سنتين' });
      await act(job.id, 'publish').expect(200);
      await application(job.id);
      const fromOpen = (await act(job.id, 'copy').expect(201)).body.data as Job;
      jobs.push(fromOpen.id);
      expect(fromOpen).toMatchObject({
        status: 'DRAFT',
        titleEn: job.titleEn,
        titleAr: job.titleAr,
        department: { id: departmentId },
        stage: { id: primary },
        jobTitle: { id: jobTitleId },
        employmentType: 'FULL_TIME',
        deadline: null,
        requirementsAr: 'خبرة سنتين',
        questionsLocked: false,
      });
      expect(fromOpen.applications.total).toBe(0);
      expect(fromOpen.questions.map((q) => q.labelEn)).toEqual(job.questions.map((q) => q.labelEn));
      expect(fromOpen.questions[0].id).not.toBe(job.questions[0].id);
    });

    it('E10c — a hidden stage on a new job: 400; a job keeping a stage hidden since: saved', async () => {
      const keeper = await draft({ stageId: kg });
      await db.stage.update({ where: { id: kg }, data: { isActive: false } });
      try {
        expect(
          (
            await http(app)
              .post('/recruitment/jobs')
              .send({ titleEn: 'x', stageId: kg })
              .expect(400)
          ).body.error,
        ).toBe(ErrorCode.LIST_ITEM_HIDDEN);
        const saved = (
          await http(app).patch(`/recruitment/jobs/${keeper.id}`).send({ openings: 5 }).expect(200)
        ).body.data as Job;
        expect(saved).toMatchObject({ openings: 5, stage: { id: kg, isActive: false } });
        // A stage used by a job can't be deleted (Restrict, G-20).
        await expect(db.stage.delete({ where: { id: kg } })).rejects.toThrow();
      } finally {
        await db.stage.update({ where: { id: kg }, data: { isActive: true } });
      }
    });

    it('a stale action: 409 JOB_STATUS_CHANGED naming who changed it and when', async () => {
      at('2027-01-04T08:00:00.000Z');
      const job = await draft();
      await act(job.id, 'publish').expect(200);
      at('2027-01-06T09:30:00.000Z');
      const karim = await newUser('Karim', ['hr_officer']);
      await as(karim, () => act(job.id, 'close').expect(200));
      // The screen still showed Draft and its Publish button.
      const res = await act(job.id, 'publish').expect(409);
      expect(res.body.error).toBe(ErrorCode.JOB_STATUS_CHANGED);
      expect(res.body.params).toEqual({
        status: 'CLOSED',
        by: 'Karim',
        byKind: 'person',
        at: '2027-01-06T09:30:00.000Z',
      });
    });

    it('two closes at the same moment: one closes (one entry), the other is a 200 no-op', async () => {
      const job = await draft({ deadline: null });
      await act(job.id, 'publish').expect(200);
      const [a, b] = await Promise.all([act(job.id, 'close'), act(job.id, 'close')]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect([a.body.data.status, b.body.data.status]).toEqual(['CLOSED', 'CLOSED']);
      expect(await entries(job.id, 'recruitment.job.close')).toHaveLength(1);
    });

    it('archive an Open job past its deadline (the nightly close not run): 409 JOB_CLOSE_FIRST', async () => {
      const job = await draft({ deadline: '2027-01-14' });
      await act(job.id, 'publish').expect(200);
      at('2027-01-15T08:00:00.000Z');
      const res = await act(job.id, 'archive').expect(409);
      expect(res.body.error).toBe(ErrorCode.JOB_CLOSE_FIRST);
      expect((await getJob(job.id)).status).toBe('OPEN');
    });

    it('G-17 / G-20 — a copy leaves a stage, department or job title hidden since empty', async () => {
      const mk = async (path: string) =>
        (
          await http(app)
            .post(path)
            .send({ nameEn: unique('x'), nameAr: unique('س') })
            .expect(201)
        ).body.data.id as string;
      const [dept, title] = [await mk('/hr/departments'), await mk('/hr/job-titles')];
      const stage = (
        await db.stage.create({ data: { nameEn: unique('Gone'), nameAr: unique('زائل') } })
      ).id;
      const source = await draft({ departmentId: dept, jobTitleId: title, stageId: stage });
      await db.department.update({ where: { id: dept }, data: { isActive: false } });
      await db.jobTitle.update({ where: { id: title }, data: { isActive: false } });
      await db.stage.update({ where: { id: stage }, data: { isActive: false } });
      try {
        const copy = (await act(source.id, 'copy').expect(201)).body.data as Job;
        jobs.push(copy.id);
        expect(copy).toMatchObject({
          status: 'DRAFT',
          department: null,
          stage: null,
          jobTitle: null,
        });
        expect(copy.titleEn).toBe(source.titleEn);
        // The source keeps them (G-20).
        expect(await getJob(source.id)).toMatchObject({
          department: { id: dept, isActive: false },
          stage: { id: stage, isActive: false },
          jobTitle: { id: title, isActive: false },
        });
      } finally {
        await db.recruitmentJob.deleteMany({ where: { id: source.id } });
        await db.department.deleteMany({ where: { id: dept } });
        await db.jobTitle.deleteMany({ where: { id: title } });
        await db.stage.deleteMany({ where: { id: stage } });
      }
    });
  });

  describe('list', () => {
    it('server-paged, searched, filtered and sorted, with per-stage counts', async () => {
      at('2027-01-04T08:00:00.000Z');
      // Letters only: the search folds punctuation and digits like any text.
      const tag = `Physics${Math.random()
        .toString(36)
        .replace(/[^a-z]/g, '')
        .slice(0, 8)}`;
      const a = await draft({ titleEn: `${tag} A`, deadline: '2027-02-01' });
      const b = await draft({ titleEn: `${tag} B`, deadline: '2027-01-20', stageId: kg });
      await act(b.id, 'publish').expect(200);
      await application(b.id, 'NEW');
      await application(b.id, 'SHORTLISTED');
      await application(b.id, 'REJECTED');

      const searched = await list(`&search=${encodeURIComponent(tag)}&sort=deadline`);
      expect(searched.items.map((j) => j.id)).toEqual([b.id, a.id]);
      expect(searched.total).toBe(2);
      const [first] = searched.items;
      expect(first.applications).toMatchObject({
        NEW: 1,
        SHORTLISTED: 1,
        REJECTED: 1,
        total: 3,
        inProgress: 2,
      });

      const paged = await list(`&search=${encodeURIComponent(tag)}&sort=deadline&limit=1&page=2`);
      expect([paged.items.map((j) => j.id), paged.total, paged.page, paged.limit]).toEqual([
        [a.id],
        2,
        2,
        1,
      ]);
      expect(
        (await list(`&search=${encodeURIComponent(tag)}&status=OPEN`)).items.map((j) => j.id),
      ).toEqual([b.id]);
      expect(
        (await list(`&search=${encodeURIComponent(tag)}&stageId=${kg}`)).items.map((j) => j.id),
      ).toEqual([b.id]);
      await http(app).get('/recruitment/jobs?limit=101').expect(400);
      await http(app).get('/recruitment/jobs?sort=nope').expect(400);
    });

    it('each row says whether Publish and Archive would go through (T10: no button refuses on click)', async () => {
      at('2027-01-04T08:00:00.000Z');
      const tag = `Chem${Math.random()
        .toString(36)
        .replace(/[^a-z]/g, '')
        .slice(0, 8)}`;
      const ready = await draft({ titleEn: `${tag} ready` });
      const missing = await draft({
        titleEn: `${tag} missing`,
        titleAr: '',
        departmentId: null,
        descriptionEn: null,
      });
      const late = await draft({ titleEn: `${tag} late`, deadline: '2027-01-03' });
      const closed = await draft({ titleEn: `${tag} closed` });
      await act(closed.id, 'publish').expect(200);
      await act(closed.id, 'close').expect(200);
      await application(closed.id, 'HIRED');
      await application(closed.id, 'HIRED');

      // Not through `list` (it filters on the test department, and one draft has none).
      const page = (
        await http(app)
          .get(`/recruitment/jobs?search=${encodeURIComponent(tag)}&limit=100`)
          .expect(200)
      ).body.data as JobsPage;
      const rows = new Map(page.items.map((j) => [j.id, j]));
      const facts = (id: string) => {
        const j = rows.get(id)!;
        return [j.publishable, j.publishMissing, j.hiredWithoutEmployee];
      };
      expect(facts(ready.id)).toEqual([true, [], 0]);
      expect(facts(missing.id)).toEqual([false, ['titleAr', 'departmentId', 'description'], 0]);
      // Every field there, but the deadline has passed: not publishable, nothing missing.
      expect(facts(late.id)).toEqual([false, [], 0]);
      expect(facts(closed.id)).toEqual([false, [], 2]);
      // The job's own read says the same.
      expect((await getJob(closed.id)).hiredWithoutEmployee).toBe(2);
      expect((await getJob(missing.id)).publishMissing).toEqual(['titleAr', 'departmentId', 'description']);
    });
  });

  describe('time walk (plan → Time walk, the job rows)', () => {
    it('Maths teacher, deadline Thu 14 Jan 2027: draft → open → last minute → closed at the deadline → reopened → archived → copied', async () => {
      // Mon 4 Jan — HR creates the draft; saving twice writes one entry.
      at('2027-01-04T08:00:00.000Z');
      const job = await draft({ openings: 1 });
      await http(app).patch(`/recruitment/jobs/${job.id}`).send({ openings: 1 }).expect(200);
      expect((await getJob(job.id)).status).toBe('DRAFT');

      // Tue 5 Jan — publish; again → no-op.
      at('2027-01-05T08:00:00.000Z');
      await act(job.id, 'publish').expect(200);
      await act(job.id, 'publish').expect(200);
      expect(await getJob(job.id)).toMatchObject({
        status: 'OPEN',
        accepting: true,
        deadline: '2027-01-14',
      });

      // Sun 10 Jan — A applies; questions lock.
      at('2027-01-10T10:00:00.000Z');
      await application(job.id);
      expect((await getJob(job.id)).questionsLocked).toBe(true);

      // Thu 14 Jan 23:58 — B applies; still accepting.
      at('2027-01-14T21:58:00.000Z');
      await application(job.id);
      expect((await getJob(job.id)).accepting).toBe(true);

      // Fri 15 Jan 00:00:01 — still Open (the nightly close hasn't run) but no longer accepting, and
      // already closed at 14 Jan 23:59:59.999 (G-11).
      at('2027-01-14T22:00:01.000Z');
      expect(await getJob(job.id)).toMatchObject({
        status: 'OPEN',
        accepting: false,
        closedAt: '2027-01-14T21:59:59.999Z',
      });

      // Fri 15 Jan 00:05 — closed at the deadline (stands in for T3's job: a close after midnight keeps the day's end).
      at('2027-01-14T22:05:00.000Z');
      expect((await act(job.id, 'close').expect(200)).body.data).toMatchObject({
        status: 'CLOSED',
        closedHow: 'DEADLINE',
        closedAt: '2027-01-14T21:59:59.999Z',
      });
      // Archive refused: 2 in progress.
      expect((await act(job.id, 'archive').expect(409)).body.params).toEqual({ count: 2 });

      // Wed 20 Jan — reopen with 14 Jan → 400; with 31 Jan → Open; again → no-op.
      at('2027-01-20T08:00:00.000Z');
      await act(job.id, 'reopen', { deadline: '2027-01-14' }).expect(400);
      await act(job.id, 'reopen', { deadline: '2027-01-31' }).expect(200);
      await act(job.id, 'reopen', { deadline: '2027-01-31' }).expect(200);
      expect(await getJob(job.id)).toMatchObject({
        status: 'OPEN',
        closedAt: null,
        deadline: '2027-01-31',
      });

      // Sun 31 Jan (last day of the month) — accepting until 23:59:59.
      at('2027-01-31T21:59:59.000Z');
      expect((await getJob(job.id)).accepting).toBe(true);

      // Mon 1 Feb 00:05 — closed again at the deadline.
      at('2027-01-31T22:05:00.000Z');
      expect((await act(job.id, 'close').expect(200)).body.data.closedAt).toBe(
        '2027-01-31T21:59:59.999Z',
      );

      // 5 Feb B rejected, 15 Feb A hired: "all 1 openings filled"; archive refused, 1 hire without a record.
      const apps = await db.recruitmentApplication.findMany({
        where: { jobId: job.id },
        orderBy: { appliedAt: 'asc' },
      });
      await db.recruitmentApplication.update({
        where: { id: apps[1].id },
        data: { stage: 'REJECTED', decidedAt: new Date() },
      });
      await db.recruitmentApplication.update({
        where: { id: apps[0].id },
        data: { stage: 'HIRED', decidedAt: new Date() },
      });
      at('2027-02-15T08:00:00.000Z');
      expect((await getJob(job.id)).openingsFilled).toBe(true);
      const refused = await act(job.id, 'archive').expect(409);
      expect([refused.body.error, refused.body.params]).toEqual([
        ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE,
        { count: 1 },
      ]);

      // Mon 1 Mar — the employee exists and is linked; archive allowed; again → no-op.
      at('2027-03-01T08:00:00.000Z');
      await db.recruitmentApplication.update({
        where: { id: apps[0].id },
        data: { employeeId: await employee(primary) },
      });
      await act(job.id, 'archive').expect(200);
      await act(job.id, 'archive').expect(200);
      await http(app).patch(`/recruitment/jobs/${job.id}`).send({ openings: 2 }).expect(409);

      // Copy as new draft: no deadline, no applications.
      const copy = (await act(job.id, 'copy').expect(201)).body.data as Job;
      jobs.push(copy.id);
      expect(copy).toMatchObject({ status: 'DRAFT', deadline: null, applications: { total: 0 } });

      expect((await entries(job.id)).map((e) => e.action)).toEqual([
        'recruitment.job.create',
        'recruitment.job.publish',
        'recruitment.job.close',
        'recruitment.job.reopen',
        'recruitment.job.close',
        'recruitment.job.archive',
      ]);
    });
  });

  describe('blind scenarios', () => {
    it('S1 — job_publish_validates_fields_and_deadline', async () => {
      at('2027-01-11T08:00:00.000Z');
      const job = await draft({ titleAr: '', descriptionEn: null, deadline: '2027-01-10' });
      const first = await act(job.id, 'publish').expect(400);
      expect(first.body.error).toBe(ErrorCode.VALIDATION_FAILED);
      const fields = (first.body.details as string[]).map((l) => l.split(':')[0]);
      expect(fields).toEqual(expect.arrayContaining(['titleAr', 'descriptionEn', 'descriptionAr']));
      await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ titleAr: unique('مدرس رياضيات'), descriptionEn: 'Teach maths.' })
        .expect(200);
      expect((await act(job.id, 'publish').expect(400)).body.error).toBe(
        ErrorCode.JOB_DEADLINE_PASSED,
      );
      await http(app)
        .patch(`/recruitment/jobs/${job.id}`)
        .send({ deadline: '2027-01-11' })
        .expect(200);
      expect((await act(job.id, 'publish').expect(200)).body.data).toMatchObject({
        status: 'OPEN',
        publishedAt: '2027-01-11T08:00:00.000Z',
      });
      await act(job.id, 'publish').expect(200);
      expect(await entries(job.id, 'recruitment.job.publish')).toHaveLength(1);
      const second = await draft();
      await http(app).delete(`/recruitment/jobs/${second.id}`).expect(200);
    });

    it('S4 — reopen_closed_job_needs_a_valid_deadline', async () => {
      at('2027-06-01T08:00:00.000Z');
      const job = await draft({ deadline: '2027-06-30' });
      await act(job.id, 'publish').expect(200);
      at('2027-06-30T21:05:00.000Z'); // 1 Jul 00:05 Cairo (summer time, UTC+3)
      expect((await act(job.id, 'close').expect(200)).body.data.closedAt).toBe(
        '2027-06-30T20:59:59.999Z',
      );
      at('2027-07-05T08:00:00.000Z');
      await act(job.id, 'reopen', { deadline: '2027-06-30' }).expect(400);
      expect(
        (await act(job.id, 'reopen', { deadline: '2027-07-31' }).expect(200)).body.data.status,
      ).toBe('OPEN');
      expect(await entries(job.id, 'recruitment.job.reopen')).toHaveLength(1);
    });

    it('S6 — copy_archived_job_and_question_lock', async () => {
      at('2027-03-01T08:00:00.000Z');
      const three = [1, 2, 3].map((n) => ({
        labelEn: `Q${n}`,
        labelAr: `س${n}`,
        type: 'SHORT_TEXT',
        required: false,
      }));
      const a = await draft({ questions: three, deadline: null });
      await act(a.id, 'publish').expect(200);
      await act(a.id, 'close').expect(200);
      await act(a.id, 'archive').expect(200);
      const d = await draft({ deadline: '2027-08-31' });
      await act(d.id, 'publish').expect(200);
      await application(d.id);

      at('2027-08-02T08:00:00.000Z');
      const copyA = (await act(a.id, 'copy').expect(201)).body.data as Job;
      jobs.push(copyA.id);
      expect(copyA).toMatchObject({
        status: 'DRAFT',
        deadline: null,
        publishedAt: null,
        archivedAt: null,
      });
      expect(copyA.questions.map((q) => q.labelEn)).toEqual(['Q1', 'Q2', 'Q3']);
      expect((await getJob(a.id)).status).toBe('ARCHIVED');
      const copyD = (await act(d.id, 'copy').expect(201)).body.data as Job;
      jobs.push(copyD.id);
      expect(copyD.deadline).toBeNull();

      const [q] = (await getJob(d.id)).questions;
      const base = {
        id: q.id,
        labelEn: q.labelEn,
        labelAr: q.labelAr,
        type: q.type,
        required: q.required,
      };
      await http(app)
        .patch(`/recruitment/jobs/${d.id}`)
        .send({
          questions: [base, { labelEn: 'Q4', labelAr: 'س4', type: 'YES_NO', required: false }],
        })
        .expect(409);
      await http(app)
        .patch(`/recruitment/jobs/${d.id}`)
        .send({ questions: [{ ...base, required: !base.required }] })
        .expect(409);
      await http(app)
        .patch(`/recruitment/jobs/${d.id}`)
        .send({ questions: [{ ...base, labelEn: 'Years teaching (fixed)?' }] })
        .expect(200);
      expect(await entries(copyA.id, 'recruitment.job.copy')).toHaveLength(1);
    });
  });

  describe('permissions and scope (§2)', () => {
    let laila: string;
    let both: string;
    let nobody: string;
    let primaryJob: Job;
    let kgJob: Job;
    let noStageJob: Job;

    beforeAll(async () => {
      at('2027-01-04T08:00:00.000Z');
      laila = await newUser('Laila', ['stage_head'], await employee(primary));
      both = await newUser(
        'Huda',
        ['stage_head'],
        await employee(primary, { otherStageIds: [kg] }),
      );
      nobody = await newUser('Accountant', ['accountant']);
      primaryJob = await draft({ stageId: primary });
      kgJob = await draft({ stageId: kg });
      noStageJob = await draft({ stageId: null });
    });

    it('E10 / S23 — stage_head_sees_only_own_stage: Primary’s jobs only; KG’s and the no-stage job → 404', async () => {
      const seen = await as(laila, list);
      const ids = seen.items.map((j) => j.id);
      expect(ids).toContain(primaryJob.id);
      expect(ids).not.toContain(kgJob.id);
      expect(ids).not.toContain(noStageJob.id);
      expect(seen.items.every((j) => j.stage?.id === primary)).toBe(true);
      await as(laila, async () => {
        expect((await http(app).get(`/recruitment/jobs/${kgJob.id}`).expect(404)).body.error).toBe(
          ErrorCode.JOB_NOT_FOUND,
        );
        await http(app).get(`/recruitment/jobs/${noStageJob.id}`).expect(404);
        await http(app).get(`/recruitment/jobs/${primaryJob.id}`).expect(200);
        // No manage key: the guard refuses.
        await act(primaryJob.id, 'publish').expect(403);
      });
    });

    it('G-21 — a stage head who also teaches in KG sees Primary’s and KG’s jobs, not the no-stage one', async () => {
      const ids = (await as(both, list)).items.map((j) => j.id);
      expect(ids).toEqual(expect.arrayContaining([primaryJob.id, kgJob.id]));
      expect(ids).not.toContain(noStageJob.id);
      await as(both, () => http(app).get(`/recruitment/jobs/${kgJob.id}`).expect(200));
    });

    it('E11 — a job moved KG → Primary: visibility follows the new stage', async () => {
      const moved = await draft({ stageId: kg });
      await as(laila, () => http(app).get(`/recruitment/jobs/${moved.id}`).expect(404));
      await http(app).patch(`/recruitment/jobs/${moved.id}`).send({ stageId: primary }).expect(200);
      await as(laila, () => http(app).get(`/recruitment/jobs/${moved.id}`).expect(200));
    });

    it('a stage-scoped manager can’t move a job’s stage out of their reach', async () => {
      const role = await db.role.create({
        data: {
          key: unique('primary_recruiter'),
          nameEn: unique('Primary recruiter'),
          nameAr: unique('موظف توظيف'),
          permissions: {
            create: [
              { permissionKey: 'recruitment.jobs.view', scope: 'own_stage' },
              { permissionKey: 'recruitment.jobs.manage', scope: 'own_stage' },
            ],
          },
        },
      });
      try {
        const recruiter = await newUser('Recruiter', [], await employee(primary));
        await db.userRoleAssignment.create({ data: { userId: recruiter, roleId: role.id } });
        const job = await draft({ stageId: primary });
        await as(recruiter, async () => {
          await http(app).patch(`/recruitment/jobs/${job.id}`).send({ openings: 2 }).expect(200);
          expect(
            (await http(app).patch(`/recruitment/jobs/${job.id}`).send({ stageId: kg }).expect(404))
              .body.error,
          ).toBe(ErrorCode.JOB_NOT_FOUND);
          await http(app).patch(`/recruitment/jobs/${job.id}`).send({ stageId: null }).expect(404);
          await http(app).get(`/recruitment/jobs/${kgJob.id}`).expect(404);
        });
        expect(await getJob(job.id)).toMatchObject({ stage: { id: primary }, openings: 2 });
      } finally {
        await db.userRoleAssignment.deleteMany({ where: { roleId: role.id } });
        await db.role.delete({ where: { id: role.id } });
      }
    });

    // isolation: GET /recruitment/jobs, POST /recruitment/jobs, GET /recruitment/jobs/:id, PATCH /recruitment/jobs/:id, DELETE /recruitment/jobs/:id, POST /recruitment/jobs/:id/copy, POST /recruitment/jobs/:id/publish, POST /recruitment/jobs/:id/close, POST /recruitment/jobs/:id/reopen, POST /recruitment/jobs/:id/archive
    it('S17 — a Primary-scoped manager reaches none of KG’s job by its id (404, like a missing job), nor creates one in KG; nothing changes', async () => {
      const role = await db.role.create({
        data: {
          key: unique('primary_job_manager'),
          nameEn: unique('Primary job manager'),
          nameAr: unique('مدير وظائف'),
          permissions: {
            create: [
              { permissionKey: 'recruitment.jobs.view', scope: 'own_stage' },
              { permissionKey: 'recruitment.jobs.manage', scope: 'own_stage' },
            ],
          },
        },
      });
      try {
        const manager = await newUser('Job manager', [], await employee(primary));
        await db.userRoleAssignment.create({ data: { userId: manager, roleId: role.id } });
        const before = await getJob(kgJob.id);
        const jobsBefore = await db.recruitmentJob.count();
        await as(manager, async () => {
          // Positive control: the same manager reaches their own stage's job, so each 404 below is
          // the row hidden by the service, not a role that never got past the guard.
          await http(app).get(`/recruitment/jobs/${primaryJob.id}`).expect(200);
          await http(app).get(`/recruitment/jobs/${kgJob.id}`).expect(404);
          await http(app).patch(`/recruitment/jobs/${kgJob.id}`).send({ openings: 3 }).expect(404);
          await http(app).delete(`/recruitment/jobs/${kgJob.id}`).expect(404);
          await http(app).post(`/recruitment/jobs/${kgJob.id}/copy`).send({}).expect(404);
          await http(app).post(`/recruitment/jobs/${kgJob.id}/publish`).send({}).expect(404);
          await http(app).post(`/recruitment/jobs/${kgJob.id}/close`).send({}).expect(404);
          await http(app).post(`/recruitment/jobs/${kgJob.id}/reopen`).send({ deadline: null }).expect(404);
          await http(app).post(`/recruitment/jobs/${kgJob.id}/archive`).send({}).expect(404);
          // A list filtered to KG: none of KG's jobs.
          const kgList = (await http(app).get('/recruitment/jobs').query({ stageId: kg, limit: 100 }).expect(200)).body.data as { items: Job[] };
          expect(kgList.items.map((j) => j.id)).not.toContain(kgJob.id);
          // A new job in KG: out of reach, like moving one there.
          await http(app)
            .post('/recruitment/jobs')
            .send({ titleEn: unique('KG teacher'), titleAr: unique('معلم'), departmentId, stageId: kg, employmentType: 'FULL_TIME', openings: 1, deadline: '2027-01-14', descriptionEn: 'Teach.' })
            .expect(404);
        });
        expect(await getJob(kgJob.id)).toEqual(before);
        expect(await db.recruitmentJob.count()).toBe(jobsBefore);
      } finally {
        await db.userRoleAssignment.deleteMany({ where: { roleId: role.id } });
        await db.role.delete({ where: { id: role.id } });
      }
    });

    it('G-19 — no recruitment permission at all: the guard’s 403 on every endpoint', async () => {
      await as(nobody, async () => {
        await http(app).get('/recruitment/jobs').expect(403);
        await http(app).get(`/recruitment/jobs/${primaryJob.id}`).expect(403);
        await http(app).post('/recruitment/jobs').send({}).expect(403);
        await act(primaryJob.id, 'copy').expect(403);
      });
    });
  });
});
