import { mkdirSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationDeletionReason,
  ErrorCode,
  JobQuestionType,
  SETTING_DEFAULTS,
  type Application,
  type AuthUser,
  type Job,
  type RecruitmentSettings,
} from '@school-erp/shared';
import { JobRunner } from '../src/core/jobs';
import { FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationsPurgeJob, RECRUITMENT_PURGE_JOB } from '../src/modules/recruitment/applications/applications-purge.job';
import { RetentionRepository } from '../src/modules/recruitment/applications/repositories/retention.repository';
import {
  ApplicationIntakeService,
  RECRUITMENT_CV_FOLDER,
} from '../src/modules/recruitment/applications/services/application-intake.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { http, unique } from './helpers';
import { createAppAsTestUser, giveRoles } from './helpers/as-test-user';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Retention and Settings → Recruitment (plan T7) through the real job runner, endpoints, database,
 * files and audit log: the nightly `recruitment.applications.purge` at 03:15 Cairo with its clock
 * fixed (winter UTC+2 → 01:15 UTC; summer, 30 Apr – 28 Oct 2027, UTC+3 → 00:15 UTC), the CV retry,
 * the orphan sweep, the advisory lock, and the settings endpoints. Named after the plan's edge cases
 * (E37–E43), the gaps (G-…) and the blind scenarios (S29–S31, the time walk S35). Applications come
 * in through the real intake; decisions are made through the pipeline's endpoints on the module's
 * clock (`JobsService.now`).
 *
 * A run also purges any other due application in the database; every check here is about this
 * suite's applications.
 */

const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
const winter = (iso: string) => new Date(`${iso}+02:00`);
const summer = (iso: string) => new Date(`${iso}+03:00`);

let phoneSeq = 0;
const nextPhone = () => `0103${String(Date.now() % 10_000).padStart(4, '0')}${String(phoneSeq++ % 1000).padStart(3, '0')}`;

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Recruitment — retention purge and Settings → Recruitment (e2e)', () => {
  let app: INestApplication;
  let user: AuthUser;
  let db: DatabaseService;
  let intake: ApplicationIntakeService;
  let files: FileStorageService;
  let purgeJob: ApplicationsPurgeJob;
  let clock = winter('2027-01-04T09:00:00');
  let primary: string;
  let departmentId: string;
  let mona: string;
  let outsider: string;
  const users: string[] = [];
  const jobIds: string[] = [];
  const strayFiles: string[] = [];
  let uploadsDir: string;
  const cvPath = (url: string) => join(uploadsDir, RECRUITMENT_CV_FOLDER, url.split('/').pop()!);

  async function as<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const me = user.id;
    user.id = id;
    try {
      return await fn();
    } finally {
      user.id = me;
    }
  }

  const newUser = async (name: string, roleKeys: string[]) => {
    const id = (
      await db.user.create({ data: { email: `${unique(name)}@example.test`, name, passwordHash: 'x' }, select: { id: true } })
    ).id;
    users.push(id);
    if (roleKeys.length) await giveRoles(db, id, roleKeys);
    return id;
  };

  const notice = async () =>
    (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];

  /** An Open job on Primary with one required yes / no question. */
  const openJob = async (): Promise<Job> => {
    const created = (
      await http(app)
        .post('/recruitment/jobs')
        .send({
          titleEn: unique('Maths teacher'),
          titleAr: unique('معلم رياضيات'),
          departmentId,
          stageId: primary,
          employmentType: 'FULL_TIME',
          openings: 1,
          deadline: '2028-06-30',
          descriptionEn: 'Teach maths.',
          questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    return (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };

  /** One application through the real intake; returns its id. */
  const apply = async (job: Job, over: { email?: string; fullName?: string; version?: number } = {}): Promise<string> => {
    const email = over.email ?? `${unique('applicant')}@mail.test`;
    await intake.submit({
      publicId: job.publicId,
      application: {
        fullName: over.fullName ?? 'Nour Hassan',
        phone: nextPhone(),
        email,
        answers: [{ questionId: job.questions[0].id, value: true }],
        consent: true,
        privacyNoticeVersion: over.version ?? (await notice()),
        language: 'en',
      },
      cv: PDF,
      actor: null,
    });
    return (await db.recruitmentApplication.findFirstOrThrow({ where: { jobId: job.id, emailNorm: email.toLowerCase() } })).id;
  };

  const move = (id: string, fromStage: string, toStage: string) =>
    http(app).post(`/recruitment/applications/${id}/move`).send({ fromStage, toStage }).expect(200);
  const reject = (id: string, fromStage: string, reason = 'NOT_A_FIT') =>
    http(app).post(`/recruitment/applications/${id}/reject`).send({ fromStage, reason }).expect(200);
  const withdraw = (id: string, fromStage: string) =>
    http(app).post(`/recruitment/applications/${id}/withdraw`).send({ fromStage }).expect(200);
  const reopen = (id: string) => http(app).post(`/recruitment/applications/${id}/reopen`).send({ fromStage: 'REJECTED' }).expect(200);
  const row = (id: string) => db.recruitmentApplication.findUniqueOrThrow({ where: { id } });
  const detail = async (id: string) => (await http(app).get(`/recruitment/applications/${id}`).expect(200)).body.data as Application;
  const purgeEntries = (id: string) =>
    db.auditEntry.findMany({ where: { entityId: id, action: 'recruitment.application.purge' }, orderBy: { seq: 'asc' } });
  const lastRun = () => db.jobRun.findFirstOrThrow({ where: { jobName: RECRUITMENT_PURGE_JOB }, orderBy: { startedAt: 'desc' } });
  const settings = async () => (await http(app).get('/recruitment/settings').expect(200)).body.data as RecruitmentSettings;
  const putSettings = (body: Record<string, unknown>) => http(app).put('/recruitment/settings').send(body);

  /** Runs the purge as if it were `at`. */
  const runAt = (at: Date) => {
    jest.spyOn(purgeJob, 'now').mockReturnValue(at);
    return app.get(JobRunner).run(RECRUITMENT_PURGE_JOB);
  };
  /** 03:15 school time on `day`: summer (UTC+3) from 30 Apr to 28 Oct 2027, else winter (UTC+2). */
  const at0315 = (day: string) =>
    day >= '2027-04-30' && day <= '2027-10-28' ? summer(`${day}T03:15:00`) : winter(`${day}T03:15:00`);

  beforeAll(async () => {
    ({ app, user } = await createAppAsTestUser());
    db = app.get(DatabaseService);
    intake = app.get(ApplicationIntakeService);
    files = app.get(FileStorageService);
    purgeJob = app.get(ApplicationsPurgeJob);
    uploadsDir = app.get(ConfigService).getOrThrow<string>('uploadsDir');
    jest.spyOn(app.get(JobsService), 'now').mockImplementation(() => clock);

    primary = (await db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('D'), nameAr: unique('ق') }).expect(201)).body.data.id;
    mona = await newUser('Mona', ['hr_officer']);
    outsider = await newUser('No recruitment keys', []);
    // The rule as the spec states it: 6 months.
    await putSettings({ retentionMonths: 6 }).expect(200);
    // Start from a folder holding only CVs some row points at: what earlier suites left would look
    // like orphans to this suite's runs (dated 2027) and could trip the sweep's safety valve.
    const inUse = await app.get(RetentionRepository).cvUrlsInUse();
    for (const file of await files.listWithTimes(RECRUITMENT_CV_FOLDER)) {
      if (!inUse.has(file.url)) await files.discard(file.url);
    }
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await putSettings({ retentionMonths: SETTING_DEFAULTS['recruitment.retention.months'] });
    const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
    for (const a of apps) {
      if (!a.cvUrl) continue;
      rmSync(cvPath(a.cvUrl), { recursive: true, force: true });
    }
    for (const name of strayFiles) rmSync(join(uploadsDir, RECRUITMENT_CV_FOLDER, name), { force: true });
    const ids = apps.map((a) => a.id);
    await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationNote.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplicationRating.deleteMany({ where: { applicationId: { in: ids } } });
    await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
    await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: [...users, user.id] }, type: { startsWith: 'recruitment.' } } });
    await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    await db.jobRun.deleteMany({ where: { jobName: RECRUITMENT_PURGE_JOB } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.department.deleteMany({ where: { id: departmentId } });
    await db.stage.deleteMany({ where: { id: primary } });
    await app.close();
  });

  it('is a scheduled job at 03:15 school time, under its advisory lock', () => {
    const registered = app.get(JobRunner).list().find((j) => j.definition.name === RECRUITMENT_PURGE_JOB);
    expect(registered?.definition.cron).toBe('15 3 * * *');
    expect(registered?.definition.lock).not.toBe(false);
  });

  describe('the purge (S29–S31, E37–E42)', () => {
    it('S29 / E37 / E38 — rejected 5 Feb, withdrawn 6 Feb, rejected 31 Aug 2027: purged by the 03:15 runs of 5 Aug, 6 Aug and 29 Feb 2028 — not a day earlier', async () => {
      const job = await openJob();
      clock = winter('2027-01-20T10:00:00');
      const a = await apply(job);
      const b = await apply(job);
      const c = await apply(job);
      await http(app).post(`/recruitment/applications/${a}/notes`).send({ text: 'weak classroom demo' }).expect(201);
      await http(app).put(`/recruitment/applications/${a}/rating`).send({ stars: 2 }).expect(200);
      clock = winter('2027-02-05T11:00:00');
      await reject(a, 'NEW');
      clock = winter('2027-02-06T11:00:00');
      await withdraw(b, 'NEW');
      clock = summer('2027-08-31T23:30:00'); // still 31 Aug in Cairo
      await reject(c, 'NEW');
      const cvA = (await row(a)).cvUrl!;

      expect(await runAt(at0315('2027-08-04'))).toBe('success');
      expect((await row(a)).deletedAt).toBeNull();

      expect(await runAt(at0315('2027-08-05'))).toBe('success');
      const purged = await row(a);
      expect(purged).toMatchObject({
        fullName: null,
        phone: null,
        phoneNorm: null,
        email: null,
        emailNorm: null,
        nationalId: null,
        note: null,
        rejectionNote: null,
        rejectionReason: 'NOT_A_FIT',
        stage: 'REJECTED',
        deletionReason: ApplicationDeletionReason.RETENTION_RULE,
        cvUrl: null,
        cvPendingDelete: false,
      });
      expect(purged.deletedAt?.toISOString()).toBe(at0315('2027-08-05').toISOString());
      expect(await db.recruitmentApplicationAnswer.count({ where: { applicationId: a } })).toBe(0);
      expect(await db.recruitmentApplicationNote.count({ where: { applicationId: a } })).toBe(0);
      expect(await db.recruitmentApplicationRating.count({ where: { applicationId: a } })).toBe(0);
      expect(await files.readUrl(cvA)).toBeNull();
      const [entry, ...more] = await purgeEntries(a);
      expect(more).toEqual([]);
      expect(entry).toMatchObject({ actorId: null, entityLabel: purged.reference });
      expect(JSON.stringify(entry.changes)).toContain(ApplicationDeletionReason.RETENTION_RULE);
      expect(JSON.stringify([entry.changes, entry.meta])).not.toContain('Nour');
      expect((await lastRun()).summary).toMatch(/^purged \d+; CV files deleted \d+; CV deletions retried \d+; orphan files deleted \d+; failed 0$/);
      // The screen: the bare line, no actions.
      expect(await detail(a)).toMatchObject({ deletionReason: 'RETENTION_RULE', fullName: null, cv: null, notes: [], answers: [] });
      expect((await row(b)).deletedAt).toBeNull();

      await runAt(at0315('2027-08-06'));
      expect((await row(b)).deletionReason).toBe(ApplicationDeletionReason.RETENTION_RULE);
      expect((await row(c)).deletedAt).toBeNull();

      await runAt(at0315('2028-02-28'));
      expect((await row(c)).deletedAt).toBeNull();
      await runAt(at0315('2028-02-29'));
      expect((await row(c)).deletedAt?.toISOString()).toBe(at0315('2028-02-29').toISOString());

      // Idempotent: a second run that night writes nothing more.
      expect(await runAt(winter('2028-02-29T03:45:00'))).toBe('success');
      for (const id of [a, b, c]) expect(await purgeEntries(id)).toHaveLength(1);
    });

    it('S30 / E41 — hired (with and without an employee record) and in progress on a closed job, however old: never purged; a reopened one waits for its next decision', async () => {
      const job = await openJob();
      clock = winter('2027-01-02T10:00:00');
      const hired = await apply(job);
      const inProgress = await apply(job);
      const reopened = await apply(job);
      clock = winter('2027-01-15T10:00:00');
      await move(hired, 'NEW', 'SHORTLISTED');
      await move(hired, 'SHORTLISTED', 'INTERVIEW');
      await move(hired, 'INTERVIEW', 'OFFER');
      await move(hired, 'OFFER', 'HIRED');
      clock = winter('2027-02-01T10:00:00');
      await reject(reopened, 'NEW');
      clock = summer('2027-07-20T10:00:00');
      await reopen(reopened);
      await move(reopened, 'NEW', 'SHORTLISTED');
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);

      await runAt(at0315('2027-09-01'));
      await runAt(at0315('2030-01-01'));
      for (const id of [hired, inProgress, reopened]) {
        expect((await row(id)).deletedAt).toBeNull();
        expect(await purgeEntries(id)).toEqual([]);
      }
      expect((await row(reopened)).decidedAt).toBeNull();
    });

    it('E39 / G-8 — reopened before due and rejected again later: the clock runs from the latest rejection; an "applied again" doesn’t restart it', async () => {
      const job = await openJob();
      clock = winter('2027-01-10T10:00:00');
      const email = `${unique('again')}@mail.test`;
      const twice = await apply(job);
      const again = await apply(job, { email });
      clock = winter('2027-02-01T10:00:00');
      await reject(twice, 'NEW');
      await reject(again, 'NEW');
      // The same applicant sends again while rejected (5 Jun): counted, the clock unchanged.
      clock = summer('2027-06-05T10:00:00');
      await apply(job, { email });
      expect(await row(again)).toMatchObject({ appliedAgainCount: 1, decidedAt: winter('2027-02-01T10:00:00') });
      clock = summer('2027-07-20T10:00:00');
      await reopen(twice);
      clock = summer('2027-07-25T10:00:00');
      await reject(twice, 'NEW');

      await runAt(at0315('2027-08-01'));
      expect((await row(twice)).deletedAt).toBeNull();
      expect((await row(again)).deletedAt).not.toBeNull();
      await runAt(at0315('2028-01-24'));
      expect((await row(twice)).deletedAt).toBeNull();
      await runAt(at0315('2028-01-25'));
      expect((await row(twice)).deletedAt).not.toBeNull();
    });

    it('S31 / E40 — retention 6 → 12 (an entry, a new notice version, an open form asked again; 0 and 37 refused): not purged on 10 Aug 2027, purged on 10 Feb 2028; then 12 → 3 purges all past 3 months the next night', async () => {
      const job = await openJob();
      clock = winter('2027-02-01T10:00:00');
      const a = await apply(job);
      const b = await apply(job);
      clock = winter('2027-02-10T10:00:00');
      await reject(a, 'NEW');
      clock = summer('2027-06-01T10:00:00');
      await reject(b, 'NEW');

      const before = await settings();
      for (const bad of [0, 37, 6.5]) {
        expect((await putSettings({ retentionMonths: bad }).expect(400)).body.error).toBe(ErrorCode.VALIDATION_FAILED);
      }
      const saved = (await putSettings({ retentionMonths: 12 }).expect(200)).body.data as RecruitmentSettings;
      expect(saved).toMatchObject({ retentionMonths: 12, privacyNoticeVersion: before.privacyNoticeVersion + 1 });
      const [entry] = await db.auditEntry.findMany({
        where: { action: 'recruitment.settings.update' },
        orderBy: { seq: 'desc' },
        take: 1,
      });
      expect(entry.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'recruitment.retention.months', before: 6, after: 12 }),
          expect.objectContaining({
            field: 'recruitment.privacyNotice.version',
            before: before.privacyNoticeVersion,
            after: before.privacyNoticeVersion + 1,
          }),
        ]),
      );
      // A form opened before the change (the old version) is asked to consent again.
      const failure = await apply(job, { version: before.privacyNoticeVersion }).catch((e: { code?: string }) => e);
      expect((failure as { code?: string }).code).toBe(ErrorCode.PRIVACY_NOTICE_CHANGED);

      await runAt(at0315('2027-08-10'));
      expect((await row(a)).deletedAt).toBeNull();
      await runAt(at0315('2028-02-09'));
      expect((await row(a)).deletedAt).toBeNull();
      await runAt(at0315('2028-02-10'));
      expect((await row(a)).deletedAt).not.toBeNull();
      expect((await row(b)).deletedAt).toBeNull(); // due 1 Jun 2028 under 12 months

      // 12 → 3: the next night deletes everything now past 3 months (b: rejected 1 Jun 2027).
      await putSettings({ retentionMonths: 3 }).expect(200);
      await runAt(at0315('2028-02-11'));
      expect((await row(b)).deletedAt).not.toBeNull();
      await putSettings({ retentionMonths: 6 }).expect(200);
    });

    it('E42 / S19 — the CV won’t delete (disk error): the record is cleared and the file marked, the run fails naming it; the next night retries, deletes it and clears the link', async () => {
      const job = await openJob();
      clock = winter('2027-03-01T10:00:00');
      const a = await apply(job);
      await reject(a, 'NEW');
      const cvUrl = (await row(a)).cvUrl!;
      // A folder where the file was: deleting it fails as a disk error would.
      rmSync(cvPath(cvUrl), { force: true });
      mkdirSync(cvPath(cvUrl));

      expect(await runAt(at0315('2027-09-01'))).toBe('failed');
      expect(await row(a)).toMatchObject({ fullName: null, cvPendingDelete: true, cvUrl });
      expect(await purgeEntries(a)).toHaveLength(1);
      const failed = await lastRun();
      expect(failed.status).toBe('failed');
      expect(failed.error?.split('\n')[0]).toMatch(/^(JobRunFailedError: )?Retention purge failed for \d+ item\(s\): /);
      expect(failed.error?.split('\n')[0]).toContain(`cv ${a}`);
      expect(failed.summary).toMatch(/failed [1-9]/);
      // Nobody can open it meanwhile (deleted).
      expect((await detail(a)).cv).toBeNull();

      // Fixed by the next night: retried, the link cleared; no second purge entry.
      rmSync(cvPath(cvUrl), { recursive: true, force: true });
      expect(await runAt(at0315('2027-09-02'))).toBe('success');
      expect(await row(a)).toMatchObject({ cvUrl: null, cvPendingDelete: false });
      expect((await lastRun()).summary).toMatch(/CV deletions retried [1-9]/);
      expect(await purgeEntries(a)).toHaveLength(1);
    });

    it('the orphan sweep: an old file no application points at is deleted and counted; a fresh one and a referenced one are kept', async () => {
      const job = await openJob();
      clock = winter('2027-03-01T10:00:00');
      const live = await apply(job);
      const referenced = (await row(live)).cvUrl!;
      // The real clock: other suites' files, written minutes ago, stay younger than the grace period.
      const now = new Date();
      const oldName = `${unique('orphan-old').replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
      const freshName = `${unique('orphan-fresh').replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
      strayFiles.push(oldName, freshName);
      const oldUrl = await files.save(RECRUITMENT_CV_FOLDER, oldName, PDF);
      const freshUrl = await files.save(RECRUITMENT_CV_FOLDER, freshName, PDF);
      const set = (url: string, ms: number) => utimesSync(cvPath(url), new Date(now.getTime() - ms), new Date(now.getTime() - ms));
      set(oldUrl, 25 * 3_600_000);
      set(freshUrl, 3_600_000);
      set(referenced, 300 * 24 * 3_600_000);

      expect(await runAt(now)).toBe('success');
      expect(await files.readUrl(oldUrl)).toBeNull();
      expect(await files.readUrl(freshUrl)).not.toBeNull();
      expect(await files.readUrl(referenced)).not.toBeNull();
      expect((await lastRun()).summary).toMatch(/orphan files deleted 1;/);
      // Gone again before the next runs, which look from 2027 (every leftover old by then).
      await files.discard(freshUrl);
    });

    it('the safety valve: the database knows none of the stored files (restored behind the uploads, the wrong DATABASE_URL) — nothing deleted, the run fails with the counts', async () => {
      const job = await openJob();
      clock = winter('2027-03-01T10:00:00');
      const live = await apply(job);
      const cv = (await row(live)).cvUrl!;
      const stored = (await files.listWithTimes(RECRUITMENT_CV_FOLDER)).length;
      // What such a database answers: no application points at any CV.
      jest.spyOn(app.get(RetentionRepository), 'cvUrlsInUse').mockResolvedValueOnce(new Set());

      expect(await runAt(new Date(Date.now() + 2 * 24 * 3_600_000))).toBe('failed');
      const run = await lastRun();
      expect(run.error?.split('\n')[0]).toContain(`orphan sweep skipped: no application points at any of the ${stored} stored file(s)`);
      expect(run.summary).toContain(`orphan files deleted 0; failed 1; orphan sweep skipped (${stored} held)`);
      expect(await files.readUrl(cv)).not.toBeNull();
      expect((await files.listWithTimes(RECRUITMENT_CV_FOLDER)).length).toBe(stored);
    });

    it('a CV link that isn’t a stored file’s address is never cleared silently: the record stays marked and the run reports it', async () => {
      const job = await openJob();
      clock = winter('2027-03-02T10:00:00');
      const a = await apply(job);
      await reject(a, 'NEW');
      const realCv = (await row(a)).cvUrl!;
      await db.recruitmentApplication.update({ where: { id: a }, data: { cvUrl: '/files/not a folder/cv.pdf' } });
      rmSync(cvPath(realCv), { force: true });

      expect(await runAt(at0315('2027-09-02'))).toBe('failed');
      expect(await row(a)).toMatchObject({ fullName: null, cvPendingDelete: true, cvUrl: '/files/not a folder/cv.pdf' });
      const run = await lastRun();
      expect(run.error?.split('\n')[0]).toContain(`cv ${a}`);
      expect(run.error).toContain('CvNotOursError');
      expect(run.error).not.toContain('not a folder');
      // Tidy for the runs after this one: the link is cleared by hand.
      await db.recruitmentApplication.update({ where: { id: a }, data: { cvUrl: null, cvPendingDelete: false } });
    });

    it('E43 — run twice at once (two containers): the advisory lock lets one run, the other is skipped', async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const retention = app.get(RetentionRepository);
      const original = retention.pendingCvDeletes.bind(retention);
      const spy = jest.spyOn(retention, 'pendingCvDeletes').mockImplementationOnce(async () => {
        await gate;
        return original();
      });
      jest.spyOn(purgeJob, 'now').mockReturnValue(at0315('2027-12-01'));
      const first = app.get(JobRunner).run(RECRUITMENT_PURGE_JOB);
      // Wait until the first run holds the lock and is inside the job.
      while (spy.mock.calls.length === 0) await new Promise((r) => setTimeout(r, 10));
      expect(await app.get(JobRunner).run(RECRUITMENT_PURGE_JOB)).toBe('skipped');
      release();
      expect(await first).toBe('success');
    });
  });

  describe('Settings → Recruitment (T7; the screen is T13)', () => {
    it('read by every recruitment role (an HR officer: read-only), changed only with recruitment.settings.edit; no recruitment key → 403', async () => {
      const current = await settings();
      expect(Object.keys(current).sort()).toEqual(
        [
          'captchaEnabled',
          'careersIntroAr',
          'careersIntroEn',
          'perIpEmailPerHour',
          'perIpPerHour',
          'privacyNoticeAr',
          'privacyNoticeEn',
          'privacyNoticeVersion',
          'retentionMonths',
        ].sort(),
      );
      expect(await as(mona, settings)).toEqual(current);
      await as(mona, () => putSettings({ careersIntroEn: 'Join us' }).expect(403));
      await as(outsider, () => http(app).get('/recruitment/settings').expect(403));
      expect(await settings()).toEqual(current);
    });

    it('G-13 / S26 — editing the notice makes a new version; the intro, CAPTCHA and limits don’t; the same values again write nothing', async () => {
      const before = await settings();
      const notice = `${before.privacyNoticeEn}\n\n(${unique('edited')})`;
      const after = (await putSettings({ privacyNoticeEn: notice }).expect(200)).body.data as RecruitmentSettings;
      expect(after).toMatchObject({ privacyNoticeEn: notice, privacyNoticeVersion: before.privacyNoticeVersion + 1 });

      const other = (
        await putSettings({ careersIntroEn: 'Join our school', careersIntroAr: 'انضم إلينا', captchaEnabled: true, perIpPerHour: 80, perIpEmailPerHour: 5 }).expect(200)
      ).body.data as RecruitmentSettings;
      expect(other).toMatchObject({ captchaEnabled: true, perIpPerHour: 80, perIpEmailPerHour: 5, privacyNoticeVersion: after.privacyNoticeVersion });

      const entriesBefore = await db.auditEntry.count({ where: { action: 'recruitment.settings.update' } });
      await putSettings({ privacyNoticeEn: notice, captchaEnabled: true }).expect(200);
      expect(await db.auditEntry.count({ where: { action: 'recruitment.settings.update' } })).toBe(entriesBefore);
      expect((await settings()).privacyNoticeVersion).toBe(after.privacyNoticeVersion);

      for (const bad of [{ perIpPerHour: 9 }, { perIpEmailPerHour: 21 }, { privacyNoticeEn: '' }, { careersIntroEn: 'x'.repeat(1001) }]) {
        await putSettings(bad).expect(400);
      }
      // Back as it was (each a new version where the notice changes).
      await putSettings({
        privacyNoticeEn: before.privacyNoticeEn,
        careersIntroEn: before.careersIntroEn,
        careersIntroAr: before.careersIntroAr,
        captchaEnabled: before.captchaEnabled,
        perIpPerHour: before.perIpPerHour,
        perIpEmailPerHour: before.perIpEmailPerHour,
      }).expect(200);
    });
  });

  describe('S35 — the time walk’s purge step', () => {
    it('rejected after the offer on 12 Apr 2027: still whole on 11 Oct; the 03:15 run on 12 Oct leaves the bare line; Activity finds it by reference only; a second run adds nothing', async () => {
      const job = await openJob();
      clock = winter('2027-03-10T11:00:00');
      const id = await apply(job, { fullName: 'Nour Timewalk' });
      clock = winter('2027-03-15T10:00:00');
      await move(id, 'NEW', 'SHORTLISTED');
      clock = winter('2027-03-22T10:00:00');
      await move(id, 'SHORTLISTED', 'INTERVIEW');
      await http(app).put(`/recruitment/applications/${id}/rating`).send({ stars: 4 }).expect(200);
      await http(app).post(`/recruitment/applications/${id}/notes`).send({ text: 'Strong lesson plan' }).expect(201);
      clock = winter('2027-04-05T10:00:00');
      await move(id, 'INTERVIEW', 'OFFER');
      clock = winter('2027-04-12T10:00:00');
      await reject(id, 'OFFER', 'DECLINED_AFTER_OFFER');
      clock = winter('2027-04-20T10:00:00');
      await http(app).post(`/recruitment/jobs/${job.id}/close`).expect(200);
      await http(app).post(`/recruitment/jobs/${job.id}/archive`).expect(200);
      const reference = (await row(id)).reference;

      await runAt(at0315('2027-10-11'));
      expect(await detail(id)).toMatchObject({ fullName: 'Nour Timewalk', deletedAt: null });

      await runAt(at0315('2027-10-12'));
      const bare = await detail(id);
      expect(bare).toMatchObject({
        reference,
        fullName: null,
        email: null,
        phone: null,
        stage: 'REJECTED',
        rejectionReason: 'DECLINED_AFTER_OFFER',
        deletionReason: 'RETENTION_RULE',
        deletedAt: at0315('2027-10-12').toISOString(),
        cv: null,
        notes: [],
        answers: [],
      });
      expect(bare.ratings.count).toBe(0);

      const activity = async (q: string) =>
        ((await http(app).get('/audit').query({ q, limit: 100 }).expect(200)).body.data as { entityId: string; action: string }[]).filter(
          (e) => e.entityId === id,
        );
      expect(await activity('Nour Timewalk')).toEqual([]);
      const history = (await activity(reference)).map((e) => e.action);
      expect(history).toEqual(expect.arrayContaining(['recruitment.application.move', 'recruitment.application.purge']));

      await runAt(at0315('2027-10-12'));
      expect(await purgeEntries(id)).toHaveLength(1);
    });
  });
});
