import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import {
  AUTH_COOKIES,
  JobQuestionType,
  type CreateEmployeeRequest,
  type Employee,
  type Job,
  type Role,
  type UserAccount,
} from '@school-erp/shared';
import { FileFolders, FileStorageService, PUBLIC_FILE_FOLDERS, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { ApplicationIntakeService } from '../src/modules/recruitment/applications/services/application-intake.service';
import { http, unique } from './helpers';
import { ANONYMOUS_HEADER, createAppAsTestUser } from './helpers/as-test-user';
import { deleteEmployees } from './helpers/employees';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Files follow their record (docs/ARCHITECTURE.md → Security): an employee photo opens for whoever
 * may see that employee — `hr.employees.view` and its scope — and for the employee themselves;
 * anyone else gets 404, as for the employee. The test user (HR admin) makes everything through the
 * API; each reader is a real account that signs in and sets its own password through the API, and
 * opens files with its session cookie. `/files/…` is checked by FilesAccessMiddleware (a real
 * session) before any guard, so the test user's stand-in guard can't stand in for a reader here.
 *
 *   inA  (stage A)  ← linked to the stage head (hr.employees.view, own_stage)
 *   inA2 (stage A)
 *   inB  (stage B)  ← linked to the self user (hr.employees.view, self)
 *   the "all" reader: hr.employees.view at scope all; "none": no permission at all.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const TEMPORARY = 'a-temporary-password-1';
const OWN = 'my-own-password-123';

/** `name=value; …` for the session cookies a response set. */
function sessionCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : [];
  return list
    .map((c) => c.split(';')[0] ?? '')
    .filter((pair) => pair.startsWith(`${AUTH_COOKIES.access}=`) || pair.startsWith(`${AUTH_COOKIES.refresh}=`))
    .join('; ');
}

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('file access follows the record (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  const made = { stages: [] as string[], departments: [] as string[], jobTitles: [] as string[], employees: [] as string[], roles: [] as string[], users: [] as string[] };
  const photo = { inA: '', inA2: '', inB: '' };
  const session = { stageHead: '', self: '', all: '', none: '' };

  /** GET as a signed-in reader (their cookie, through the real auth). */
  const as = (cookie: string, url: string) => http(app).get(url).set(ANONYMOUS_HEADER, '1').set('Cookie', cookie);
  const status = async (cookie: string, url: string) => (await as(cookie, url)).status;

  /** A reader: made by the admin, signs in, sets their own password, signs in again. */
  const reader = async (employeeId: string | null, roleIds: string[]): Promise<string> => {
    const email = `${unique('files')}@school.test`.toLowerCase();
    const u = (
      await http(app).post('/users').send({ name: unique('Reader'), email, password: TEMPORARY, roleIds, employeeId }).expect(201)
    ).body.data as UserAccount;
    made.users.push(u.id);
    const first = await http(app).post('/auth/login').set(ANONYMOUS_HEADER, '1').send({ email, password: TEMPORARY }).expect(200);
    await http(app)
      .post('/account/password')
      .set(ANONYMOUS_HEADER, '1')
      .set('Cookie', sessionCookie(first))
      .send({ newPassword: OWN })
      .expect(204);
    const signedIn = await http(app).post('/auth/login').set(ANONYMOUS_HEADER, '1').send({ email, password: OWN }).expect(200);
    return sessionCookie(signedIn);
  };

  beforeAll(async () => {
    ({ app } = await createAppAsTestUser());
    db = app.get(DatabaseService);

    const stage = async () => {
      const id = (await http(app).post('/stages').send({ nameEn: unique('Stage'), nameAr: unique('مرحلة') }).expect(201)).body.data.id as string;
      made.stages.push(id);
      return id;
    };
    const [stageA, stageB] = [await stage(), await stage()];
    const departmentId = (await http(app).post('/hr/departments').send({ nameEn: unique('D'), nameAr: unique('ق') }).expect(201)).body.data.id as string;
    const jobTitleId = (await http(app).post('/hr/job-titles').send({ nameEn: unique('T'), nameAr: unique('و') }).expect(201)).body.data.id as string;
    made.departments.push(departmentId);
    made.jobTitles.push(jobTitleId);

    const employeeWithPhoto = async (stageId: string): Promise<{ id: string; photoUrl: string }> => {
      const body: CreateEmployeeRequest = {
        nameEn: unique('Employee'),
        nameAr: unique('موظف'),
        gender: 'MALE',
        dateOfBirth: '1990-01-01',
        phone: '01000000000',
        hireDate: '2022-09-01',
        stageId,
        departmentId,
        jobTitleId,
        workSystem: 'FULL_TIME',
        basicSalary: 1_000_000,
      };
      const e = (await http(app).post('/hr/employees').send(body).expect(201)).body.data as Employee;
      made.employees.push(e.id);
      const withPhoto = (
        await http(app).post(`/hr/employees/${e.id}/photo`).attach('file', PNG, { filename: 'p.png', contentType: 'image/png' }).expect(200)
      ).body.data as Employee;
      return { id: e.id, photoUrl: withPhoto.photoUrl ?? '' };
    };
    const inA = await employeeWithPhoto(stageA);
    const inA2 = await employeeWithPhoto(stageA);
    const inB = await employeeWithPhoto(stageB);
    Object.assign(photo, { inA: inA.photoUrl, inA2: inA2.photoUrl, inB: inB.photoUrl });

    const role = async (scope: string) => {
      const r = (
        await http(app).post('/roles').send({ nameEn: unique('Role'), nameAr: unique('دور'), permissions: [{ key: 'hr.employees.view', scope }] }).expect(201)
      ).body.data as Role;
      made.roles.push(r.id);
      return r.id;
    };
    session.stageHead = await reader(inA.id, [await role('own_stage')]);
    session.self = await reader(inB.id, [await role('self')]);
    session.all = await reader(null, [await role('all')]);
    session.none = await reader(null, []);
  });

  afterAll(async () => {
    const emails = (await db.user.findMany({ where: { id: { in: made.users } }, select: { email: true } })).map((u) => u.email);
    await db.loginAttempt.deleteMany({ where: { email: { in: emails } } });
    await db.user.deleteMany({ where: { id: { in: made.users } } }); // tokens cascade
    await db.role.deleteMany({ where: { id: { in: made.roles } } });
    await deleteEmployees(db, { where: { id: { in: made.employees } } });
    await db.department.deleteMany({ where: { id: { in: made.departments } } });
    await db.jobTitle.deleteMany({ where: { id: { in: made.jobTitles } } });
    await db.stage.deleteMany({ where: { id: { in: made.stages } } });
    await app.close();
  });

  // isolation: GET /files/:folder/:name
  it('a stage head opens the photos of their stage’s employees; another stage’s → 404, like the employee', async () => {
    expect(await status(session.stageHead, photo.inA)).toBe(200);
    expect(await status(session.stageHead, photo.inA2)).toBe(200);
    expect(await status(session.stageHead, photo.inB)).toBe(404);
    // The same, spelled out as the route (the S17 scan reads the request).
    const [, , folder, name] = photo.inB.split('/');
    await http(app).get(`/files/${folder}/${name}`).set(ANONYMOUS_HEADER, '1').set('Cookie', session.stageHead).expect(404);
    const res = await as(session.stageHead, photo.inA2);
    expect(res.headers).toMatchObject({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-type': 'image/png' });
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('a self-scope user opens their own photo only', async () => {
    expect(await status(session.self, photo.inB)).toBe(200);
    expect(await status(session.self, photo.inA)).toBe(404);
  });

  it('no view permission: nothing but 404 (and no hint the file exists)', async () => {
    const real = await as(session.none, photo.inA);
    const missing = await as(session.none, '/files/employee-photos/nobody-0000.png');
    expect(real.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(real.body.error).toBe(missing.body.error);
  });

  it('scope all opens every photo', async () => {
    for (const url of Object.values(photo)) expect(await status(session.all, url)).toBe(200);
  });

  it('signed out → 401 (who you are comes first); signed in, an unknown folder → 404; the logo stays public', async () => {
    await http(app).get(photo.inA).set(ANONYMOUS_HEADER, '1').expect(401);
    await http(app).get('/files/contracts/contract.pdf').set(ANONYMOUS_HEADER, '1').expect(401);
    expect(await status(session.all, '/files/contracts/contract.pdf')).toBe(404);
    expect(await status(session.all, '/files/payslips/a.pdf')).toBe(404);
    const logo = (
      await http(app).post('/settings/school/logo').attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' }).expect(201)
    ).body.data.logoUrl as string;
    await http(app).get(logo).set(ANONYMOUS_HEADER, '1').expect(200);
  });

  it('a replaced photo belongs to nobody: its old URL → 404 even at scope all', async () => {
    const id = made.employees[1] ?? '';
    await http(app).post(`/hr/employees/${id}/photo`).attach('file', PNG, { filename: 'new.png', contentType: 'image/png' }).expect(200);
    expect(await status(session.all, photo.inA2)).toBe(404);
  });

  /*
   * CVs (docs/ARCHITECTURE.md → Security → Files follow their record; recruitment spec → Who can open
   * CVs) over real HTTP: `GET /files/recruitment-cvs/:name` with each reader's own session, for CVs
   * stored by the real intake (`ApplicationIntakeService.submit`, what the website's internal API
   * calls). A sensitive folder: `recruitment.applications.view` covering the job's stage, never one's
   * own application, never a deleted one; anything else 404 with no entry; each opening is one
   * `recruitment.application.cv_open` entry.
   *
   *   the job is on stage A ← headA (stage head of A: may open), headB (stage head of B: may not);
   *   hr (HR manager); mine (HR officer whose employee's phone is one applicant's)
   */
  describe('recruitment CVs over HTTP', () => {
    const PDF = readFileSync(join(__dirname, 'fixtures/cv/cv.pdf'));
    const DOCX = readFileSync(join(__dirname, 'fixtures/cv/cv.docx'));
    const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const jobIds: string[] = [];
    const cvReader = { hr: '', headA: '', headB: '', mine: '' };
    const none = { id: '', url: '', reference: '' };
    const cv = { pdf: none, docx: none, mine: none };
    let job: Job;
    let notice: number;
    let hrUserId = '';
    let phoneSeq = 0;
    /** A distinct Egyptian mobile number per person (11 digits). */
    const nextPhone = () => `0106${String(Date.now() % 100_000).padStart(5, '0')}${String(phoneSeq++ % 100).padStart(2, '0')}`;

    /** GET with a session (or none) and the raw bytes as the body (supertest parses only text and JSON). */
    const raw = async (cookie: string | null, url: string) => {
      let req = http(app)
        .get(url)
        .set(ANONYMOUS_HEADER, '1')
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      if (cookie) req = req.set('Cookie', cookie);
      const res = await req;
      return { status: res.status, headers: res.headers as Record<string, string>, body: res.body as Buffer };
    };
    /** Whether a response carries any stored file's bytes. */
    const leaks = (body: Buffer) => body.includes(PDF) || body.includes(DOCX) || body.includes(PNG);
    const opens = (applicationId: string) =>
      db.auditEntry.count({ where: { entityId: applicationId, action: 'recruitment.application.cv_open' } });
    /** Every audit entry the HR reader has made — whatever any folder's `onOpen` records, not only `cv_open`. */
    const hrEntries = () => db.auditEntry.count({ where: { actorId: hrUserId } });
    const roleId = async (key: string) => (await db.role.findUniqueOrThrow({ where: { key }, select: { id: true } })).id;
    const employee = async (stageId: string, phone: string) => {
      const body: CreateEmployeeRequest = {
        nameEn: unique('Staff'),
        nameAr: unique('موظف'),
        gender: 'MALE',
        dateOfBirth: '1990-01-01',
        phone,
        hireDate: '2022-09-01',
        stageId,
        departmentId: made.departments[0] ?? '',
        jobTitleId: made.jobTitles[0] ?? '',
        workSystem: 'FULL_TIME',
        basicSalary: 1_000_000,
      };
      const id = ((await http(app).post('/hr/employees').send(body).expect(201)).body.data as Employee).id;
      made.employees.push(id);
      return id;
    };
    /** One application through the real intake, with `file` as its CV. */
    const apply = async (file: Buffer, phone = nextPhone()) => {
      const email = `${unique('applicant')}@mail.test`.toLowerCase();
      await app.get(ApplicationIntakeService).submit({
        publicId: job.publicId,
        application: {
          fullName: 'Nour Hassan',
          phone,
          email,
          answers: [{ questionId: job.questions[0]?.id ?? '', value: true }],
          consent: true,
          privacyNoticeVersion: notice,
          language: 'en',
        },
        cv: file,
        actor: null,
      });
      const row = await db.recruitmentApplication.findFirstOrThrow({
        where: { jobId: job.id, emailNorm: email },
        select: { id: true, cvUrl: true, reference: true },
      });
      expect(row.cvUrl).toMatch(/^\/files\/recruitment-cvs\/[0-9a-f-]{36}\.(pdf|docx)$/);
      return { id: row.id, url: row.cvUrl ?? '', reference: row.reference };
    };

    beforeAll(async () => {
      const [stageA = '', stageB = ''] = made.stages;
      notice = (await app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];
      const deadline = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
      const created = (
        await http(app)
          .post('/recruitment/jobs')
          .send({
            titleEn: unique('Maths teacher'),
            titleAr: unique('معلم رياضيات'),
            departmentId: made.departments[0],
            stageId: stageA,
            employmentType: 'FULL_TIME',
            openings: 1,
            deadline,
            descriptionEn: 'Teach maths.',
            questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
          })
          .expect(201)
      ).body.data as Job;
      jobIds.push(created.id);
      job = (await http(app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;

      const minePhone = nextPhone();
      cv.pdf = await apply(PDF);
      cv.docx = await apply(DOCX);
      cv.mine = await apply(PDF, minePhone);

      cvReader.hr = await reader(null, [await roleId('hr_manager')]);
      hrUserId = made.users[made.users.length - 1] ?? '';
      cvReader.headA = await reader(await employee(stageA, nextPhone()), [await roleId('stage_head')]);
      cvReader.headB = await reader(await employee(stageB, nextPhone()), [await roleId('stage_head')]);
      cvReader.mine = await reader(await employee(stageA, minePhone), [await roleId('hr_officer')]);
    });

    afterAll(async () => {
      const files = app.get(FileStorageService);
      const rows = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
      for (const r of rows) if (r.cvUrl) await files.remove(r.cvUrl);
      await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: rows.map((r) => r.id) } } });
      await db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
      await db.notification.deleteMany({ where: { recipientKind: 'user', recipientId: { in: made.users }, type: { startsWith: 'recruitment.' } } });
      await db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
    });

    it('signed out → 401: no bytes, no entry', async () => {
      const res = await raw(null, cv.pdf.url);
      expect(res.status).toBe(401);
      expect(leaks(res.body)).toBe(false);
      expect(await opens(cv.pdf.id)).toBe(0);
    });

    it('signed in without recruitment.applications.view → 404, no bytes, no entry', async () => {
      for (const cookie of [session.none, session.all]) {
        const res = await raw(cookie, cv.pdf.url);
        expect(res.status).toBe(404);
        expect(leaks(res.body)).toBe(false);
      }
      expect(await opens(cv.pdf.id)).toBe(0);
    });

    it('a stage head whose stages don’t include the job’s → 404, no entry', async () => {
      const res = await raw(cvReader.headB, cv.pdf.url);
      expect(res.status).toBe(404);
      expect(leaks(res.body)).toBe(false);
      expect(await opens(cv.pdf.id)).toBe(0);
    });

    it('the stage head of the job’s stage → 200: the bytes, PDF, private no-store, sandboxed, saved as APP-nnnn.pdf; one entry', async () => {
      const res = await raw(cvReader.headA, cv.pdf.url);
      expect(res.status).toBe(200);
      expect(res.body.equals(PDF)).toBe(true);
      expect(res.headers['content-type']).toMatch(/^application\/pdf\b/);
      expect(res.headers).toMatchObject({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.headers['content-security-policy']).toContain('sandbox');
      expect(cv.pdf.reference).toMatch(/^APP-\d+$/);
      expect(res.headers['content-disposition']).toBe(`inline; filename="${cv.pdf.reference}.pdf"`);
      expect(await opens(cv.pdf.id)).toBe(1);
    });

    it('one’s own application (their employee’s phone is the applicant’s) → 404, no entry; another applicant’s opens', async () => {
      const res = await raw(cvReader.mine, cv.mine.url);
      expect(res.status).toBe(404);
      expect(leaks(res.body)).toBe(false);
      expect(await opens(cv.mine.id)).toBe(0);
      expect((await raw(cvReader.mine, cv.pdf.url)).status).toBe(200);
    });

    it('a .docx is always a download (attachment, APP-nnnn.docx), never shown inline', async () => {
      const res = await raw(cvReader.hr, cv.docx.url);
      expect(res.status).toBe(200);
      expect(res.body.equals(DOCX)).toBe(true);
      expect(res.headers['content-type']).toBe(DOCX_TYPE);
      expect(res.headers['content-disposition']).toBe(`attachment; filename="${cv.docx.reference}.docx"`);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(await opens(cv.docx.id)).toBe(1);
    });

    it('path tricks never reach another file: encoded climbs, an unknown folder, another folder’s file, a guessed name → 404', async () => {
      const cvName = cv.pdf.url.split('/').pop() ?? '';
      const photoName = photo.inA.split('/').pop() ?? '';
      // HR opens this CV and every employee photo, so each 404 below is the path refused, not the reader.
      expect((await raw(cvReader.hr, cv.pdf.url)).status).toBe(200);
      expect((await raw(cvReader.hr, photo.inA)).status).toBe(200);
      const before = await opens(cv.pdf.id);
      const entriesBefore = await hrEntries();
      const tricks = [
        `/files/recruitment-cvs/..%2Femployee-photos%2F${photoName}`,
        `/files/recruitment-cvs/..%2F..%2F..%2Fpackage.json`,
        `/files/recruitment-cvs/%2E%2E%2Frecruitment-cvs%2F${cvName}`,
        `/files/employee-photos/..%2Frecruitment-cvs%2F${cvName}`,
        `/files/unknown-folder/${cvName}`,
        `/files/RECRUITMENT-CVS/${cvName}`,
        `/files/recruitment-cvs/${photoName}`,
        `/files/employee-photos/${cvName}`,
        `/files/recruitment-cvs/${randomUUID()}.pdf`,
        `/files/recruitment-cvs/${cvName.replace(/\.pdf$/, '.docx')}`,
        `/files/recruitment-cvs/${cvName}%00.png`,
      ];
      for (const url of tricks) {
        const res = await raw(cvReader.hr, url);
        expect({ url, status: res.status }).toEqual({ url, status: 404 });
        expect(leaks(res.body)).toBe(false);
      }
      expect(await opens(cv.pdf.id)).toBe(before);
      // No folder recorded an opening (employee photos included): not one new entry by this reader.
      expect(await hrEntries()).toBe(entriesBefore);
    });

    it('a NUL, other control characters or an overlong name, in the name or the folder, of every registered folder and the public ones → 404 (never 500), no bytes, no entry', async () => {
      const cvName = cv.pdf.url.split('/').pop() ?? '';
      const stem = cvName.replace(/\.pdf$/, '');
      const folders = app.get(FileFolders).registered();
      // The registry is read at run time, so a folder added later is covered without touching this test.
      expect(folders).toEqual(expect.arrayContaining(['recruitment-cvs', 'employee-photos']));
      const before = await opens(cv.pdf.id);
      const entriesBefore = await hrEntries();
      const names = (folder: string) => [
        `${cvName}%00.png`,
        `${stem}%00.pdf`,
        '%00',
        `%00${cvName}`,
        ...['%01', '%09', '%0A', '%0D', '%1B', '%1F', '%7F'].map((c) => `${stem}${c}.pdf`),
        `${'a'.repeat(102)}.pdf`,
        `${'a'.repeat(5000)}.pdf`,
        // The same with a real name in the folder part instead.
        ...(folder === 'recruitment-cvs' ? [] : [`..%2Frecruitment-cvs%2F${cvName}%00`]),
      ];
      const urls = [
        ...folders.flatMap((folder) => [
          ...names(folder).map((n) => `/files/${folder}/${n}`),
          `/files/${folder}%00/${cvName}`,
          `/files/%00${folder}/${cvName}`,
          `/files/${folder}%0A/${cvName}`,
          `/files/${'a'.repeat(41)}/${cvName}`,
        ]),
        ...PUBLIC_FILE_FOLDERS.flatMap((folder) => names(folder).map((n) => `/files/${folder}/${n}`)),
        '/files/%00/%00',
      ];
      for (const url of urls) {
        const res = await raw(cvReader.hr, url);
        expect({ url: url.slice(0, 120), status: res.status }).toEqual({ url: url.slice(0, 120), status: 404 });
        expect(leaks(res.body)).toBe(false);
      }
      // Signed out: 401 first (who you are), never a 500 either.
      for (const folder of folders) expect((await raw(null, `/files/${folder}/${cvName}%00.png`)).status).toBe(401);
      expect(await opens(cv.pdf.id)).toBe(before);
      // Whatever a folder's onOpen records, nothing was recorded for any of these.
      expect(await hrEntries()).toBe(entriesBefore);
    });

    it('a deleted (purged) application’s CV → 404 for everyone, HR included; no entry', async () => {
      const gone = await apply(PDF);
      expect((await raw(cvReader.hr, gone.url)).status).toBe(200);
      await http(app).post(`/recruitment/applications/${gone.id}/reject`).send({ fromStage: 'NEW', reason: 'NOT_A_FIT' }).expect(200);
      await http(app).post(`/recruitment/applications/${gone.id}/delete-now`).send({ reason: 'ENTERED_BY_MISTAKE' }).expect(200);
      const before = await opens(gone.id);
      const entriesBefore = await hrEntries();
      for (const cookie of [cvReader.hr, cvReader.headA, session.all]) {
        const res = await raw(cookie, gone.url);
        expect(res.status).toBe(404);
        expect(leaks(res.body)).toBe(false);
      }
      expect(await opens(gone.id)).toBe(before);
      expect(await hrEntries()).toBe(entriesBefore);
    });
  });
});
