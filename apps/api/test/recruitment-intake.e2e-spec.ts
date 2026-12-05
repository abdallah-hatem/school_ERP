import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ErrorCode, JobQuestionType, type AuthUser, type Job } from '@school-erp/shared';
import { FileFolders, FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeRepository } from '../src/modules/recruitment/applications/repositories/application-intake.repository';
import {
  ApplicationIntakeService,
  RECRUITMENT_CV_FOLDER,
  type IntakeSubmission,
} from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsRepository } from '../src/modules/recruitment/jobs/repositories/jobs.repository';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Application intake (plan T4) through the real service, the database, the file storage, the audit
 * log and the notifications — the way the website's internal API (T9) will call it. "Now" is fixed
 * per step (`JobsService.now`, the module's one clock), on real Cairo dates in 2027: winter (UTC+2)
 * for the Jan–Mar steps. Named after the plan's edge cases and the blind scenarios.
 */

const FIXTURES = join(__dirname, 'fixtures/cv');
const fixture = (name: string) => readFileSync(join(FIXTURES, name));
const PDF = fixture('cv.pdf');
const DOCX = fixture('cv.docx');

/** A Cairo wall-clock time in winter (UTC+2). */
const cairo = (iso: string) => new Date(`${iso}+02:00`);

type Failure = { status: number; code: string; params?: Record<string, string | number> };

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment intake (e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let intake: ApplicationIntakeService;
  let jobs: JobsService;
  let files: FileStorageService;
  let notice: number;
  let clock = cairo('2027-01-04T09:00:00');
  let stagePrimary: string;
  let stageKg: string;
  let departmentId: string;
  let jobTitleId: string;
  const users: string[] = [];
  const roles: string[] = [];
  const employees: string[] = [];
  const jobIds: string[] = [];
  const who = { hana: '', mona: '', kgHead: '', viewer: '', own: '' };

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
        key: unique('custom_e2e_t4'),
        nameEn: unique('T4 role'),
        nameAr: unique('دور'),
        permissions: { create: keys.map((permissionKey) => ({ permissionKey, scope })) },
      },
      select: { id: true, key: true },
    });
    roles.push(role.id);
    return role.key;
  };

  const newUser = async (label: string, roleKeys: string[], employeeId: string | null = null) => {
    const id = (
      await db.user.create({
        data: { email: `${unique(label)}@example.test`, name: label, passwordHash: 'x', employeeId },
        select: { id: true },
      })
    ).id;
    users.push(id);
    await giveRoles(db, id, roleKeys);
    return id;
  };

  const employee = async (stageId: string, phone: string, email: string | null = null) => {
    const id = (
      await http(app)
        .post('/hr/employees')
        .send({
          nameEn: unique('Staff'),
          nameAr: unique('موظف'),
          gender: 'FEMALE',
          dateOfBirth: '1990-01-01',
          phone,
          ...(email ? { email } : {}),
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

  /** An Open job made through the API (create + publish), with a required yes/no and an optional short answer. */
  const openJob = async (over: Record<string, unknown> = {}): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('معلم رياضيات'),
          departmentId,
          stageId: stagePrimary,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline: '2027-01-14',
          descriptionEn: 'Teach maths.',
          questions: [
            { labelEn: 'Can you start in February?', labelAr: 'هل يمكنك البدء في فبراير؟', type: JobQuestionType.YES_NO, required: true },
            { labelEn: 'Your subject', labelAr: 'مادتك', type: JobQuestionType.SHORT_TEXT, required: false },
          ],
          ...over,
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  const application = (job: Job, over: Record<string, unknown> = {}) => ({
    fullName: 'Nour Hassan',
    phone: '01001234567',
    email: 'Nour@Mail.com',
    nationalId: null,
    note: 'I love teaching.',
    answers: [{ questionId: job.questions[0].id, value: true }],
    consent: true,
    privacyNoticeVersion: notice,
    language: 'en',
    ...over,
  });

  const submit = (job: Job, over: Record<string, unknown> = {}, cv: Buffer | null = PDF, extra: Partial<IntakeSubmission> = {}) =>
    intake.submit({ publicId: job.publicId, application: application(job, over), cv, actor: null, ...extra });

  /** The refusal a submission got: status, code and params (fails the test when it was accepted). */
  const failure = async (attempt: Promise<unknown>): Promise<Failure> => {
    try {
      await attempt;
    } catch (e) {
      const err = e as { getStatus?: () => number; code?: string; params?: Record<string, string | number> };
      if (!err.getStatus) throw e;
      return { status: err.getStatus(), code: err.code ?? '', ...(err.params ? { params: err.params } : {}) };
    }
    throw new Error('the submission was accepted');
  };

  const applicationsOf = (jobId: string) =>
    db.recruitmentApplication.findMany({ where: { jobId }, orderBy: { appliedAt: 'asc' }, include: { answers: true } });
  const storedCvs = async () => new Set(await files.list(RECRUITMENT_CV_FOLDER));
  const entriesAbout = (entityId: string) =>
    db.auditEntry.findMany({ where: { entityId }, orderBy: { seq: 'asc' } });
  const notificationsOf = (userId: string, jobId: string) =>
    db.notification.findMany({
      where: { recipientKind: 'user', recipientId: userId, type: 'recruitment.application.received', items: { some: { entityId: jobId } } },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    intake = app.get(ApplicationIntakeService);
    jobs = app.get(JobsService);
    files = app.get(FileStorageService);
    jest.spyOn(jobs, 'now').mockImplementation(() => clock);
    notice = (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];

    stagePrimary = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    stageKg = (await db.stage.create({ data: { nameEn: unique('KG'), nameAr: unique('رياض') } })).id;
    departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('D'), nameAr: unique('ق') }).expect(201)).body.data.id;
    jobTitleId = (
      await http(app).post('/hr/job-titles').send({ nameEn: unique('Teacher'), nameAr: unique('معلم'), managesPeople: false }).expect(201)
    ).body.data.id;

    const manageAll = await customRole('all', 'recruitment.applications.manage', 'recruitment.applications.view', 'recruitment.jobs.view');
    const manageStage = await customRole('own_stage', 'recruitment.applications.manage', 'recruitment.applications.view', 'recruitment.jobs.view');
    const viewOnly = await customRole('all', 'recruitment.applications.view', 'recruitment.jobs.view');
    who.hana = await newUser('Hana', [manageAll]);
    who.mona = await newUser('Mona', [manageAll]);
    who.kgHead = await newUser('KG head', [manageStage], await employee(stageKg, '01111111111'));
    who.viewer = await newUser('Dr Adel', [viewOnly]);
    // An HR officer who is the applicant: her linked employee has the applicant's phone (G-6).
    who.own = await newUser('Own applicant', [manageAll], await employee(stagePrimary, '01009998877'));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
    for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: apps.map((a) => a.id) } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: 'recruitment.application.received' } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.role.deleteMany({ where: { id: { in: roles } } });
    // The staff this suite made (the KG head, the own-applicant): left behind, they'd show in a later
    // suite's "every employee" list.
    await deleteEmployees(db, { where: { id: { in: employees } } });
    // The structure this file made, once nothing points at it.
    await db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.stage.deleteMany({ where: { id: { in: [stagePrimary, stageKg] } } });
    await app.close();
  });

  describe('the whole intake', () => {
    it('S10 (c) — a valid application: APP-nnnn in New, CV stored privately under a random name, consent and language kept, one entry with the reference only', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      clock = cairo('2027-01-10T11:00:00');
      const before = await storedCvs();

      await expect(submit(job, { answers: [{ questionId: job.questions[0].id, value: true }, { questionId: job.questions[1].id, value: 'Maths' }] })).resolves.toEqual({
        received: true,
      });

      const [row] = await applicationsOf(job.id);
      expect(row).toMatchObject({
        stage: 'NEW',
        fullName: 'Nour Hassan',
        email: 'Nour@Mail.com',
        emailNorm: 'nour@mail.com',
        phone: '01001234567',
        phoneNorm: '+201001234567',
        language: 'en',
        privacyNoticeVersion: notice,
        cvMimeType: 'application/pdf',
        cvSizeBytes: PDF.length,
        appliedAgainCount: 0,
      });
      expect(row.reference).toMatch(/^APP-\d{4,}$/);
      expect(row.consentAt.toISOString()).toBe(clock.toISOString());
      expect(row.answers.map((a) => [a.valueBool, a.valueText])).toEqual(expect.arrayContaining([[true, null], [null, 'Maths']]));
      // A random name in the private folder: never the applicant's name or "cv.pdf".
      expect(row.cvUrl).toMatch(new RegExp(`^/files/${RECRUITMENT_CV_FOLDER}/[0-9a-f-]{36}\\.pdf$`));
      const added = [...(await storedCvs())].filter((n) => !before.has(n));
      expect(added).toHaveLength(1);
      expect((await files.readUrl(row.cvUrl!))?.equals(PDF)).toBe(true);

      const entries = await entriesAbout(row.id);
      expect(entries.map((e) => e.action)).toEqual(['recruitment.application.submit']);
      expect(entries[0].entityLabel).toBe(row.reference);
      const { entityLabel, entityLabelAr, changes, actorName } = entries[0];
      const text = JSON.stringify({ entityLabel, entityLabelAr, changes, actorName });
      for (const personal of ['Nour', 'nour@mail', '0100123', '+20100', 'love teaching']) expect(text).not.toContain(personal);
      expect(text).toContain(String(notice));
      // The job by its two names, so the History reads it in the screen's language (T22).
      expect(changes).toEqual(
        expect.arrayContaining([{ field: 'job', before: null, after: { nameEn: job.titleEn, nameAr: job.titleAr } }]),
      );
    });

    it('references are gapless and in order: a refused submission takes no number', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      clock = cairo('2027-01-05T10:00:00');
      await submit(job, { email: 'first@mail.com', phone: '01000000001' });
      await failure(submit(job, { email: 'bad@mail.com', phone: '01000000002' }, fixture('program.exe.pdf')));
      await submit(job, { email: 'second@mail.com', phone: '01000000003' });
      const [a, b] = (await applicationsOf(job.id)).map((r) => Number(r.reference.slice(4)));
      expect(b).toBe(a + 1);
    });

    it('a .docx CV is stored as .docx', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      await submit(job, {}, DOCX);
      const [row] = await applicationsOf(job.id);
      expect(row.cvUrl).toMatch(/\.docx$/);
      expect(row.cvMimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    });
  });

  describe('refusals, in G-9’s order', () => {
    let job: Job;
    beforeAll(async () => {
      clock = cairo('2027-01-04T09:00:00');
      job = await openJob();
    });

    it('S10 (a) — no phone, 13-digit national ID, consent false, "maybe" for yes/no → 400 VALIDATION_FAILED naming all four; nothing stored, no file, no entry', async () => {
      const before = await storedCvs();
      const refusal = await failure(
        submit(job, { phone: '', nationalId: '1234567890123', consent: false, answers: [{ questionId: job.questions[0].id, value: 'maybe' }] }),
      );
      expect(refusal).toMatchObject({ status: 400, code: ErrorCode.VALIDATION_FAILED });
      expect(String(refusal.params?.fields).split(',')).toEqual(
        expect.arrayContaining(['phone', 'nationalId', 'consent', `answers.${job.questions[0].id}`]),
      );
      expect(await applicationsOf(job.id)).toEqual([]);
      expect(await storedCvs()).toEqual(before);
    });

    it('E21 — a required question unanswered; an answer to another job’s question → 400 VALIDATION_FAILED', async () => {
      const other = await openJob();
      expect(await failure(submit(job, { answers: [] }))).toMatchObject({ status: 400, code: ErrorCode.VALIDATION_FAILED });
      const foreign = await failure(
        submit(job, { answers: [{ questionId: job.questions[0].id, value: true }, { questionId: other.questions[1].id, value: 'x' }] }),
      );
      expect(foreign.params?.fields).toBe(`answers.${other.questions[1].id}`);
    });

    it('E22 — consent missing → VALIDATION_FAILED; S10 (b) — a stale notice version → 400 PRIVACY_NOTICE_CHANGED', async () => {
      expect(await failure(submit(job, { consent: undefined }))).toMatchObject({ code: ErrorCode.VALIDATION_FAILED, params: { fields: 'consent' } });
      expect(await failure(submit(job, { privacyNoticeVersion: notice + 1 }))).toMatchObject({ status: 400, code: ErrorCode.PRIVACY_NOTICE_CHANGED });
    });

    it('no CV → VALIDATION_FAILED on cv', async () => {
      expect(await failure(submit(job, {}, null))).toMatchObject({ code: ErrorCode.VALIDATION_FAILED, params: { fields: 'cv' } });
    });

    it('E19 / S11 — a renamed .exe, a .docx with macros, an old .doc and a ZIP bomb → 400 INVALID_FILE_TYPE; 5 MB + 1 byte → 413; no file left', async () => {
      const before = await storedCvs();
      for (const name of ['program.exe.pdf', 'macros.docx', 'old.doc', 'bomb.docx']) {
        expect(await failure(submit(job, {}, fixture(name)))).toMatchObject({ status: 400, code: ErrorCode.INVALID_FILE_TYPE });
      }
      const big = Buffer.concat([PDF, Buffer.alloc(5_242_881 - PDF.length, 0x20)]);
      expect(await failure(submit(job, {}, big))).toMatchObject({ status: 413, code: ErrorCode.FILE_TOO_LARGE });
      expect(await applicationsOf(job.id)).toEqual([]);
      expect(await storedCvs()).toEqual(before);
    });

    it('E23b — a CV of exactly 5,242,880 bytes is taken', async () => {
      const exact = Buffer.concat([PDF, Buffer.alloc(5_242_880 - PDF.length, 0x20)]);
      await expect(submit(job, { email: 'exact@mail.com', phone: '01000005555' }, exact)).resolves.toEqual({ received: true });
    });

    it('E49 — an unknown, malformed or draft job → 404 JOB_NOT_FOUND', async () => {
      expect(await failure(intake.submit({ publicId: 'zzzzzzzz', application: {}, cv: PDF }))).toMatchObject({ status: 404, code: ErrorCode.JOB_NOT_FOUND });
      expect(await failure(intake.submit({ publicId: '../etc', application: {}, cv: PDF }))).toMatchObject({ status: 404, code: ErrorCode.JOB_NOT_FOUND });
      const draft = (await http(app).post('/recruitment/jobs').send({ titleEn: unique('Draft'), titleAr: unique('مسودة') }).expect(201)).body.data as Job;
      jobIds.push(draft.id);
      expect(await failure(intake.submit({ publicId: draft.publicId, application: {}, cv: PDF }))).toMatchObject({ status: 404, code: ErrorCode.JOB_NOT_FOUND });
    });
  });

  describe('the deadline and a job closed mid-submission', () => {
    it('E15 — 23:59:58 Cairo on the deadline day is accepted; 00:00:01 the next day → 409 JOB_CLOSED (before the nightly close)', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      clock = cairo('2027-01-14T23:59:58');
      await expect(submit(job)).resolves.toEqual({ received: true });
      clock = cairo('2027-01-15T00:00:01');
      expect(await failure(submit(job, { email: 'late@mail.com', phone: '01000000009' }))).toMatchObject({ status: 409, code: ErrorCode.JOB_CLOSED });
    });

    it('E16b — a duplicate to a closed job gets 409 JOB_CLOSED, like a new applicant; a duplicate with a bad CV gets 400', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      await submit(job);
      expect(await failure(submit(job, {}, fixture('macros.docx')))).toMatchObject({ status: 400, code: ErrorCode.INVALID_FILE_TYPE });
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      expect(await failure(submit(job))).toMatchObject({ status: 409, code: ErrorCode.JOB_CLOSED });
      const [row] = await applicationsOf(job.id);
      expect(row.appliedAgainCount).toBe(0);
    });

    it('S13 — closed by hand while the applicant had the form open: 409 JOB_CLOSED under the job’s lock, nothing stored, the CV written before is removed', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      const before = await storedCvs();
      const repo = app.get(JobsRepository);
      const lock = repo.lock.bind(repo);
      // Mona closes the job between the first check and the lock: the CV is already on disk.
      jest.spyOn(repo, 'lock').mockImplementationOnce(async (id: string) => {
        expect((await storedCvs()).size).toBe(before.size + 1);
        await http(app).post(`/recruitment/jobs/${id}/close`).expect(200);
        return lock(id);
      });
      expect(await failure(submit(job))).toMatchObject({ status: 409, code: ErrorCode.JOB_CLOSED });
      expect(await applicationsOf(job.id)).toEqual([]);
      expect(await storedCvs()).toEqual(before);
    });

    it('E20 — the transaction fails after the CV was written: the file is removed, no application, no entry, no number used', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      const before = await storedCvs();
      const repo = app.get(ApplicationIntakeRepository);
      jest.spyOn(repo, 'create').mockRejectedValueOnce(new Error('the database went away'));
      await expect(submit(job)).rejects.toThrow('the database went away');
      expect(await applicationsOf(job.id)).toEqual([]);
      expect(await storedCvs()).toEqual(before);
      // The counter's bump rolled back with it: the next application takes the number.
      const counter = await db.counter.findUnique({ where: { name: 'recruitment_application_reference' } });
      await submit(job);
      const [row] = await applicationsOf(job.id);
      expect(row.reference).toBe(`APP-${String((counter?.value ?? 0) + 1).padStart(4, '0')}`);
    });

    it('E20 — the CV write itself fails half-way: the partly written file is removed too (the removal was queued before the write)', async () => {
      clock = cairo('2027-01-04T09:00:00');
      const job = await openJob();
      const before = await storedCvs();
      const save = files.save.bind(files);
      jest.spyOn(files, 'save').mockImplementationOnce(async (folder: string, name: string, data: Buffer) => {
        await save(folder, name, data.subarray(0, 10)); // a partial file on disk…
        throw new Error('disk full'); // …then the write fails
      });
      await expect(submit(job)).rejects.toThrow('disk full');
      expect(await storedCvs()).toEqual(before);
      expect(await applicationsOf(job.id)).toEqual([]);
    });
  });

  describe('duplicates (S12, E16–E18)', () => {
    it('S12 / E16 — by email (any case, another phone) and by phone (+20 … vs 0100…, another email): the same answer, nothing new, "applied again" +1 on the first, its CV, answers and stage unchanged', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      const other = await openJob({ deadline: '2027-03-31' });
      clock = cairo('2027-03-03T10:00:00');
      const first = await submit(job, { email: 'Nour@Mail.com', phone: '01001234567' });
      const [original] = await applicationsOf(job.id);
      const cvsAfterFirst = await storedCvs();

      clock = cairo('2027-03-08T10:00:00');
      const byEmail = await submit(job, { email: 'nour@mail.com', phone: '01229998877', fullName: 'Someone Else' }, DOCX);
      clock = cairo('2027-03-09T10:00:00');
      const byPhone = await submit(job, { email: 'other@mail.com', phone: '+20 100 123 4567' });

      // G-9: byte-for-byte the answer a new application gets.
      expect(JSON.stringify(byEmail)).toBe(JSON.stringify(first));
      expect(JSON.stringify(byPhone)).toBe(JSON.stringify(first));

      const rows = await applicationsOf(job.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: original.id,
        appliedAgainCount: 2,
        fullName: 'Nour Hassan',
        cvUrl: original.cvUrl,
        stage: 'NEW',
        decidedAt: null,
      });
      expect(rows[0].appliedAgainAt?.toISOString()).toBe(clock.toISOString());
      expect(rows[0].answers).toEqual(original.answers);
      // The duplicates' CVs are not kept.
      expect(await storedCvs()).toEqual(cvsAfterFirst);

      const entries = await entriesAbout(original.id);
      expect(entries.map((e) => e.action)).toEqual([
        'recruitment.application.submit',
        'recruitment.application.applied_again',
        'recruitment.application.applied_again',
      ]);
      expect(JSON.stringify(entries[2].changes)).toContain('appliedAgainCount');
      for (const e of entries) expect(e.entityLabel).toBe(original.reference);

      // The same email to another job is a new application.
      await submit(other, { email: 'nour@mail.com', phone: '01001234567' });
      expect(await applicationsOf(other.id)).toHaveLength(1);
    });

    it('G-8 — "applied again" on a rejected application leaves its decision and retention clock alone', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      await submit(job);
      const [row] = await applicationsOf(job.id);
      const decidedAt = cairo('2027-03-06T12:00:00');
      await db.recruitmentApplication.update({ where: { id: row.id }, data: { stage: 'REJECTED', rejectionReason: 'NOT_A_FIT', decidedAt, decidedFromStage: 'NEW' } });
      clock = cairo('2027-03-08T10:00:00');
      await submit(job);
      const [after] = await applicationsOf(job.id);
      expect(after).toMatchObject({ stage: 'REJECTED', appliedAgainCount: 1 });
      expect(after.decidedAt?.toISOString()).toBe(decidedAt.toISOString());
    });

    it('E17 — a submission matching only a deleted application is a new application', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      await submit(job);
      const [row] = await applicationsOf(job.id);
      await db.recruitmentApplication.update({
        where: { id: row.id },
        data: { stage: 'REJECTED', decidedAt: clock, deletedAt: clock, deletionReason: 'RETENTION_RULE', fullName: null, email: null, emailNorm: null, phone: null, phoneNorm: null },
      });
      await submit(job);
      const rows = await applicationsOf(job.id);
      expect(rows).toHaveLength(2);
      const fresh = rows.find((r) => r.id !== row.id);
      expect(fresh).toMatchObject({ appliedAgainCount: 0, deletedAt: null, emailNorm: 'nour@mail.com' });
      expect(rows.find((r) => r.id === row.id)).toMatchObject({ appliedAgainCount: 0 });
    });

    it('E18 — two identical submissions at the same moment: one application, the other "applied again", never a 500', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      const results = await Promise.all([submit(job), submit(job)]);
      expect(results).toEqual([{ received: true }, { received: true }]);
      const rows = await applicationsOf(job.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].appliedAgainCount).toBe(1);
    });
  });

  describe('the "new application" notification (S28, G-4, G-6)', () => {
    it('grouped per job per school day, no names, the duplicate adds nothing, a read group makes the next one start anew; scoped and own-application holders left out', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const maths = await openJob({ deadline: '2027-03-31' });
      const accountant = await openJob({ deadline: '2027-03-31', stageId: null });
      const applicant = (n: number) => ({ email: `applicant${n}@mail.com`, phone: `0100000010${n}` });

      clock = cairo('2027-03-08T09:00:00');
      await submit(maths, applicant(1));
      clock = cairo('2027-03-08T11:00:00');
      await submit(maths, applicant(2));
      // Hana reads the Maths group at 12:00 (§11: the next item starts a new notification for her).
      const [read] = await notificationsOf(who.hana, maths.id);
      await as(who.hana, () => http(app).post(`/notifications/${read.id}/read`).expect((r) => expect(r.status).toBeLessThan(300)));
      clock = cairo('2027-03-08T15:00:00');
      // The applicant's phone is the own user's linked employee's (01009998877).
      await submit(maths, { email: 'applicant3@mail.com', phone: '01009998877' });
      await submit(accountant, applicant(4));
      clock = cairo('2027-03-08T16:00:00');
      await submit(maths, applicant(1)); // a duplicate
      clock = cairo('2027-03-09T08:00:00');
      await submit(maths, applicant(5));

      const groups = (rows: Awaited<ReturnType<typeof notificationsOf>>) => rows.map((n) => [n.groupKey, n.items.length]);
      // Mona never read: one group of 3 on 8 Mar, a new one on 9 Mar.
      expect(groups(await notificationsOf(who.mona, maths.id))).toEqual([
        [`${maths.id}:2027-03-08`, 3],
        [`${maths.id}:2027-03-09`, 1],
      ]);
      // Hana read hers at 12:00: the 15:00 one started a new notification.
      expect(groups(await notificationsOf(who.hana, maths.id))).toEqual([
        [`${maths.id}:2027-03-08`, 2],
        [`${maths.id}:2027-03-08`, 1],
        [`${maths.id}:2027-03-09`, 1],
      ]);
      expect(groups(await notificationsOf(who.mona, accountant.id))).toEqual([[`${accountant.id}:2027-03-08`, 1]]);
      // A KG stage head with manage gets neither (Primary; no stage); view-only gets none.
      expect(await notificationsOf(who.kgHead, maths.id)).toEqual([]);
      expect(await notificationsOf(who.kgHead, accountant.id)).toEqual([]);
      expect(await notificationsOf(who.viewer, maths.id)).toEqual([]);
      // G-6: the own-application holder gets the others, never her own.
      const own = (await notificationsOf(who.own, maths.id)).flatMap((n) => n.items);
      expect(own).toHaveLength(3);
      const ownApp = (await applicationsOf(maths.id)).find((a) => a.email === 'applicant3@mail.com');
      expect(own.map((i) => i.dedupeKey)).not.toContain(`application:${ownApp!.id}`);

      // Params: the job's title only — never a name, email or phone.
      const items = (await notificationsOf(who.mona, maths.id)).flatMap((n) => n.items);
      for (const item of items) {
        expect(item.params).toEqual({ job: { en: maths.titleEn, ar: maths.titleAr } });
        expect(item.entityType).toBe('recruitment_job');
      }
    });
  });

  describe('opening a CV (E23)', () => {
    it('HR opens it once → one cv_open entry; a stage head of another stage, the applicant herself and a deleted application → not allowed', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      await submit(job, { email: 'mine@mail.com', phone: '01009998877' });
      const [row] = await applicationsOf(job.id);
      const folders = app.get(FileFolders);
      const [, , folder, name] = row.cvUrl!.split('/');
      const open = (userId: string) =>
        folders.assertCanOpen({ id: userId, email: 'x@example.test', name: 'x', mustChangePassword: false }, folder, name).then(
          () => true,
          () => false,
        );
      expect(await open(who.hana)).toBe(true);
      expect((await entriesAbout(row.id)).map((e) => e.action)).toContain('recruitment.application.cv_open');
      expect(await open(who.kgHead)).toBe(false);
      expect(await open(who.own)).toBe(false);
      await db.recruitmentApplication.update({ where: { id: row.id }, data: { deletedAt: clock } });
      expect(await open(who.hana)).toBe(false);
    });

    it('a .docx CV downloads as APP-nnnn.docx, never in the tab; a PDF opens in the tab named APP-nnnn.pdf', async () => {
      clock = cairo('2027-03-01T09:00:00');
      const job = await openJob({ deadline: '2027-03-31' });
      await submit(job, {}, DOCX);
      const [row] = await applicationsOf(job.id);
      const folders = app.get(FileFolders);
      // What `GET /files/recruitment-cvs/<name>` streams once the folder agreed (the route needs a real
      // session): the controller passes the folder's download name to `open`.
      const served = async (url: string) => {
        const [, , folder, name] = url.split('/');
        return (await files.open(folder, name, await folders.downloadNameOf(folder, name))).getHeaders();
      };
      const docx = await served(row.cvUrl!);
      expect(docx.disposition).toBe(`attachment; filename="${row.reference}.docx"`);
      expect(docx.type).toContain('wordprocessingml');
      const pdfJob = await openJob({ deadline: '2027-03-31' });
      await submit(pdfJob);
      const [pdfRow] = await applicationsOf(pdfJob.id);
      expect((await served(pdfRow.cvUrl!)).disposition).toBe(`inline; filename="${pdfRow.reference}.pdf"`);
    });
  });
});
