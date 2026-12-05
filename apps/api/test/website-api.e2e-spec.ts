import { readFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import {
  ErrorCode,
  JobQuestionType,
  WEBSITE_API_BASE,
  WEBSITE_APPLICATION_UPLOAD,
  appIconVersion,
  websiteApiErrorSchema,
  websiteApiSuccessSchema,
  websiteApplicationReceivedSchema,
  websiteJobDetailSchema,
  websiteJobsPageSchema,
  websiteSchoolProfileSchema,
  type AuthUser,
  type Job,
} from '@school-erp/shared';
import type { Request } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { internalServerOf, startInternalListener } from '../src/app.setup';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import {
  WEBSITE_RATE_LIMITS,
  WEBSITE_TOTAL_KEY,
  WebsiteRateLimiter,
  applicantKey,
  websiteWindows,
} from '../src/common/rate-limit';
import { isInternalListener } from '../src/common/security/internal-listener';
import { FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { JobsService } from '../src/modules/recruitment/jobs/services/jobs.service';
import { ApplicationUploadGuard } from '../src/modules/recruitment/website-api/application-upload.guard';
import { http, unique } from './helpers';
import { createAppAsTestUser } from './helpers/as-test-user';
import { e2eDatabaseUrlWith, withWebsiteServiceKeys } from './helpers/setup-service-key';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * The careers website's internal API v1 (recruitment plan T9; spec → The internal API contract;
 * scenarios 7–9, 16, 32–34; edge cases E49–E51), on the **internal listener** with the website's
 * key, the way the website's server calls it. Every answer is checked against the shared contract
 * (`packages/shared/src/recruitment/website-api.ts`, strict: a key it doesn't name fails) and
 * against its exact key set.
 *
 * Each describe is one deployment (one app at a time — nestjs-cls keeps a process-wide singleton,
 * see service-key.e2e-spec.ts), booted with the website's key and INTERNAL_PORT from env and the
 * `website` bucket's real defaults (600 submissions / hour, 600 reads / minute; the e2e env raises
 * every other limit out of reach). HR's own calls (to
 * make the jobs) go to the public listener as the e2e test user; the internal listener's requests
 * are never signed in (as with the real guard, which skips service-key routes). "Now" is fixed per
 * step through `JobsService.now` — the module's one clock — on Cairo instants: winter UTC+2,
 * summer (30 Apr – 28 Oct 2027) UTC+3.
 */

const K1 = randomBytes(48).toString('base64');
const K2 = randomBytes(48).toString('base64');
const FIXTURES = join(__dirname, 'fixtures/cv');
const PDF = readFileSync(join(FIXTURES, 'cv.pdf'));
const PROGRAM = readFileSync(join(FIXTURES, 'program.exe.pdf'));
const UNKNOWN = 'zzzzzzz9';

const winter = (iso: string) => new Date(`${iso}+02:00`);
const summer = (iso: string) => new Date(`${iso}+03:00`);

const withKey = (key: string) => ({ Authorization: `Service ${key}` });

/** The parts of an error body that say why (time and path aside). */
const why = (body: Record<string, unknown>) => ({
  success: body.success,
  statusCode: body.statusCode,
  error: body.error,
  message: body.message,
});

const SUMMARY_KEYS = ['deadline', 'department', 'employmentType', 'openings', 'otherStages', 'publicId', 'publishedAt', 'slug', 'stage', 'title'];
const DETAIL_KEYS = [...SUMMARY_KEYS, 'closedAt', 'description', 'questions', 'requirements', 'status'].sort();
const PROFILE_KEYS = ['address', 'captcha', 'careersIntro', 'defaultLanguage', 'limits', 'logo', 'name', 'privacyNotice'];

/** A PDF of exactly `size` bytes: a real header, padded (the type is read from the content). */
const pdfOfSize = (size: number) => Buffer.concat([PDF, Buffer.alloc(size - PDF.length, 0x20)]);

interface Deployment {
  app: INestApplication;
  user: AuthUser;
  db: DatabaseService;
  jobs: JobsService;
}

/**
 * Boots a deployment: the real AppModule with the website's keys, the internal listener and the
 * `website` bucket's defaults. The e2e test user signs in every public-listener request (HR making
 * jobs); internal-listener requests pass the session guard untouched, like the real guard.
 */
async function boot(
  keys: { current: string; next?: string },
  { totalPerHour = 600, env = {} }: { totalPerHour?: number; env?: Parameters<typeof withWebsiteServiceKeys>[2] } = {},
): Promise<Deployment> {
  const { app, user } = await withWebsiteServiceKeys(
    keys,
    async () => {
      // The bucket's real defaults unless a test says otherwise (the e2e env raises every limit out of reach).
      const booted = await createAppAsTestUser((b) =>
        b.overrideProvider(WEBSITE_RATE_LIMITS).useValue({ submissionsTotalPerHour: totalPerHour, readsPerIpPerMinute: 600 }),
      );
      await startInternalListener(booted.app);
      return booted;
    },
    env,
  );
  const signIn = (JwtAuthGuard.prototype.canActivate as jest.Mock).getMockImplementation() as (
    this: JwtAuthGuard,
    context: ExecutionContext,
  ) => boolean;
  jest.spyOn(JwtAuthGuard.prototype, 'canActivate').mockImplementation(function (this: JwtAuthGuard, context) {
    const req = context.switchToHttp().getRequest<Request>();
    // The real guard skips @ServiceKey routes, the only ones on the internal listener.
    if (isInternalListener(req)) return true;
    return signIn.call(this, context);
  });
  return { app, user, db: app.get(DatabaseService), jobs: app.get(JobsService) };
}

/** Requests to the deployment's internal listener. */
function internal(app: INestApplication) {
  const server = internalServerOf(app);
  if (!server) throw new Error('no internal listener');
  return request(server);
}

/** A raw POST to the internal listener (a declared length supertest wouldn't send). */
function rawPost(
  server: Server,
  path: string,
  headers: Record<string, string>,
  body: Buffer,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Record<string, unknown> }> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    let done = false;
    const req = httpRequest({ host: '127.0.0.1', port, method: 'POST', path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        done = true;
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> });
      });
    });
    // The server may close the connection while the rest of the declared body is unsent.
    req.on('error', (e) => {
      if (!done) reject(e);
    });
    req.write(body);
    req.end();
  });
}

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('website API v1 (e2e) — one deployment with the key', () => {
  let d: Deployment;
  let clock = winter('2027-03-10T10:00:00');
  let notice: number;
  let departmentId: string;
  let stageId: string;
  let jobTitleId: string;
  let jobTitleName: string;
  const jobIds: string[] = [];
  let ipSeq = 0;
  /** A fresh applicant IP per test, so the per-IP windows never meet. */
  const nextIp = () => `41.234.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

  const get = (path: string, ip?: string) => {
    const req = internal(d.app).get(`${WEBSITE_API_BASE}${path}`).set(withKey(K1));
    return ip === undefined ? req : req.set('X-Applicant-Ip', ip);
  };

  /** HR makes a job through the ERP's API (public listener) — published unless `draft`. */
  const makeJob = async (over: Record<string, unknown> = {}, { draft = false } = {}): Promise<Job> => {
    const created = (
      await http(d.app)
        .post('/recruitment/jobs')
        .send({
          titleEn: 'Maths teacher',
          titleAr: 'معلم رياضيات',
          departmentId,
          stageId,
          jobTitleId,
          employmentType: 'FULL_TIME',
          openings: 2,
          deadline: null,
          descriptionAr: 'تدريس الرياضيات للمرحلة الابتدائية.',
          requirementsEn: 'A degree in mathematics.',
          requirementsAr: 'شهادة في الرياضيات.',
          questions: [
            { labelEn: 'Can you start in March?', labelAr: 'هل يمكنك البدء في مارس؟', type: JobQuestionType.YES_NO, required: true },
            { labelEn: 'Your subject', labelAr: 'مادتك', type: JobQuestionType.SHORT_TEXT, required: false },
          ],
          ...over,
        })
        .expect(201)
    ).body.data as Job;
    jobIds.push(created.id);
    if (draft) return created;
    return (await http(d.app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
  };
  const close = async (job: Job) => (await http(d.app).post(`/recruitment/jobs/${job.id}/close`).expect(200)).body.data as Job;

  const application = (job: Job, over: Record<string, unknown> = {}) => ({
    fullName: 'Nour Hassan',
    phone: '01001234567',
    email: 'nour@mail.com',
    answers: [{ questionId: job.questions[0].id, value: true }],
    consent: true,
    privacyNoticeVersion: notice,
    language: 'en',
    ...over,
  });

  /** The website's submission: the JSON part, then the CV, with the applicant's IP. */
  const submit = (publicId: string, body: unknown, cv: Buffer | null = PDF, ip = nextIp()) => {
    let req = internal(d.app)
      .post(`${WEBSITE_API_BASE}/jobs/${publicId}/applications`)
      .set(withKey(K1))
      .set('X-Applicant-Ip', ip)
      .field('application', typeof body === 'string' ? body : JSON.stringify(body));
    if (cv) req = req.attach('cv', cv, { filename: 'cv.pdf', contentType: 'application/pdf' });
    return req;
  };

  const applicationsOf = (jobId: string) => d.db.recruitmentApplication.findMany({ where: { jobId }, orderBy: { appliedAt: 'asc' } });

  beforeAll(async () => {
    d = await boot({ current: K1 });
    jest.spyOn(d.jobs, 'now').mockImplementation(() => clock);
    notice = (await d.app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];
    stageId = (await d.db.stage.create({ data: { nameEn: unique('Primary'), nameAr: unique('ابتدائي') } })).id;
    departmentId = (await http(d.app).post('/hr/departments').send({ nameEn: unique('Science'), nameAr: unique('العلوم') }).expect(201)).body.data.id;
    jobTitleName = unique('Teacher');
    jobTitleId = (await http(d.app).post('/hr/job-titles').send({ nameEn: jobTitleName, nameAr: unique('معلم'), managesPeople: false }).expect(201)).body
      .data.id;
  });

  afterAll(async () => {
    await cleanUp(d, jobIds);
    // Also when no job of this file ended up using them.
    await d.db.jobTitle.deleteMany({ where: { id: jobTitleId } });
    await d.db.department.deleteMany({ where: { id: departmentId } });
    await d.db.stage.deleteMany({ where: { id: stageId } });
    jest.restoreAllMocks();
    await d.app.close();
  });

  describe('B. what the website sees', () => {
    let maths: Job;
    let accountant: Job;
    let science: Job;
    let draft: Job;
    let closedJob: Job;
    let archived: Job;

    beforeAll(async () => {
      clock = winter('2027-03-01T09:00:00');
      science = await makeJob({ titleEn: 'Science teacher', titleAr: 'معلم علوم', deadline: '2027-03-09' });
      closedJob = await makeJob({ titleEn: 'Closed job', titleAr: 'وظيفة مغلقة' });
      archived = await makeJob({ titleEn: 'Archived job', titleAr: 'وظيفة مؤرشفة' });
      draft = await makeJob({ titleEn: 'Draft job', titleAr: 'مسودة' }, { draft: true });
      clock = winter('2027-03-02T09:00:00');
      maths = await makeJob({ deadline: '2027-03-31' });
      clock = winter('2027-03-05T09:00:00');
      accountant = await makeJob({ titleEn: 'Accountant', titleAr: 'محاسب', stageId: null, jobTitleId: null, openings: 1, descriptionEn: 'Keep the books.' });
      clock = winter('2027-03-06T09:00:00');
      await close(closedJob);
      await close(archived);
      await http(d.app).post(`/recruitment/jobs/${archived.id}/archive`).expect(200);
      clock = winter('2027-03-10T10:00:00');
    });

    it('website_lists_only_open_accepting_jobs_without_internal_fields (scenario 7, E50)', async () => {
      const res = await get('/jobs?page=1&limit=50', nextIp()).expect(200);
      const page = websiteApiSuccessSchema(websiteJobsPageSchema).parse(res.body).data;
      expect(Object.keys(res.body.data as object).sort()).toEqual(['items', 'limit', 'page', 'total']);
      expect({ page: page.page, limit: page.limit }).toEqual({ page: 1, limit: 50 });

      const mine = new Set([maths, accountant, science, draft, closedJob, archived].map((j) => j.publicId));
      const items = page.items.filter((i) => mine.has(i.publicId));
      // Newest published first; the job past its deadline (9 Mar), the draft, the closed and the archived one are not listed.
      expect(items.map((i) => i.publicId)).toEqual([accountant.publicId, maths.publicId]);
      for (const item of res.body.data.items as object[]) expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
      expect(items[1]).toEqual({
        publicId: maths.publicId,
        slug: 'maths-teacher',
        title: { en: 'Maths teacher', ar: 'معلم رياضيات' },
        department: { en: expect.stringMatching(/^Science-/), ar: expect.any(String) },
        stage: { en: expect.stringMatching(/^Primary-/), ar: expect.any(String) },
        otherStages: [],
        employmentType: 'FULL_TIME',
        openings: 2,
        deadline: '2027-03-31',
        publishedAt: winter('2027-03-02T09:00:00').toISOString(),
      });
      expect(items[0]).toMatchObject({ stage: null, deadline: null, openings: 1 });

      // Nothing internal: no ids but the public one, no job title, no counts, no creator or editor.
      const text = JSON.stringify(res.body.data);
      for (const internalValue of [maths.id, accountant.id, departmentId, stageId, jobTitleId, jobTitleName, d.user.name, d.user.email]) {
        expect(text).not.toContain(internalValue);
      }
      expect(text).not.toMatch(/"(applications|createdBy|updatedBy|jobTitle|notes|counts|id|accepting|status)"/);
      expect(page.total).toBeGreaterThanOrEqual(2);
    });

    it('the list is paged by the API; limit over 50 is refused (400)', async () => {
      const all = (await get('/jobs?limit=50').expect(200)).body.data;
      const first = (await get('/jobs?page=1&limit=1').expect(200)).body.data;
      expect(first).toMatchObject({ page: 1, limit: 1, total: all.total });
      expect(first.items).toHaveLength(1);
      expect(first.items[0].publicId).toBe(all.items[0].publicId);
      const defaults = (await get('/jobs').expect(200)).body.data;
      expect({ page: defaults.page, limit: defaults.limit }).toEqual({ page: 1, limit: 20 });
      const tooMany = await get('/jobs?limit=51').expect(400);
      expect(tooMany.body.error).toBe(ErrorCode.VALIDATION_FAILED);
      websiteApiErrorSchema.parse(tooMany.body);
    });

    it('website_job_page_language_fallback_and_openings (scenario 8): an Arabic-only description, 2 openings, the questions — nothing else', async () => {
      const res = await get(`/jobs/${maths.publicId}`, nextIp()).expect(200);
      const job = websiteApiSuccessSchema(websiteJobDetailSchema).parse(res.body).data;
      expect(Object.keys(res.body.data as object).sort()).toEqual(DETAIL_KEYS);
      expect(job).toMatchObject({
        publicId: maths.publicId,
        status: 'OPEN',
        closedAt: null,
        openings: 2,
        description: { en: null, ar: 'تدريس الرياضيات للمرحلة الابتدائية.' },
        requirements: { en: 'A degree in mathematics.', ar: 'شهادة في الرياضيات.' },
      });
      expect(job.questions).toEqual(
        maths.questions.map((q) => ({ id: q.id, label: { en: q.labelEn, ar: q.labelAr }, type: q.type, required: q.required })),
      );
      for (const q of res.body.data.questions as object[]) expect(Object.keys(q).sort()).toEqual(['id', 'label', 'required', 'type']);
      const text = JSON.stringify(res.body.data);
      for (const internalValue of [maths.id, departmentId, stageId, jobTitleId, jobTitleName, d.user.name]) expect(text).not.toContain(internalValue);
    });

    it('an Open job past its deadline is CLOSED at its deadline day’s end before the nightly close (G-11), and off the list', async () => {
      const res = await get(`/jobs/${science.publicId}`).expect(200);
      const job = websiteApiSuccessSchema(websiteJobDetailSchema).parse(res.body).data;
      expect(job).toMatchObject({ status: 'CLOSED', closedAt: '2027-03-09T21:59:59.999Z' });
    });

    it('E49 — draft, archived, unknown and malformed public ids → the very same 404 JOB_NOT_FOUND', async () => {
      const bodies = [];
      for (const id of [draft.publicId, archived.publicId, UNKNOWN, 'NOT-AN-ID', 'k3m9x2qa1']) {
        const res = await get(`/jobs/${id}`).expect(404);
        expect(res.body.error).toBe(ErrorCode.JOB_NOT_FOUND);
        bodies.push(JSON.stringify(why(res.body)));
      }
      expect(new Set(bodies).size).toBe(1);
    });
  });

  it('website_closed_job_page_kept_30_days_then_gone (scenario 9, G-11): closed 1 Jul → answered through 31 Jul, 404 from 1 Aug; a reopen clears it', async () => {
    clock = summer('2027-06-20T09:00:00');
    const job = await makeJob({ titleEn: 'Closed in July', titleAr: 'أغلقت في يوليو' });
    const reopened = await makeJob({ titleEn: 'Reopened in July', titleAr: 'أعيد فتحها' });
    clock = summer('2027-07-01T10:00:00');
    await close(job);
    await close(reopened);
    clock = summer('2027-07-10T09:00:00');
    await http(d.app).post(`/recruitment/jobs/${reopened.id}/reopen`).send({ deadline: null }).expect(200);

    const unknown = await get(`/jobs/${UNKNOWN}`).expect(404);
    for (const at of ['2027-07-15T12:00:00', '2027-07-31T23:59:59']) {
      clock = summer(at);
      const res = await get(`/jobs/${job.publicId}`).expect(200);
      const detail = websiteApiSuccessSchema(websiteJobDetailSchema).parse(res.body).data;
      expect([at, detail.status, detail.closedAt]).toEqual([at, 'CLOSED', summer('2027-07-01T10:00:00').toISOString()]);
      const open = websiteApiSuccessSchema(websiteJobDetailSchema).parse((await get(`/jobs/${reopened.publicId}`).expect(200)).body).data;
      expect([open.status, open.closedAt]).toEqual(['OPEN', null]);
    }
    for (const at of ['2027-08-01T00:00:00', '2027-08-05T09:00:00']) {
      clock = summer(at);
      const res = await get(`/jobs/${job.publicId}`).expect(404);
      expect(why(res.body)).toEqual(why(unknown.body));
    }
  });

  describe('the school profile and logo', () => {
    let settings: SettingsService;
    let previousLogo: string | null;

    beforeAll(async () => {
      settings = d.app.get(SettingsService);
      previousLogo = (await settings.getValues(['school.logoUrl']))['school.logoUrl'];
    });

    afterAll(async () => {
      await settings.setValues('school', { 'school.logoUrl': previousLogo }, null);
    });

    it('GET /school: exactly the contract — the notice with its months filled in, the G-22 limits, the logo by version', async () => {
      const res = await get('/school', nextIp()).expect(200);
      const profile = websiteApiSuccessSchema(websiteSchoolProfileSchema).parse(res.body).data;
      expect(Object.keys(res.body.data as object).sort()).toEqual(PROFILE_KEYS);
      const v = await settings.getValues([
        'school.nameEn',
        'school.logoUrl',
        'recruitment.privacyNotice.version',
        'recruitment.retention.months',
        'recruitment.limits.perIpPerHour',
        'recruitment.limits.perIpEmailPerHour',
      ]);
      expect(profile).toMatchObject({
        name: { en: v['school.nameEn'] },
        logo: v['school.logoUrl'] ? { version: appIconVersion(v['school.logoUrl']) } : null,
        privacyNotice: { version: v['recruitment.privacyNotice.version'], retentionMonths: v['recruitment.retention.months'] },
        limits: {
          submissionsPerIpPerHour: v['recruitment.limits.perIpPerHour'],
          submissionsPerIpEmailPerHour: v['recruitment.limits.perIpEmailPerHour'],
        },
      });
      expect(profile.privacyNotice.en).not.toContain('{retentionMonths}');
      expect(JSON.stringify(res.body.data)).not.toContain('/files/');
    });

    it('GET /school/logo: the logo as PNG (a JPEG upload converted), ETag and X-Logo-Version naming its version; no logo → 404', async () => {
      const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 128, b: 128 } } }).jpeg().toBuffer();
      const uploaded = await http(d.app)
        .post('/settings/school/logo')
        .attach('file', jpeg, { filename: 'logo.jpg', contentType: 'image/jpeg' })
        .expect(201);
      const logoUrl = uploaded.body.data.logoUrl as string;
      const version = appIconVersion(logoUrl);

      const profile = websiteApiSuccessSchema(websiteSchoolProfileSchema).parse((await get('/school').expect(200)).body).data;
      expect(profile.logo).toEqual({ version });

      const logo = await get('/school/logo').buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(logo.status).toBe(200);
      expect(logo.headers['content-type']).toBe('image/png');
      expect(logo.headers['x-logo-version']).toBe(version);
      expect(logo.headers.etag).toBe(`"${version}"`);
      expect(logo.headers['cache-control']).toBe('private, no-cache');
      expect(logo.headers['x-content-type-options']).toBe('nosniff');
      const png = logo.body as Buffer;
      expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
      expect((await sharp(png).metadata()).format).toBe('png');

      await settings.setValues('school', { 'school.logoUrl': null }, null);
      expect(websiteApiSuccessSchema(websiteSchoolProfileSchema).parse((await get('/school').expect(200)).body).data.logo).toBeNull();
      await get('/school/logo').expect(404);
    });
  });

  describe('C. submissions — G-9’s order, the audit, the multipart cap', () => {
    let job: Job;

    beforeAll(async () => {
      clock = winter('2027-03-01T09:00:00');
      job = await makeJob({ titleEn: 'Submissions job', titleAr: 'وظيفة الطلبات' });
      clock = winter('2027-03-10T10:00:00');
    });

    it('website_writes_audited_as_website_actor_reads_not (scenario 34): a new application and a duplicate get the very same 201; two entries as the website, no IP', async () => {
      const applicantIp = '41.234.200.17';
      const before = await d.db.auditEntry.count();
      // The website's reads first: none of them is an entry.
      await get('/school', applicantIp).expect(200);
      await get('/jobs', applicantIp).expect(200);
      await get(`/jobs/${job.publicId}`, applicantIp).expect(200);
      expect(await d.db.auditEntry.count()).toBe(before);

      const email = `${unique('sara')}@mail.com`;
      const first = await submit(job.publicId, application(job, { email, phone: '01001110001' }), PDF, applicantIp).expect(201);
      const again = await submit(job.publicId, application(job, { email: email.toUpperCase(), phone: '01001110002' }), PDF, applicantIp).expect(201);
      websiteApiSuccessSchema(websiteApplicationReceivedSchema).parse(first.body);
      expect(first.body.data).toEqual({ received: true });
      // Byte-for-byte the same answer but for its time (G-9).
      const same = (r: request.Response) => ({ ...r.body, timestamp: undefined, status: r.status, type: r.headers['content-type'] });
      expect(same(again)).toEqual(same(first));

      const [row] = await applicationsOf(job.id);
      expect(row).toMatchObject({ appliedAgainCount: 1 });
      const entries = await d.db.auditEntry.findMany({ where: { entityId: row.id }, orderBy: { seq: 'asc' } });
      expect(entries.map((e) => e.action)).toEqual(['recruitment.application.submit', 'recruitment.application.applied_again']);
      for (const e of entries) {
        expect(e).toMatchObject({ actorKind: 'service', actorId: null, actorName: 'website', meta: { ip: null, userAgent: null } });
        const text = JSON.stringify(e, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
        for (const personal of [applicantIp, email, 'Nour', '0100111']) expect(text).not.toContain(personal);
      }
      expect(await d.db.auditEntry.count()).toBe(before + 2);
    });

    it('G-9 — a duplicate to a closed job gets 409 and a duplicate with a bad CV 400, exactly what a new applicant gets', async () => {
      clock = winter('2027-03-01T09:00:00');
      const other = await makeJob({ titleEn: 'G-9 job', titleAr: 'وظيفة ج-9' });
      clock = winter('2027-03-10T10:00:00');
      const email = `${unique('g9')}@mail.com`;
      await submit(other.publicId, application(other, { email, phone: '01002220001' })).expect(201);

      const badCv = await submit(other.publicId, application(other, { email, phone: '01002220001' }), PROGRAM).expect(400);
      const newBadCv = await submit(other.publicId, application(other, { email: `${unique('new')}@mail.com`, phone: '01002220002' }), PROGRAM).expect(400);
      expect([badCv.body.error, newBadCv.body.error]).toEqual([ErrorCode.INVALID_FILE_TYPE, ErrorCode.INVALID_FILE_TYPE]);

      const oldNotice = await submit(other.publicId, application(other, { email, privacyNoticeVersion: notice + 1 })).expect(400);
      expect(oldNotice.body.error).toBe(ErrorCode.PRIVACY_NOTICE_CHANGED);

      await close(other);
      const dupClosed = await submit(other.publicId, application(other, { email, phone: '01002220001' }), PROGRAM).expect(409);
      const newClosed = await submit(other.publicId, application(other, { email: `${unique('x')}@mail.com` }), PROGRAM).expect(409);
      expect([dupClosed.body.error, newClosed.body.error]).toEqual([ErrorCode.JOB_CLOSED, ErrorCode.JOB_CLOSED]);
      // Not JSON at all, to a closed job: still the job's 409 first.
      const garbageClosed = await submit(other.publicId, '{"fullName": ', null).expect(409);
      expect(garbageClosed.body.error).toBe(ErrorCode.JOB_CLOSED);
      // To an unknown job: 404 before anything about the body.
      const garbageUnknown = await submit(UNKNOWN, 'not json', null).expect(404);
      expect(garbageUnknown.body.error).toBe(ErrorCode.JOB_NOT_FOUND);

      expect((await applicationsOf(other.id)).map((a) => a.appliedAgainCount)).toEqual([0]);
    });

    it('fields: a JSON part that isn’t JSON, or none, → 400 on `application`; no CV → 400 on `cv`; nothing stored', async () => {
      const notJson = await submit(job.publicId, '{"fullName": ').expect(400);
      expect(notJson.body).toMatchObject({ error: ErrorCode.VALIDATION_FAILED, params: { fields: 'application' } });
      const noneAtAll = await internal(d.app)
        .post(`${WEBSITE_API_BASE}/jobs/${job.publicId}/applications`)
        .set(withKey(K1))
        .set('X-Applicant-Ip', nextIp())
        .send({ fullName: 'Sent as JSON, not multipart' })
        .expect(400);
      expect(noneAtAll.body).toMatchObject({ error: ErrorCode.VALIDATION_FAILED, params: { fields: 'application,cv' } });
      const noCv = await submit(job.publicId, application(job, { email: `${unique('nocv')}@mail.com` }), null).expect(400);
      expect(noCv.body.error).toBe(ErrorCode.VALIDATION_FAILED);
      expect(String(noCv.body.params.fields).split(',')).toContain('cv');
    });

    it('G-26 — the same Idempotency-Key twice stores one application: both 201, the repeat writes nothing; a bad key → 400', async () => {
      const key = randomUUID();
      const email = `${unique('idem')}@mail.com`;
      const body = application(job, { email, phone: '01004440001' });
      const first = await submit(job.publicId, body).set('Idempotency-Key', key).expect(201);
      const entriesBefore = await d.db.auditEntry.count();
      const second = await submit(job.publicId, body).set('Idempotency-Key', key.toUpperCase()).expect(201);
      expect(second.body.data).toEqual(first.body.data);
      const rows = (await applicationsOf(job.id)).filter((a) => a.emailNorm === email);
      // Without the key the second would be "applied again" (count 1); with it, nothing changed.
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ appliedAgainCount: 0 });
      expect(await d.db.recruitmentSubmission.findUnique({ where: { id: key } })).toMatchObject({ applicationId: rows[0]?.id });
      expect(await d.db.auditEntry.count()).toBe(entriesBefore);

      for (const bad of ['not-a-uuid', '', `${key}, ${randomUUID()}`]) {
        const refused = await submit(job.publicId, application(job, { email: `${unique('badkey')}@mail.com` })).set('Idempotency-Key', bad).expect(400);
        expect(refused.body).toMatchObject({ error: ErrorCode.VALIDATION_FAILED, params: { fields: 'Idempotency-Key' } });
      }
    });

    it('G-26 — two copies of one submission at once store one application (the job’s lock orders them)', async () => {
      const key = randomUUID();
      const email = `${unique('twin')}@mail.com`;
      const body = application(job, { email, phone: '01004440002' });
      const [a, b] = await Promise.all([
        submit(job.publicId, body).set('Idempotency-Key', key),
        submit(job.publicId, body).set('Idempotency-Key', key),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      const rows = (await applicationsOf(job.id)).filter((r) => r.emailNorm === email);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ appliedAgainCount: 0 });
      expect(await d.db.recruitmentSubmission.count({ where: { id: key } })).toBe(1);
    });

    it('G-26 — an "applied again" submission repeated with its key changes nothing more: the count goes up once', async () => {
      const email = `${unique('again')}@mail.com`;
      const body = application(job, { email, phone: '01004440003' });
      await submit(job.publicId, body).set('Idempotency-Key', randomUUID()).expect(201);
      // A second form submit by the same applicant: "applied again" (G-6), its own key.
      const again = randomUUID();
      const first = await submit(job.publicId, body).set('Idempotency-Key', again).expect(201);
      const [stored] = (await applicationsOf(job.id)).filter((a) => a.emailNorm === email);
      expect(stored).toMatchObject({ appliedAgainCount: 1 });
      const entriesBefore = await d.db.auditEntry.count();
      // The website retries that second submit (its answer was lost), twice, one of them concurrent.
      const repeats = await Promise.all([
        submit(job.publicId, body).set('Idempotency-Key', again),
        submit(job.publicId, body).set('Idempotency-Key', again),
      ]);
      expect(repeats.map((x) => x.status)).toEqual([201, 201]);
      expect(repeats[0]?.body.data).toEqual(first.body.data);
      const rows = (await applicationsOf(job.id)).filter((a) => a.emailNorm === email);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ appliedAgainCount: 1 });
      expect(rows[0]?.appliedAgainAt).toEqual(stored?.appliedAgainAt);
      expect(await d.db.auditEntry.count()).toBe(entriesBefore);
      expect(await d.db.recruitmentSubmission.findUnique({ where: { id: again } })).toMatchObject({ applicationId: stored?.id });
      // A new submit (a new key) still counts as applied again, as before G-26.
      await submit(job.publicId, body).set('Idempotency-Key', randomUUID()).expect(201);
      expect((await applicationsOf(job.id)).find((a) => a.emailNorm === email)).toMatchObject({ appliedAgainCount: 2 });
    });

    it('the multipart cap: a CV of exactly 5,242,880 bytes is taken; one byte more → 413 FILE_TOO_LARGE; a JSON part over 64 KB → 400', async () => {
      const exact = pdfOfSize(5_242_880);
      await submit(job.publicId, application(job, { email: `${unique('exact')}@mail.com`, phone: '01003330001' }), exact).expect(201);
      const stored = (await applicationsOf(job.id)).find((a) => a.phone === '01003330001');
      expect(stored?.cvSizeBytes).toBe(5_242_880);

      const over = await submit(job.publicId, application(job, { email: `${unique('over')}@mail.com`, phone: '01003330002' }), pdfOfSize(5_242_881)).expect(413);
      expect(over.body.error).toBe(ErrorCode.FILE_TOO_LARGE);

      const bigJson = await submit(job.publicId, application(job, { note: 'x'.repeat(70 * 1024) })).expect(400);
      expect(bigJson.body).toMatchObject({ error: ErrorCode.VALIDATION_FAILED, params: { fields: 'application' } });
      expect((await applicationsOf(job.id)).some((a) => a.phone === '01003330002')).toBe(false);
    });

    it('the multipart cap: a declared body over 5 MB + 64 KB → 413 before it is read, and the connection is closed', async () => {
      const res = await rawPost(
        internalServerOf(d.app)!,
        `${WEBSITE_API_BASE}/jobs/${job.publicId}/applications`,
        {
          ...withKey(K1),
          'X-Applicant-Ip': nextIp(),
          'Content-Type': 'multipart/form-data; boundary=x',
          'Content-Length': String(WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes + 1),
        },
        Buffer.from('--x\r\n'),
      );
      expect([res.status, res.body.error]).toEqual([413, ErrorCode.FILE_TOO_LARGE]);
      expect(res.headers.connection).toBe('close');
    });
  });

  describe('the `website` bucket (scenario 16 at the ERP)', () => {
    it('a bad X-Applicant-Ip is refused (400): not an IP, a list, a port, a zone, empty; missing on a submission', async () => {
      for (const bad of ['not-an-ip', '41.234.12.9, 10.0.0.1', '41.234.12.9:443', 'fe80::1%eth0', '']) {
        const read = await get('/jobs', bad);
        expect([bad, read.status, read.body.error, read.body.params?.fields]).toEqual([bad, 400, ErrorCode.VALIDATION_FAILED, 'X-Applicant-Ip']);
        const write = await submit(UNKNOWN, {}, null, bad);
        expect([bad, write.status, write.body.error]).toEqual([bad, 400, ErrorCode.VALIDATION_FAILED]);
      }
      const noIp = await internal(d.app).post(`${WEBSITE_API_BASE}/jobs/${UNKNOWN}/applications`).set(withKey(K1)).field('application', '{}');
      expect([noIp.status, noIp.body.params?.fields]).toEqual([400, 'X-Applicant-Ip']);
      // A read without it is the website's own: fine.
      await get('/jobs').expect(200);
      // IPv6 and IPv4-mapped addresses are IPs.
      await get('/jobs', '2001:db8:1:2::7').expect(200);
      await get('/jobs', '::ffff:41.234.12.9').expect(200);
    });

    it('the header means nothing without the key: no key → 401 whatever it says; on the public listener → 404', async () => {
      const noKey = await internal(d.app).get(`${WEBSITE_API_BASE}/jobs`).set('X-Applicant-Ip', 'not-an-ip').expect(401);
      expect(noKey.body.error).toBe(ErrorCode.SERVICE_KEY_INVALID);
      await http(d.app).get(`${WEBSITE_API_BASE}/jobs`).set(withKey(K1)).set('X-Applicant-Ip', 'not-an-ip').expect(404);
    });

    it('rate_limits_per_ip_and_per_ip_email: the 7th submission per IP + email in an hour (twice the 3 setting) → 429; the same email elsewhere, another email here → fine', async () => {
      const perIpEmail = (await d.app.get(SettingsService).getValues(['recruitment.limits.perIpEmailPerHour']))['recruitment.limits.perIpEmailPerHour'];
      const ip = nextIp();
      const email = `${unique('limit')}@mail.com`;
      for (let i = 0; i < perIpEmail * 2; i++) {
        await submit(UNKNOWN, { email }, null, ip).expect(404);
      }
      const limited = await submit(UNKNOWN, { email: email.toUpperCase() }, null, ip).expect(429);
      expect(limited.body.error).toBe(ErrorCode.TOO_MANY_REQUESTS);
      expect(Number(limited.body.params.count)).toBeGreaterThan(0);
      expect(Number(limited.headers['retry-after'])).toBe(Number(limited.body.params.count));
      await submit(UNKNOWN, { email }, null, nextIp()).expect(404);
      await submit(UNKNOWN, { email: `${unique('other')}@mail.com` }, null, ip).expect(404);
    });

    it('S1 — refusals at the IP + email window use up nothing: the per-IP and total counts stay as they were', async () => {
      const limiter = d.app.get(WebsiteRateLimiter);
      const perIpEmail = (await d.app.get(SettingsService).getValues(['recruitment.limits.perIpEmailPerHour']))['recruitment.limits.perIpEmailPerHour'];
      const ip = nextIp();
      const ipKey = websiteWindows.submissionIp(applicantKey(ip), 1).key;
      const email = `${unique('s1')}@mail.com`;
      for (let i = 0; i < perIpEmail * 2; i++) await submit(UNKNOWN, { email }, null, ip).expect(404);
      const perIpBefore = limiter.count(ipKey);
      const totalBefore = limiter.count(WEBSITE_TOTAL_KEY);
      expect(perIpBefore).toBe(perIpEmail * 2);
      for (let i = 0; i < 5; i++) await submit(UNKNOWN, { email }, null, ip).expect(429);
      expect(limiter.count(ipKey)).toBe(perIpBefore);
      expect(limiter.count(WEBSITE_TOTAL_KEY)).toBe(totalBefore);
    });
  });

  describe('service_key_missing_wrong_or_misplaced_is_refused (scenario 32) on the real routes; the public listener has none of them', () => {
    it('(a) no key, (b) a wrong key → 401 SERVICE_KEY_INVALID; (g) the key from a private address → 200', async () => {
      await internal(d.app).get(`${WEBSITE_API_BASE}/jobs`).expect(401);
      const wrong = await internal(d.app).get(`${WEBSITE_API_BASE}/jobs`).set(withKey('wrong-key')).expect(401);
      expect(wrong.body.error).toBe(ErrorCode.SERVICE_KEY_INVALID);
      await internal(d.app).get(`${WEBSITE_API_BASE}/jobs`).set(withKey(K1)).expect(200);
    });

    it('every website route answers 404 on the public listener, with the key, like a route that doesn’t exist', async () => {
      const unknownRoute = await http(d.app).get('/no-such-route-anywhere').expect(404);
      for (const path of ['/school', '/school/logo', '/jobs', `/jobs/${UNKNOWN}`]) {
        const res = await http(d.app).get(`${WEBSITE_API_BASE}${path}`).set(withKey(K1)).set('X-Applicant-Ip', '41.234.12.9');
        expect([path, res.status]).toEqual([path, 404]);
        expect(why(res.body)).toEqual(why(unknownRoute.body));
      }
      const post = await http(d.app)
        .post(`${WEBSITE_API_BASE}/jobs/${UNKNOWN}/applications`)
        .set(withKey(K1))
        .set('X-Applicant-Ip', '41.234.12.9')
        .field('application', '{}');
      expect(post.status).toBe(404);
      expect(why(post.body)).toEqual(why(unknownRoute.body));
    });
  });
});

describe('website API v1 (e2e) — the total counts stored applications only (S2), on a fresh deployment (rotation keys K1 + K2)', () => {
  let d: Deployment;
  let job: Job;
  let notice: number;
  const jobIds: string[] = [];

  beforeAll(async () => {
    d = await boot({ current: K1, next: K2 });
    notice = (await d.app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];
    const departmentId = (await http(d.app).post('/hr/departments').send({ nameEn: unique('Dept'), nameAr: unique('قسم') }).expect(201)).body.data.id;
    job = await makeOpenJob(d, departmentId);
    jobIds.push(job.id);
  });

  afterAll(async () => {
    await cleanUp(d, jobIds);
    jest.restoreAllMocks();
    await d.app.close();
  });

  const post = (ip: string, key = K1) =>
    internal(d.app).post(`${WEBSITE_API_BASE}/jobs/${UNKNOWN}/applications`).set(withKey(key)).set('X-Applicant-Ip', ip);

  it('service_key_rotation (scenario 33, step 1): the current and the next key both work', async () => {
    await internal(d.app).get(`${WEBSITE_API_BASE}/school`).set(withKey(K1)).expect(200);
    await internal(d.app).get(`${WEBSITE_API_BASE}/school`).set(withKey(K2)).expect(200);
  });

  it(
    'S2 — 600 refused or invalid submissions from rotating IPs leave the total untouched (each IP stopped at twice the setting); a real application still gets 201',
    async () => {
      const limiter = d.app.get(WebsiteRateLimiter);
      const setting = (await d.app.get(SettingsService).getValues(['recruitment.limits.perIpPerHour']))['recruitment.limits.perIpPerHour'];
      const perIp = setting * 2;
      expect(perIp).toBeLessThan(600);

      // One abusive applicant: their own limit (unknown job → 404), then 50 refusals.
      for (let i = 0; i < perIp; i++) await post('198.51.100.1').expect(404);
      for (let i = 0; i < 50; i++) {
        const res = await post('198.51.100.1').expect(429);
        if (i === 0) {
          expect(res.body).toMatchObject({ error: ErrorCode.TOO_MANY_REQUESTS });
          expect(Number(res.body.params.count)).toBeGreaterThan(3000); // the oldest leaves in about an hour
        }
      }
      // More garbage from rotating IPs, up to 600 in all: none of it is stored, none of it uses the total.
      let sent = perIp;
      for (let n = 2; sent < 600; n++) {
        const ip = `198.51.100.${n}`;
        for (let i = 0; i < perIp && sent < 600; i++, sent++) await post(ip).expect(404);
      }
      // Each refusal gives its place back once its answer is sent.
      await waitFor(() => limiter.count(WEBSITE_TOTAL_KEY) === 0);

      // A real application, with the next key, from an applicant who sent nothing yet → 201.
      const res = await submitTo(d, job, notice, '203.0.113.77', K2).expect(201);
      expect(res.body.data).toEqual({ received: true });
      expect(limiter.count(WEBSITE_TOTAL_KEY)).toBe(1);
      // Reads are their own count; without the key the limited applicant's header changes nothing: 401, not 429.
      await internal(d.app).get(`${WEBSITE_API_BASE}/jobs`).set(withKey(K1)).set('X-Applicant-Ip', '198.51.100.1').expect(200);
      const noKey = await internal(d.app).post(`${WEBSITE_API_BASE}/jobs/${UNKNOWN}/applications`).set('X-Applicant-Ip', '198.51.100.1').expect(401);
      expect(noKey.body.error).toBe(ErrorCode.SERVICE_KEY_INVALID);
    },
    180_000,
  );
});

describe('website API v1 (e2e) — E51 with a total of 3 stored applications an hour', () => {
  let d: Deployment;
  let job: Job;
  let notice: number;
  const jobIds: string[] = [];

  beforeAll(async () => {
    d = await boot({ current: K1 }, { totalPerHour: 3 });
    notice = (await d.app.get(SettingsService).getValues(['recruitment.privacyNotice.version']))['recruitment.privacyNotice.version'];
    const departmentId = (await http(d.app).post('/hr/departments').send({ nameEn: unique('Dept'), nameAr: unique('قسم') }).expect(201)).body.data.id;
    job = await makeOpenJob(d, departmentId);
    jobIds.push(job.id);
  });

  afterAll(async () => {
    await cleanUp(d, jobIds);
    jest.restoreAllMocks();
    await d.app.close();
  });

  it('E51 — once the hour’s total of stored applications is reached, the next submission → 429 with the seconds to wait; refused ones before it never counted', async () => {
    // Invalid ones first (no CV): 400, their places given back.
    for (let i = 0; i < 5; i++) await submitTo(d, job, notice, `192.0.2.${i + 1}`, K1, null).expect(400);
    for (let i = 0; i < 3; i++) await submitTo(d, job, notice, `192.0.2.${i + 10}`).expect(201);
    const over = await submitTo(d, job, notice, '192.0.2.50').expect(429);
    expect(over.body.error).toBe(ErrorCode.TOO_MANY_REQUESTS);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(3000);
    expect(await d.db.recruitmentApplication.count({ where: { jobId: job.id } })).toBe(3);
  });
});

describe('website API v1 (e2e) — slow callers (S4): a pool of one database connection, a 4 s request limit', () => {
  let d: Deployment;
  let job: Job;
  const jobIds: string[] = [];

  beforeAll(async () => {
    d = await boot(
      { current: K1 },
      {
        env: {
          INTERNAL_REQUEST_TIMEOUT_MS: '4000',
          INTERNAL_HEADERS_TIMEOUT_MS: '2000',
          DATABASE_URL: e2eDatabaseUrlWith({ connection_limit: '1', pool_timeout: '2' }),
        },
      },
    );
    const departmentId = (await http(d.app).post('/hr/departments').send({ nameEn: unique('Dept'), nameAr: unique('قسم') }).expect(201)).body.data.id;
    job = await makeOpenJob(d, departmentId);
    jobIds.push(job.id);
  });

  afterAll(async () => {
    await cleanUp(d, jobIds);
    jest.restoreAllMocks();
    await d.app.close();
  });

  const inFlight = () => d.app.get(ApplicationUploadGuard).submissionsInFlight();

  it('a slow upload holds no database connection: with a pool of one, reads made meanwhile still answer at once', async () => {
    const slow = slowUpload(internalServerOf(d.app)!, job.publicId, '198.18.0.1');
    await waitFor(() => inFlight() === 1);
    const started = Date.now();
    await internal(d.app).get(`${WEBSITE_API_BASE}/jobs/${job.publicId}`).set(withKey(K1)).expect(200);
    await internal(d.app).get(`${WEBSITE_API_BASE}/school`).set(withKey(K1)).expect(200);
    // Well within the pool's 2 s wait: the upload holds no connection.
    expect(Date.now() - started).toBeLessThan(1500);
    slow.stop();
    await waitFor(() => inFlight() === 0);
  });

  it('a stalled body is cut off by the internal listener’s request limit (408 or closed) and frees its slot', async () => {
    const slow = slowUpload(internalServerOf(d.app)!, job.publicId, '198.18.0.2');
    await waitFor(() => inFlight() === 1);
    const outcome = await slow.ended;
    expect(outcome.elapsedMs).toBeLessThan(8000);
    expect(outcome.status === 408 || outcome.status === null).toBe(true);
    await waitFor(() => inFlight() === 0);
  }, 20_000);

  it('at most 10 submissions in flight: the 11th → 503 SERVICE_BUSY with Retry-After; the slots come back when they end', async () => {
    const slow = Array.from({ length: 10 }, (_, i) => slowUpload(internalServerOf(d.app)!, job.publicId, `198.18.1.${i + 1}`));
    await waitFor(() => inFlight() === 10);
    const busy = await internal(d.app)
      .post(`${WEBSITE_API_BASE}/jobs/${job.publicId}/applications`)
      .set(withKey(K1))
      .set('X-Applicant-Ip', '198.18.1.99')
      .field('application', '{}')
      .expect(503);
    expect(busy.body.error).toBe(ErrorCode.SERVICE_BUSY);
    expect(busy.headers['retry-after']).toBe('5');
    for (const s of slow) s.stop();
    await waitFor(() => inFlight() === 0);
    await internal(d.app)
      .post(`${WEBSITE_API_BASE}/jobs/${UNKNOWN}/applications`)
      .set(withKey(K1))
      .set('X-Applicant-Ip', '198.18.1.99')
      .field('application', '{}')
      .expect(404);
  }, 20_000);
});

// ── helpers for the fresh deployments ───────────────────────────────────────

/** An Open job made through the ERP's API, with one required yes / no question. */
async function makeOpenJob(d: Deployment, departmentId: string): Promise<Job> {
  const created = (
    await http(d.app)
      .post('/recruitment/jobs')
      .send({
        titleEn: unique('Teacher'),
        titleAr: unique('معلم'),
        departmentId,
        employmentType: 'FULL_TIME',
        openings: 1,
        deadline: null,
        descriptionEn: 'Teach.',
        questions: [{ labelEn: 'Can you start soon?', labelAr: 'هل يمكنك البدء قريبًا؟', type: JobQuestionType.YES_NO, required: true }],
      })
      .expect(201)
  ).body.data as Job;
  return (await http(d.app).post(`/recruitment/jobs/${created.id}/publish`).expect(200)).body.data as Job;
}

let phoneSeq = 0;

/** A valid application from `ip` (its own email and phone each time), with the CV unless `cv` is null. */
function submitTo(d: Deployment, job: Job, notice: number, ip: string, key = K1, cv: Buffer | null = PDF) {
  const phone = `0109${String(Date.now() % 1e4).padStart(4, '0')}${String(++phoneSeq % 1000).padStart(3, '0')}`;
  let req = internal(d.app)
    .post(`${WEBSITE_API_BASE}/jobs/${job.publicId}/applications`)
    .set(withKey(key))
    .set('X-Applicant-Ip', ip)
    .field(
      'application',
      JSON.stringify({
        fullName: 'Nour Hassan',
        phone,
        email: `${unique('e51')}@mail.com`,
        answers: [{ questionId: job.questions[0].id, value: true }],
        consent: true,
        privacyNoticeVersion: notice,
        language: 'en',
      }),
    );
  if (cv) req = req.attach('cv', cv, { filename: 'cv.pdf', contentType: 'application/pdf' });
  return req;
}

/** Removes the applications (and CVs), notifications and jobs a deployment's tests made. */
/** Deletes the jobs, their applications and CVs, then the departments, stages and job titles they used (each made by this file). */
async function cleanUp(d: Deployment, jobIds: string[]): Promise<void> {
  const used = await d.db.recruitmentJob.findMany({
    where: { id: { in: jobIds } },
    select: { departmentId: true, stageId: true, jobTitleId: true },
  });
  const ids = (pick: (j: (typeof used)[number]) => string | null) => used.flatMap((j) => pick(j) ?? []);
  const apps = await d.db.recruitmentApplication.findMany({ where: { jobId: { in: jobIds } }, select: { id: true, cvUrl: true } });
  const files = d.app.get(FileStorageService);
  for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
  await d.db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: apps.map((a) => a.id) } } });
  await d.db.recruitmentApplication.deleteMany({ where: { jobId: { in: jobIds } } });
  await d.db.notification.deleteMany({ where: { type: 'recruitment.application.received', items: { some: { entityId: { in: jobIds } } } } });
  await d.db.recruitmentJob.deleteMany({ where: { id: { in: jobIds } } });
  await d.db.jobTitle.deleteMany({ where: { id: { in: ids((j) => j.jobTitleId) } } });
  await d.db.department.deleteMany({ where: { id: { in: ids((j) => j.departmentId) } } });
  await d.db.stage.deleteMany({ where: { id: { in: ids((j) => j.stageId) } } });
}

/** Polls `check` every 20 ms for up to 5 s. */
async function waitFor(check: () => boolean): Promise<void> {
  const until = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > until) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * A submission whose body starts and then stalls: the headers (a 1 MB body declared) and the first
 * bytes of the form are sent, nothing more. `stop()` drops the connection; `ended` says how it
 * ended — the server's status (408 at its request limit) or null for a closed connection.
 */
function slowUpload(
  server: Server,
  publicId: string,
  ip: string,
): { stop: () => void; ended: Promise<{ status: number | null; elapsedMs: number }> } {
  const { port } = server.address() as AddressInfo;
  const started = Date.now();
  const req = httpRequest({
    host: '127.0.0.1',
    port,
    method: 'POST',
    path: `${WEBSITE_API_BASE}/jobs/${publicId}/applications`,
    agent: false,
    headers: {
      ...withKey(K1),
      'X-Applicant-Ip': ip,
      'Content-Type': 'multipart/form-data; boundary=slow',
      'Content-Length': String(1024 * 1024),
    },
  });
  const ended = new Promise<{ status: number | null; elapsedMs: number }>((resolve) => {
    let done = false;
    const finish = (status: number | null) => {
      if (done) return;
      done = true;
      resolve({ status, elapsedMs: Date.now() - started });
    };
    req.on('response', (res) => {
      res.resume();
      finish(res.statusCode ?? null);
    });
    req.on('error', () => finish(null));
    req.on('close', () => finish(null));
  });
  req.write('--slow\r\nContent-Disposition: form-data; name="cv"; filename="cv.pdf"\r\n\r\n%PDF-1.4\n');
  return { stop: () => req.destroy(), ended };
}
