import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorCode,
  JobQuestionType,
  type Application,
  type ApplicationsPage,
  type AuthUser,
  type EmployeeDraft,
  type Job,
  type JobsPage,
} from '@school-erp/shared';
import { FileFolders, FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeService } from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { WebsiteApiService } from '../src/modules/recruitment/website-api/services/website-api.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * A job's other stages ("Also teaches in", owner 2026-12-05; plan
 * docs/plans/2026-12-05-job-other-stages.md) through the real endpoints and the database: a stage
 * head sees a job, its applications, CVs, History and notifications when the job's main stage **or
 * any of its other stages** is theirs, and nothing of it otherwise. "Now" is fixed on Cairo dates in
 * 2027 (`JobsService.now`).
 *
 * Cast: the test user (whole school) posts the jobs. Kamal heads KG; Sami heads Secondary; Rana heads
 * Secondary and also teaches in KG; Nadia and Omar may manage applications of their own stages (KG,
 * Secondary). Kamal and Sami also read the activity log, to show the History follows the stages.
 */

const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
const cairo = (iso: string) => new Date(`${iso}+02:00`);

let phoneSeq = 0;
const nextPhone = () => `0103${String(Date.now() % 10_000).padStart(4, '0')}${String(phoneSeq++ % 1000).padStart(3, '0')}`;

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment — a job’s other stages (e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let intake: ApplicationIntakeService;
  let files: FileStorageService;
  let notice: number;
  let clock = cairo('2027-04-01T09:00:00');
  let primary: string;
  let kg: string;
  let secondary: string;
  let departmentId: string;
  let jobTitleId: string;
  const users: string[] = [];
  const roles: string[] = [];
  const employees: string[] = [];
  const jobIds: string[] = [];
  /** Every stage newStage made, deleted in afterAll. */
  const stageIds: string[] = [];
  const who = { kamal: '', sami: '', rana: '', nadia: '', omar: '', nour: '' };
  let ranaEmployee = '';
  /** The "no stage" entry (the seed's, or one made here when the database has none). */
  let noStage = '';
  let madeNoStage = false;

  async function as<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const me = user.id;
    user.id = id;
    try {
      return await fn();
    } finally {
      user.id = me;
    }
  }

  const customRole = async (scope: 'all' | 'own_stage', ...keys: string[]) => {
    const role = await db.role.create({
      data: {
        key: unique('custom_e2e_job_stages'),
        nameEn: unique('Job stages role'),
        nameAr: unique('دور'),
        permissions: { create: keys.map((permissionKey) => ({ permissionKey, scope })) },
      },
      select: { id: true, key: true },
    });
    roles.push(role.id);
    return role.key;
  };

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

  const employee = async (stageId: string, otherStageIds: string[] = []) => {
    const id = (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn: unique('Staff'),
          nameAr: unique('موظف'),
          gender: 'FEMALE',
          dateOfBirth: '1990-01-01',
          phone: nextPhone(),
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

  const newStage = async (en: string, ar: string) => {
    const { id } = await db.stage.create({ data: { nameEn: unique(en), nameAr: unique(ar) } });
    stageIds.push(id);
    return id;
  };

  /** A job on `stageId` with `otherStageIds`, created and (by default) published, by the test user. */
  const postJob = async (stageId: string | null, otherStageIds: string[], publish = true): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Art teacher'),
          titleAr: unique('معلم فنون'),
          departmentId,
          stageId,
          otherStageIds,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline: '2027-12-31',
          descriptionEn: 'Teach art.',
          questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    if (!publish) return created;
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  /** One application through the real intake (the website's path); returns its id and CV link. */
  const apply = async (job: Job): Promise<{ id: string; cvUrl: string }> => {
    const email = `${unique('applicant')}@mail.test`;
    await intake.submit({
      publicId: job.publicId,
      application: {
        fullName: 'Nour Hassan',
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
    const row = await db.recruitmentApplication.findFirstOrThrow({
      where: { jobId: job.id, emailNorm: email.toLowerCase() },
      select: { id: true, cvUrl: true },
    });
    return { id: row.id, cvUrl: row.cvUrl! };
  };

  /** Opens a CV the way `GET /files/recruitment-cvs/:name` does after the session check — as `userId`. */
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

  const list = async (query: Record<string, string | number>) =>
    ((await http(app).get('/recruitment/jobs').query({ limit: 50, ...query }).expect(200)).body.data as JobsPage).items;
  const listIds = async (query: Record<string, string | number>) => (await list(query)).map((j) => j.id);

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    intake = app.get(ApplicationIntakeService);
    files = app.get(FileStorageService);
    jest.spyOn(app.get(JobsService), 'now').mockImplementation(() => clock);
    notice = (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];

    primary = await newStage('Primary', 'ابتدائي');
    kg = await newStage('KG', 'رياض أطفال');
    secondary = await newStage('Secondary', 'ثانوي');
    departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('D'), nameAr: unique('ق') }).expect(201)).body.data.id;
    jobTitleId = (
      await http(app).post('/hr/job-titles').send({ nameEn: unique('Teacher'), nameAr: unique('معلم'), managesPeople: false }).expect(201)
    ).body.data.id;

    const auditReader = await customRole('all', 'core.audit.view');
    const manageStage = await customRole('own_stage', 'recruitment.applications.manage', 'recruitment.applications.view', 'recruitment.jobs.view');
    who.kamal = await newUser('Kamal', ['stage_head', auditReader], await employee(kg));
    who.sami = await newUser('Sami', ['stage_head', auditReader], await employee(secondary));
    ranaEmployee = await employee(secondary, [kg]);
    who.rana = await newUser('Rana', ['stage_head'], ranaEmployee);
    who.nadia = await newUser('Nadia', [manageStage], await employee(kg));
    who.omar = await newUser('Omar', [manageStage], await employee(secondary));
    const seeded = await db.stage.findFirst({ where: { isNoStage: true }, select: { id: true } });
    if (seeded) noStage = seeded.id;
    else {
      noStage = (await db.stage.create({ data: { nameEn: unique('No stage'), nameAr: unique('بلا مرحلة'), isNoStage: true } })).id;
      madeNoStage = true;
    }
    // Nour heads "the stage" of the staff with no stage: the entry gives her no stage reach (E9).
    who.nour = await newUser('Nour', ['stage_head'], await employee(noStage));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
    for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
    const ids = apps.map((a) => a.id);
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: { startsWith: 'recruitment.' } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: { in: roles } } });
    await deleteEmployees(db, { where: { id: { in: employees } } });
    if (madeNoStage) await db.stage.delete({ where: { id: noStage } });
    // The structure this file made, once nothing points at it.
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.stage.deleteMany({ where: { id: { in: stageIds } } });
    await app.close();
  });

  it('a job saves its other stages, in stage order with both names, and its create entry names them', async () => {
    const job = await postJob(primary, [kg, secondary]);
    expect(job.stage?.id).toBe(primary);
    expect(job.otherStages.map((s) => s.id).sort()).toEqual([kg, secondary].sort());
    expect(job.otherStages[0]).toEqual(expect.objectContaining({ nameEn: expect.any(String), nameAr: expect.any(String), isActive: true }));
    const created = await db.auditEntry.findFirstOrThrow({ where: { entityId: job.id, action: 'recruitment.job.create' } });
    const kgRow = await db.stage.findUniqueOrThrow({ where: { id: kg } });
    expect(JSON.stringify(created.changes)).toContain(kgRow.nameAr);
    expect(JSON.stringify(created.changes)).toContain('otherStageIds');
  });

  it('E1 — the main stage among its other stages, or one twice: 400 INVALID_OTHER_STAGES, nothing saved', async () => {
    for (const otherStageIds of [[primary], [kg, kg]]) {
      const titleEn = unique('Refused');
      const res = await http(app).post('/recruitment/jobs').send({ titleEn, stageId: primary, otherStageIds }).expect(400);
      expect(res.body.error).toBe(ErrorCode.INVALID_OTHER_STAGES);
      expect(await db.recruitmentJob.count({ where: { titleEn } })).toBe(0);
    }
  });

  it('E7, E8 — a head of an other stage sees the job; a head of an unrelated stage gets 404 and no list row', async () => {
    const job = await postJob(primary, [kg]);
    await as(who.kamal, async () => {
      const seen = (await http(app).get(`/recruitment/jobs/${job.id}`).expect(200)).body.data as Job;
      expect(seen.otherStages.map((s) => s.id)).toEqual([kg]);
      expect(await listIds({ search: job.titleEn })).toEqual([job.id]);
    });
    await as(who.sami, async () => {
      const res = await http(app).get(`/recruitment/jobs/${job.id}`).expect(404);
      expect(res.body.error).toBe(ErrorCode.JOB_NOT_FOUND);
      expect(await listIds({ search: job.titleEn })).toEqual([]);
    });
  });

  it('E12 — the stage filter matches the main or an other stage, in SQL', async () => {
    const job = await postJob(primary, [kg]);
    expect(await listIds({ search: job.titleEn, stageId: primary })).toEqual([job.id]);
    expect(await listIds({ search: job.titleEn, stageId: kg })).toEqual([job.id]);
    expect(await listIds({ search: job.titleEn, stageId: secondary })).toEqual([]);
    const row = (await list({ search: job.titleEn }))[0];
    expect(row.otherStages.map((s) => s.id)).toEqual([kg]);
  });

  it('E10 — no main stage but other stages: their heads see it; others don’t', async () => {
    const job = await postJob(null, [kg]);
    await as(who.kamal, () => http(app).get(`/recruitment/jobs/${job.id}`).expect(200));
    await as(who.sami, () => http(app).get(`/recruitment/jobs/${job.id}`).expect(404));
  });

  it('E7, E8 — applications, CVs and History follow the other stages', async () => {
    const job = await postJob(primary, [kg]);
    const application = await apply(job);
    await as(who.kamal, async () => {
      const page = (await http(app).get(`/recruitment/jobs/${job.id}/applications`).query({ limit: 50 }).expect(200)).body.data as ApplicationsPage;
      expect(page.items.map((a) => a.id)).toEqual([application.id]);
      const seen = (await http(app).get(`/recruitment/applications/${application.id}`).expect(200)).body.data as Application;
      expect(seen.id).toBe(application.id);
      await http(app).get(`/audit/records/recruitment_job/${job.id}`).expect(200);
      await http(app).get(`/audit/records/recruitment_application/${application.id}`).expect(200);
    });
    expect(await openCv(who.kamal, application.cvUrl)).toBe(true);
    await as(who.sami, async () => {
      await http(app).get(`/recruitment/jobs/${job.id}/applications`).expect(404);
      await http(app).get(`/recruitment/applications/${application.id}`).expect(404);
      await http(app).get(`/audit/records/recruitment_job/${job.id}`).expect(404);
      await http(app).get(`/audit/records/recruitment_application/${application.id}`).expect(404);
    });
    expect(await openCv(who.sami, application.cvUrl)).toBe(false);
  });

  it('notifications — a manager of an other stage is told of new applications; one of an unrelated stage isn’t', async () => {
    clock = cairo('2027-04-02T09:00:00');
    const job = await postJob(primary, [kg]);
    await apply(job);
    const told = (userId: string) =>
      db.notification.count({
        where: { recipientKind: 'user', recipientId: userId, type: 'recruitment.application.received', items: { some: { entityId: job.id } } },
      });
    expect(await told(who.nadia)).toBe(1);
    expect(await told(who.omar)).toBe(0);
    // The bell re-checks on read: Nadia's is listed for her.
    await as(who.nadia, async () => {
      const res = await http(app).get('/notifications').expect(200);
      expect(JSON.stringify(res.body.data)).toContain(job.id);
    });
  });

  it('time walk — a head whose own other stage is removed loses the job from her next request', async () => {
    const job = await postJob(primary, [kg]);
    await as(who.rana, () => http(app).get(`/recruitment/jobs/${job.id}`).expect(200));
    await http(app).patch(`/hr/employees/${ranaEmployee}`).send({ otherStageIds: [] }).expect(200);
    await as(who.rana, () => http(app).get(`/recruitment/jobs/${job.id}`).expect(404));
    // And back.
    await http(app).patch(`/hr/employees/${ranaEmployee}`).send({ otherStageIds: [kg] }).expect(200);
    await as(who.rana, () => http(app).get(`/recruitment/jobs/${job.id}`).expect(200));
  });

  it('time walk — an other stage removed from the job: its head loses the job, its applications, CVs and History', async () => {
    const job = await postJob(primary, [kg]);
    const application = await apply(job);
    const reach = async () =>
      as(who.kamal, async () => ({
        job: (await http(app).get(`/recruitment/jobs/${job.id}`)).status,
        list: await listIds({ search: job.titleEn }),
        applications: (await http(app).get(`/recruitment/jobs/${job.id}/applications`).query({ limit: 50 })).status,
        application: (await http(app).get(`/recruitment/applications/${application.id}`)).status,
        jobHistory: (await http(app).get(`/audit/records/recruitment_job/${job.id}`)).status,
        applicationHistory: (await http(app).get(`/audit/records/recruitment_application/${application.id}`)).status,
        cv: await openCv(who.kamal, application.cvUrl),
      }));
    // Before: KG is one of the job's stages, so Kamal (KG's head) has all of it.
    expect(await reach()).toEqual({ job: 200, list: [job.id], applications: 200, application: 200, jobHistory: 200, applicationHistory: 200, cv: true });
    // The job's other stages emptied: his next requests find nothing.
    const edited = (await http(app).patch(`/recruitment/jobs/${job.id}`).send({ otherStageIds: [] }).expect(200)).body.data as Job;
    expect(edited.otherStages).toEqual([]);
    expect(await reach()).toEqual({ job: 404, list: [], applications: 404, application: 404, jobHistory: 404, applicationHistory: 404, cv: false });
  });

  it('E15 — more than 20 other stages: 400 VALIDATION_FAILED, nothing saved', async () => {
    const titleEn = unique('Too many');
    const otherStageIds = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const res = await http(app).post('/recruitment/jobs').send({ titleEn, stageId: primary, otherStageIds }).expect(400);
    expect(res.body.error).toBe(ErrorCode.VALIDATION_FAILED);
    expect(await db.recruitmentJob.count({ where: { titleEn } })).toBe(0);
  });

  it('E9 — the "no stage" entry among a job’s other stages gives nobody reach, and isn’t listed', async () => {
    const job = await postJob(null, [noStage]);
    // Saved, but not a place the job is: not listed among its stages, on the ERP or the website.
    expect(job.otherStages).toEqual([]);
    expect(await db.recruitmentJobStage.count({ where: { jobId: job.id, stageId: noStage } })).toBe(1);
    expect((await app.get(WebsiteApiService).job(job.publicId)).otherStages).toEqual([]);
    for (const id of [who.nour, who.kamal, who.sami]) {
      await as(id, async () => {
        await http(app).get(`/recruitment/jobs/${job.id}`).expect(404);
        expect(await listIds({ search: job.titleEn })).toEqual([]);
      });
    }
    // Only staff who see every stage see it (the whole school).
    await http(app).get(`/recruitment/jobs/${job.id}`).expect(200);
  });

  it('E3, E6 — a hidden other stage stays on its job and on an edit; can’t be newly picked; a copy leaves it out', async () => {
    const old = await newStage('Old stage', 'مرحلة قديمة');
    const job = await postJob(primary, [old, kg], false);
    await db.stage.update({ where: { id: old }, data: { isActive: false } });
    // Kept when the job is edited, with or without sending the stages.
    await http(app).patch(`/recruitment/jobs/${job.id}`).send({ openings: 2 }).expect(200);
    const kept = (await http(app).patch(`/recruitment/jobs/${job.id}`).send({ otherStageIds: [old] }).expect(200)).body.data as Job;
    expect(kept.otherStages).toEqual([expect.objectContaining({ id: old, isActive: false })]);
    // Newly picked on another job: refused.
    const other = await postJob(primary, [], false);
    const res = await http(app).patch(`/recruitment/jobs/${other.id}`).send({ otherStageIds: [old] }).expect(400);
    expect(res.body.error).toBe(ErrorCode.INVALID_OTHER_STAGES);
    // The copy has the visible ones only.
    await http(app).patch(`/recruitment/jobs/${job.id}`).send({ otherStageIds: [old, kg] }).expect(200);
    const copy = (await http(app).post(`/recruitment/jobs/${job.id}/copy`).expect(201)).body.data as Job;
    jobIds.push(copy.id);
    expect(copy.otherStages.map((s) => s.id)).toEqual([kg]);
  });

  it('E4 — the main stage changed to one of its other stages: it leaves them', async () => {
    const job = await postJob(primary, [kg, secondary], false);
    const after = (await http(app).patch(`/recruitment/jobs/${job.id}`).send({ stageId: kg }).expect(200)).body.data as Job;
    expect(after.stage?.id).toBe(kg);
    expect(after.otherStages.map((s) => s.id)).toEqual([secondary]);
    const entry = await db.auditEntry.findFirstOrThrow({ where: { entityId: job.id, action: 'recruitment.job.update' }, orderBy: { seq: 'desc' } });
    expect(JSON.stringify(entry.changes)).toContain('otherStageIds');
  });

  it('the careers website gets the other stages by name (the "no stage" entry left out)', async () => {
    const job = await postJob(primary, [kg]);
    const page = await app.get(WebsiteApiService).job(job.publicId);
    const kgRow = await db.stage.findUniqueOrThrow({ where: { id: kg } });
    expect(page.otherStages).toEqual([{ en: kgRow.nameEn, ar: kgRow.nameAr }]);
    expect(page.stage).not.toBeNull();
  });

  it('E13 — the employee pre-fill carries the job’s visible other stages', async () => {
    const job = await postJob(primary, [kg]);
    const { id } = await apply(job);
    for (const [from, to] of [
      ['NEW', 'SHORTLISTED'],
      ['SHORTLISTED', 'INTERVIEW'],
      ['INTERVIEW', 'OFFER'],
      ['OFFER', 'HIRED'],
    ]) {
      await http(app).post(`/recruitment/applications/${id}/move`).send({ fromStage: from, toStage: to }).expect(200);
    }
    const draft = (await http(app).get(`/recruitment/applications/${id}/employee-draft`).expect(200)).body.data as EmployeeDraft;
    expect(draft.stageId).toBe(primary);
    expect(draft.otherStages.map((s) => s.id)).toEqual([kg]);
  });
});
