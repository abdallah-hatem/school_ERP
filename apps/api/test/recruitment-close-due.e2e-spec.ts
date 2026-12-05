import type { INestApplication } from '@nestjs/common';
import {
  ApplicationStage,
  applicationReference,
  JobClosedHow,
  JobStatus,
  type AuthUser,
} from '@school-erp/shared';
import { JobRunner } from '../src/core/jobs';
import { DatabaseService } from '../src/database/database.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import {
  JobsCloseDueJob,
  RECRUITMENT_CLOSE_DUE_JOB,
} from '../src/modules/recruitment/jobs/jobs-close-due.job';
import { JOB_CLOSED_AT_DEADLINE } from '../src/modules/recruitment/jobs/jobs.pure';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { outboxIdle } from './helpers/events';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * The nightly deadline close (plan T3; scenarios 3, 4 and the time walk 35; edge cases E12–E14),
 * run through `JobRunner.run('recruitment.jobs.close_due')` with the job's clock fixed. Jobs are made
 * and published through the API (deadlines in 2027, after today); applications are rows, as the
 * intake service (T4) will store them — it isn't built yet. Every check is about this suite's jobs:
 * a run also closes any other Open job in the database whose deadline has passed by then.
 */

const DECIDED: ApplicationStage[] = [
  ApplicationStage.HIRED,
  ApplicationStage.REJECTED,
  ApplicationStage.WITHDRAWN,
];

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment — recruitment.jobs.close_due (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let user: AuthUser;
  let closeJob: JobsCloseDueJob;
  let primary: string;
  let kg: string;
  let departmentId: string;
  let jobTitleId: string;
  let officer: string;
  let outsider: string;
  let primaryManager: string;
  let kgManager: string;
  let roleId: string;
  const employees: string[] = [];
  const users: string[] = [];
  const jobs: string[] = [];
  let reference = 7_000_000 + Math.floor(Math.random() * 1_000_000);

  /** Runs the job as if it were `iso` (UTC), e.g. 00:05 Cairo. */
  const runAt = (iso: string) => {
    jest.spyOn(closeJob, 'now').mockReturnValue(new Date(iso));
    return app.get(JobRunner).run(RECRUITMENT_CLOSE_DUE_JOB);
  };

  const newUser = async (label: string, roleKeys: string[], employeeId: string | null = null) => {
    const id = (
      await db.user.create({
        data: { email: `${unique(label)}@example.test`, name: label, passwordHash: 'x', employeeId },
        select: { id: true },
      })
    ).id;
    users.push(id);
    if (roleKeys.length) await giveRoles(db, id, roleKeys);
    return id;
  };

  /** A published job (Primary by default) with this deadline. */
  const openJob = async (deadline: string | null, over: Record<string, unknown> = {}) => {
    const id = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('مدرس رياضيات'),
          departmentId,
          stageId: primary,
          jobTitleId,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline,
          descriptionEn: 'Teach maths to Primary.',
          ...over,
        })
        .expect(201)
    ).body.data.id as string;
    jobs.push(id);
    await http(app).post(`/recruitment/jobs/${id}/publish`).expect(200);
    return id;
  };

  /** Applications in these stages, stored as intake stores them. */
  const applications = async (jobId: string, stages: ApplicationStage[]) => {
    for (const stage of stages) {
      const n = ++reference;
      await db.recruitmentApplication.create({
        data: {
          reference: applicationReference(n),
          jobId,
          fullName: `Applicant ${n}`,
          email: `applicant-${n}@example.test`,
          emailNorm: `applicant-${n}@example.test`,
          phone: `0100${String(n).padStart(7, '0')}`,
          phoneNorm: `+20100${String(n).padStart(7, '0')}`,
          language: 'en',
          consentAt: new Date(),
          privacyNoticeVersion: 1,
          stage,
          // A decision always has its date (the retention clock, G-8).
          decidedAt: DECIDED.includes(stage) ? new Date() : null,
        },
      });
    }
  };

  const jobRow = (id: string) => db.recruitmentJob.findUniqueOrThrow({ where: { id } });
  const closeEntries = (id: string) =>
    db.auditEntry.findMany({ where: { entityId: id, action: 'recruitment.job.close' } });
  const items = (jobId: string, recipientId?: string) =>
    db.notificationItem.findMany({
      where: { type: JOB_CLOSED_AT_DEADLINE, entityId: jobId, ...(recipientId ? { recipientId } : {}) },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    closeJob = app.get(JobsCloseDueJob);
    [primary, kg] = [
      (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id,
      (await db.stage.create({ data: { nameEn: unique('KG'), nameAr: unique('رياض أطفال') } })).id,
    ];
    const mk = async (path: string) =>
      (await http(app).post(path).send({ nameEn: unique('x'), nameAr: unique('س') }).expect(201)).body
        .data.id as string;
    departmentId = await mk('/hr/departments');
    jobTitleId = await mk('/hr/job-titles');

    officer = await newUser('Recruitment officer', ['hr_officer']);
    outsider = await newUser('No recruitment keys', []);
    // A custom role managing the jobs of its own stage only: scoped recipients, checked by the
    // `recruitment_job` scope resolver (T4) — the job's stage against the linked employee's stages.
    const role = await db.role.create({
      data: {
        key: unique('custom_e2e_close_due'),
        nameEn: unique('Stage recruiter'),
        nameAr: unique('مسؤول توظيف المرحلة'),
        permissions: {
          create: [
            { permissionKey: 'recruitment.jobs.view', scope: 'own_stage' },
            { permissionKey: 'recruitment.jobs.manage', scope: 'own_stage' },
          ],
        },
      },
      select: { id: true, key: true },
    });
    roleId = role.id;
    const employeeIn = async (stageId: string) => {
      const id = (
        await http(app)
          .post('/hr/employees')
          .send({
            nameEn: unique('Stage head'),
            nameAr: unique('رئيس المرحلة'),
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
            contractEnd: '2031-05-31',
          })
          .expect(201)
      ).body.data.id as string;
      employees.push(id);
      return id;
    };
    primaryManager = await newUser('Primary recruiter', [role.key], await employeeIn(primary));
    kgManager = await newUser('KG recruiter', [role.key], await employeeIn(kg));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await db.notification.deleteMany({
      where: { items: { some: { type: JOB_CLOSED_AT_DEADLINE, entityId: { in: jobs } } } },
    });
    await outboxIdle(app);
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobs } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobs } } });
    await db.notification.deleteMany({ where: { recipientId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: roleId } });
    await deleteEmployees(db, { where: { id: { in: employees } } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.stage.deleteMany({ where: { id: { in: [primary, kg] } } });
    await app.close();
  });

  it('is a scheduled job at 00:05 school time, under its advisory lock', () => {
    const registered = app
      .get(JobRunner)
      .list()
      .find((j) => j.definition.name === RECRUITMENT_CLOSE_DUE_JOB);
    expect(registered?.definition.cron).toBe('5 0 * * *');
    expect(registered?.definition.lock).not.toBe(false);
  });

  it('E12 / S3 — the 00:05 run: deadline 14 Jan closes 15 Jan at 00:05, closed at 14 Jan 23:59:59.999 Cairo, one System entry, everyone managing the job told how many are still in progress', async () => {
    const a = await openJob('2027-01-14');
    const noDeadline = await openJob(null);
    const dueToday = await openJob('2027-01-15');
    // 4 in progress (New through Offer, G-16); a rejected and a hired one don't count.
    await applications(a, [
      ApplicationStage.NEW,
      ApplicationStage.NEW,
      ApplicationStage.INTERVIEW,
      ApplicationStage.OFFER,
      ApplicationStage.REJECTED,
      ApplicationStage.HIRED,
    ]);

    // 14 Jan 23:59 Cairo: still its last day — nothing closes.
    await runAt('2027-01-14T21:59:00Z');
    expect((await jobRow(a)).status).toBe(JobStatus.OPEN);

    expect(await runAt('2027-01-14T22:05:00Z')).toBe('success'); // 15 Jan 00:05 Cairo (UTC+2)
    const row = await jobRow(a);
    expect(row.status).toBe(JobStatus.CLOSED);
    expect(row.closedHow).toBe(JobClosedHow.DEADLINE);
    expect(row.closedAt?.toISOString()).toBe('2027-01-14T21:59:59.999Z');
    expect(row.statusChangedById).toBeNull();

    const entries = await closeEntries(a);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorKind: 'user', actorId: null, actorName: null });
    expect(entries[0].changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'status', before: JobStatus.OPEN, after: JobStatus.CLOSED }),
        expect.objectContaining({ field: 'closedHow', before: null, after: JobClosedHow.DEADLINE }),
      ]),
    );

    // Told: the HR manager (test user) and officer (all); not someone without the key.
    const told = await items(a);
    expect(told.map((i) => i.recipientId)).toEqual(expect.arrayContaining([user.id, officer]));
    expect(told.map((i) => i.recipientId)).not.toContain(outsider);
    for (const item of told) {
      expect(item.params).toEqual({ job: { en: row.titleEn, ar: row.titleAr }, count: 4 });
      expect(item.dedupeKey).toBe(`job_closed:${a}:2027-01-14T21:59:59.999Z`);
      expect(JSON.stringify(item.params)).not.toContain('Applicant');
    }

    // The detail shows it closed at the deadline day's end.
    const detail = (await http(app).get(`/recruitment/jobs/${a}`).expect(200)).body.data;
    expect(detail).toMatchObject({ status: JobStatus.CLOSED, closedHow: JobClosedHow.DEADLINE });
    expect(detail.closedAt).toBe('2027-01-14T21:59:59.999Z');

    // No deadline, and a deadline of today: untouched.
    expect((await jobRow(noDeadline)).status).toBe(JobStatus.OPEN);
    expect((await jobRow(dueToday)).status).toBe(JobStatus.OPEN);

    // Second run the same night: nothing due — no second entry, no second item.
    expect(await runAt('2027-01-14T22:35:00Z')).toBe('success');
    expect(await closeEntries(a)).toHaveLength(1);
    expect(await items(a)).toHaveLength(told.length);
  });

  it('a stage-scoped manager is told about their own stage’s job (Primary), the KG one isn’t, and the run succeeds', async () => {
    const a = await openJob('2027-02-17'); // Primary
    await applications(a, [ApplicationStage.NEW]);
    expect(await runAt('2027-02-17T22:05:00Z')).toBe('success'); // 18 Feb 00:05 Cairo
    expect(await items(a, primaryManager)).toHaveLength(1);
    expect(await items(a, kgManager)).toHaveLength(0);
    // …and the KG manager is told about a KG job.
    const kgJob = await openJob('2027-02-24', { stageId: kg });
    expect(await runAt('2027-02-24T22:05:00Z')).toBe('success');
    expect(await items(kgJob, kgManager)).toHaveLength(1);
    expect(await items(kgJob, primaryManager)).toHaveLength(0);
  });

  it('S3 — summer time: deadline 30 Jun 2027 is accepted until 23:59 Cairo (UTC+3) and closes at 00:05, closed at 30 Jun 23:59:59.999 Cairo', async () => {
    const a = await openJob('2027-06-30');
    // 30 Jun 23:59 Cairo = 20:59 UTC: still its last day.
    await runAt('2027-06-30T20:59:00Z');
    expect((await jobRow(a)).status).toBe(JobStatus.OPEN);
    // 1 Jul 00:05 Cairo = 30 Jun 21:05 UTC.
    await runAt('2027-06-30T21:05:00Z');
    const row = await jobRow(a);
    expect(row).toMatchObject({ status: JobStatus.CLOSED, closedHow: JobClosedHow.DEADLINE });
    expect(row.closedAt?.toISOString()).toBe('2027-06-30T20:59:59.999Z');
  });

  it('E13 — the runs of 11 and 12 Mar were missed (server down): the 13 Mar run catches up, closed at the deadline day’s end, one entry, one notification each', async () => {
    const a = await openJob('2027-03-10');
    await applications(a, [ApplicationStage.SHORTLISTED]);
    expect(await runAt('2027-03-12T22:05:00Z')).toBe('success'); // 13 Mar 00:05 Cairo
    const row = await jobRow(a);
    expect(row).toMatchObject({ status: JobStatus.CLOSED, closedHow: JobClosedHow.DEADLINE });
    expect(row.closedAt?.toISOString()).toBe('2027-03-10T21:59:59.999Z');
    expect(await closeEntries(a)).toHaveLength(1);
    expect(await items(a, user.id)).toHaveLength(1);
    expect((await items(a, user.id))[0].params).toMatchObject({ count: 1 });

    // The next night's run: nothing more.
    await runAt('2027-03-13T22:05:00Z');
    expect(await closeEntries(a)).toHaveLength(1);
    expect(await items(a, user.id)).toHaveLength(1);
  });

  it('E14 — a job closed by hand before its deadline is not touched: no entry by the System, no notification', async () => {
    const a = await openJob('2027-04-14');
    await http(app).post(`/recruitment/jobs/${a}/close`).expect(200);
    const before = await jobRow(a);
    await runAt('2027-04-14T22:05:00Z');
    const after = await jobRow(a);
    expect(after).toMatchObject({ status: JobStatus.CLOSED, closedHow: JobClosedHow.BY_HAND });
    expect(after.closedAt).toEqual(before.closedAt);
    const entries = await closeEntries(a);
    expect(entries).toHaveLength(1);
    expect(entries[0].actorId).toBe(user.id);
    expect(await items(a)).toHaveLength(0);
  });

  it('T3 (lead, 2026-12-03) — closed by hand after the deadline, before the 00:05 run: closed at the deadline, the other managers told with the same key, the closer not; the run then adds nothing', async () => {
    const a = await openJob('2027-07-20');
    await applications(a, [ApplicationStage.NEW, ApplicationStage.NEW]);
    // 21 Jul 00:02 Cairo (UTC+3): past the deadline, the nightly run not yet.
    const clock = jest
      .spyOn(app.get(JobsService), 'now')
      .mockReturnValue(new Date('2027-07-20T21:02:00Z'));
    await http(app).post(`/recruitment/jobs/${a}/close`).expect(200);
    clock.mockRestore();
    const row = await jobRow(a);
    expect(row).toMatchObject({ status: JobStatus.CLOSED, closedHow: JobClosedHow.DEADLINE });
    expect(row.closedAt?.toISOString()).toBe('2027-07-20T20:59:59.999Z');

    const told = await items(a);
    expect(told.map((i) => i.recipientId)).toContain(officer);
    expect(told.map((i) => i.recipientId)).not.toContain(user.id); // who closed it
    for (const item of told) {
      expect(item.dedupeKey).toBe(`job_closed:${a}:2027-07-20T20:59:59.999Z`);
      expect(item.params).toMatchObject({ count: 2 });
    }

    await runAt('2027-07-20T21:05:00Z');
    expect(await items(a)).toHaveLength(told.length);
    const entries = await closeEntries(a);
    expect(entries).toHaveLength(1);
    expect(entries[0].actorId).toBe(user.id);
  });

  it('G-16 — zero applications in progress: the notification carries count 0 (the title alone)', async () => {
    const a = await openJob('2027-05-12');
    await applications(a, [ApplicationStage.REJECTED, ApplicationStage.WITHDRAWN]);
    await runAt('2027-05-12T21:05:00Z'); // 13 May 00:05 Cairo (summer)
    const told = await items(a, user.id);
    expect(told).toHaveLength(1);
    expect(told[0].params).toMatchObject({ count: 0 });
    // The bell's list carries the job's title and the zero; the screen shows the title alone.
    const { titleEn } = await jobRow(a);
    const page = (await http(app).get('/notifications').query({ limit: 50 }).expect(200)).body;
    expect(JSON.stringify(page)).toContain(titleEn);
  });

  it('S4 — reopening resolves the closed-at-deadline notification, for everyone told; a later deadline close tells them again', async () => {
    const a = await openJob('2027-06-02');
    await runAt('2027-06-02T21:05:00Z'); // 3 Jun 00:05 Cairo
    expect((await items(a)).every((i) => i.resolvedAt === null)).toBe(true);
    // HR acts on 5 Jun 2027 (the service's clock).
    const clock = jest.spyOn(app.get(JobsService), 'now').mockReturnValue(new Date('2027-06-05T07:00:00Z'));

    // Keeping the passed deadline is refused, and resolves nothing.
    await http(app).post(`/recruitment/jobs/${a}/reopen`).send({ deadline: '2027-06-02' }).expect(400);
    expect((await items(a)).every((i) => i.resolvedAt === null)).toBe(true);

    await http(app).post(`/recruitment/jobs/${a}/reopen`).send({ deadline: '2027-08-31' }).expect(200);
    const resolved = await items(a);
    expect(resolved.length).toBeGreaterThanOrEqual(2);
    for (const item of resolved) {
      expect(item.resolvedAt).not.toBeNull();
      expect(item.resolution).toBe('done');
    }
    clock.mockRestore();

    // Closed again at the new deadline: a new item (its own closed at), open.
    await runAt('2027-08-31T21:05:00Z'); // 1 Sep 00:05 Cairo
    const mine = await items(a, user.id);
    expect(mine).toHaveLength(2);
    expect(mine[1]).toMatchObject({ resolvedAt: null, dedupeKey: `job_closed:${a}:2027-08-31T20:59:59.999Z` });
  });

  it('archiving resolves the closed-at-deadline notification', async () => {
    const a = await openJob('2027-09-15');
    await runAt('2027-09-15T21:05:00Z');
    expect(await items(a, user.id)).toHaveLength(1);
    await http(app).post(`/recruitment/jobs/${a}/archive`).expect(200);
    const [item] = await items(a, user.id);
    expect(item.resolvedAt).not.toBeNull();
    expect(item.resolution).toBe('done');
  });
});
