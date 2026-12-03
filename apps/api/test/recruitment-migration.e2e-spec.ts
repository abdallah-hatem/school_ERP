import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUILT_IN_ROLES, applicationReference, normalizeApplicantEmail, normalizeApplicantPhone } from '@school-erp/shared';
import type { DatabaseService } from '../src/database/database.service';
import { clientForSchema, e2eDatabaseUrl } from './helpers/setup-db';

/*
 * Recruitment's foundation migration (plan T1, `20261203110000_recruitment_foundation`): replays every
 * migration file in a throwaway schema and checks what the database itself guarantees, beneath the
 * services that come in T2–T7 — one live application per job per email and per phone (E16–E18, G-10),
 * one application per employee (E33), a stage, department or job title used by a job never deleted
 * (G-20), a published job complete, a closed job with its closing (G-11), the application CHECKs,
 * the search columns, and the starting roles' recruitment keys.
 *
 * Every refusal is made with raw SQL, so the Postgres error (code and constraint or index name) is
 * what the test reads — never a bare "it threw".
 */

const MIGRATIONS = join(__dirname, '..', 'prisma', 'migrations');
const MIGRATION = '20261203110000_recruitment_foundation';
const dbUrl = e2eDatabaseUrl();

const migrationSql = (name: string) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8');
const all = readdirSync(MIGRATIONS)
  .filter((n) => /^\d{14}_/.test(n))
  .sort();

function runSql(schema: string, sql: string): void {
  execFileSync('pnpm', ['exec', 'prisma', 'db', 'execute', '--stdin', '--url', dbUrl], {
    cwd: join(__dirname, '..'),
    input: `SET search_path TO "${schema}";\n${sql}`,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Each refusal's Postgres code, or the code Prisma maps it to. */
const UNIQUE = ['23505', 'P2002'];
const FOREIGN_KEY = ['23503', 'P2003'];
const CHECK = ['23514', 'P2004'];

/**
 * The refusal a raw statement got: Prisma reports it as P2010 "Raw query failed. Code: `23505`.
 * Message: `… "<constraint>" …`". Resolves to that text, or fails the test when nothing was refused.
 */
async function refusal(statement: Promise<unknown>): Promise<string> {
  try {
    await statement;
  } catch (error) {
    const e = error as { code?: string; message?: string; meta?: { code?: string; message?: string } };
    return [e.code, e.meta?.code, e.meta?.message, e.message].filter(Boolean).join(' | ');
  }
  throw new Error('the database accepted it');
}

/** Expects `statement` to be refused with one of `codes` (Postgres's or Prisma's) by the constraint or index `name`. */
async function expectRefused(statement: Promise<unknown>, codes: readonly string[], name: string): Promise<void> {
  const text = await refusal(statement);
  expect({ text, coded: codes.some((code) => text.includes(code)) }).toMatchObject({ coded: true });
  expect(text).toContain(name);
}

/**
 * A unique violation: Postgres's message names the key, not the index ("Key (job_id, email_norm)=… already
 * exists"), so the index is checked by name too — it exists, on exactly those columns, with its predicate.
 */
async function expectUniqueRefused(
  db: DatabaseService,
  statement: Promise<unknown>,
  index: string,
  columns: string,
  predicate?: string,
): Promise<void> {
  const text = await refusal(statement);
  expect({ text, coded: UNIQUE.some((code) => text.includes(code)) }).toMatchObject({ coded: true });
  expect(text).toContain(`Key (${columns})`);
  const [found] = await db.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE indexname = ${index}
    AND schemaname = current_schema()`;
  expect(found?.indexdef).toContain(`UNIQUE INDEX ${index}`);
  expect(found?.indexdef).toContain(`(${columns})`);
  if (predicate) expect(found?.indexdef).toContain(`WHERE ${predicate}`);
}

describe('recruitment foundation (migration, e2e)', () => {
  const schema = `recruitment_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  let db: DatabaseService;
  let stageId: string;
  let departmentId: string;
  let jobTitleId: string;
  let reference = 0;

  /** A published job in the throwaway schema. */
  const job = (patch: Record<string, unknown> = {}) =>
    db.recruitmentJob.create({
      data: {
        publicId: Math.random().toString(36).slice(2, 10).padEnd(8, '0'),
        titleEn: 'Maths teacher',
        titleAr: 'معلم رياضيات',
        departmentId,
        stageId,
        jobTitleId,
        employmentType: 'FULL_TIME',
        status: 'OPEN',
        descriptionEn: 'Teach maths.',
        ...patch,
      },
    });

  /** An application as the intake service will store it: typed values and their matching forms. */
  const application = (jobId: string, email: string, phone: string) =>
    db.recruitmentApplication.create({
      data: {
        reference: applicationReference(++reference),
        jobId,
        fullName: 'Sara Ahmed',
        email,
        emailNorm: normalizeApplicantEmail(email),
        phone,
        phoneNorm: normalizeApplicantPhone(phone),
        language: 'en',
        consentAt: new Date(),
        privacyNoticeVersion: 1,
      },
    });

  /** The same insert in raw SQL, so a refusal reads as Postgres's. */
  const rawApplication = (jobId: string, email: string, phone: string) =>
    db.$executeRaw`
      INSERT INTO recruitment_applications
        (id, reference, job_id, full_name, email, email_norm, phone, phone_norm, language, consent_at,
         privacy_notice_version, updated_at)
      VALUES (gen_random_uuid(), ${applicationReference(++reference)}, ${jobId}::uuid, 'Sara Ahmed', ${email},
        ${normalizeApplicantEmail(email)}, ${phone}, ${normalizeApplicantPhone(phone)}, 'en', now(), 1, now())`;

  beforeAll(async () => {
    expect(all).toContain(MIGRATION);
    for (const m of all) runSql(schema, `CREATE SCHEMA IF NOT EXISTS "${schema}";\n${migrationSql(m)}`);
    db = clientForSchema(schema);
    stageId = (await db.stage.create({ data: { nameEn: 'Primary', nameAr: 'ابتدائي' } })).id;
    departmentId = (await db.department.create({ data: { nameEn: 'Science', nameAr: 'علوم' } })).id;
    jobTitleId = (await db.jobTitle.create({ data: { nameEn: 'Teacher', nameAr: 'معلم' } })).id;
  }, 180_000);

  afterAll(async () => {
    await db?.$disconnect();
    runSql('public', `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`);
  });

  it('E16 / E18 — one live application per job per email: a second with the same email (any case) is refused', async () => {
    const { id } = await job();
    await application(id, 'sara@example.com', '01001234567');
    await expectUniqueRefused(
      db,
      rawApplication(id, 'Sara@Example.com', '01119876543'),
      'recruitment_applications_job_email_live_key',
      'job_id, email_norm',
      '(deleted_at IS NULL)',
    );
  });

  it('E16 / G-10 — one live application per job per phone: +20 100 123 4567 after 01001234567 is the same phone', async () => {
    const { id } = await job();
    await application(id, 'sara@example.com', '01001234567');
    await expectUniqueRefused(
      db,
      rawApplication(id, 'other@example.com', '+20 100 123 4567'),
      'recruitment_applications_job_phone_live_key',
      'job_id, phone_norm',
      '(deleted_at IS NULL)',
    );
  });

  it('E17 — once the first is deleted (its matching forms kept), the same email and phone make a new application', async () => {
    const { id } = await job();
    const first = await application(id, 'sara@example.com', '01001234567');
    // Only `deleted_at` takes it out of the partial indexes: its matching forms are still there.
    await db.recruitmentApplication.update({
      where: { id: first.id },
      data: { stage: 'REJECTED', decidedAt: new Date(), rejectionReason: 'NOT_A_FIT', deletedAt: new Date() },
    });
    const kept = await db.recruitmentApplication.findUniqueOrThrow({ where: { id: first.id }, select: { emailNorm: true, phoneNorm: true } });
    expect(kept).toEqual({ emailNorm: 'sara@example.com', phoneNorm: '+201001234567' });
    await expect(rawApplication(id, 'sara@example.com', '01001234567')).resolves.toBe(1);
  });

  it('edge case 6 — the same person may apply to two jobs', async () => {
    const a = await job();
    const b = await job();
    await application(a.id, 'omar@example.com', '01005550000');
    await expect(rawApplication(b.id, 'omar@example.com', '01005550000')).resolves.toBe(1);
  });

  it('E33 — an employee is linked to at most one application, and only to a hired one', async () => {
    const employee = await db.employee.create({
      data: {
        code: 'EMP-0901',
        nameEn: 'Sara Ahmed',
        nameAr: 'سارة أحمد',
        gender: 'FEMALE',
        dateOfBirth: new Date('1995-01-01'),
        phone: '01001234567',
        hireDate: new Date('2027-03-01'),
        stageId,
        departmentId,
        jobTitleId,
        workSystem: 'FULL_TIME',
        basicSalary: 1_000_000,
        contractStart: new Date('2027-03-01'),
        contractEnd: new Date('2028-02-29'),
      },
    });
    const { id } = await job();
    const first = await application(id, 'hired1@example.com', '01001110001');
    const second = await application(id, 'hired2@example.com', '01001110002');
    // Linked while still New: refused.
    await expectRefused(
      db.$executeRaw`UPDATE recruitment_applications SET employee_id = ${employee.id}::uuid WHERE id = ${first.id}::uuid`,
      CHECK,
      'recruitment_applications_employee_hired_check',
    );
    await db.recruitmentApplication.update({ where: { id: first.id }, data: { stage: 'HIRED', decidedAt: new Date(), employeeId: employee.id } });
    await expectUniqueRefused(
      db,
      db.$executeRaw`UPDATE recruitment_applications SET stage = 'HIRED', decided_at = now(), employee_id = ${employee.id}::uuid
        WHERE id = ${second.id}::uuid`,
      'recruitment_applications_employee_id_key',
      'employee_id',
    );
  });

  it('G-8 — a decision (hired, rejected, withdrawn) always has its decided-at date', async () => {
    const { id } = await job();
    const app = await application(id, 'decided@example.com', '01001112222');
    for (const stage of ['HIRED', 'REJECTED', 'WITHDRAWN']) {
      await expectRefused(
        db.$executeRaw`UPDATE recruitment_applications SET stage = ${stage}::"RecruitmentApplicationStage" WHERE id = ${app.id}::uuid`,
        CHECK,
        'recruitment_applications_decided_at_check',
      );
    }
    await expect(
      db.$executeRaw`UPDATE recruitment_applications SET stage = 'REJECTED', decided_at = now() WHERE id = ${app.id}::uuid`,
    ).resolves.toBe(1);
  });

  it('an application’s language is en or ar', async () => {
    const { id } = await job();
    const app = await application(id, 'lang@example.com', '01001113333');
    await expectRefused(
      db.$executeRaw`UPDATE recruitment_applications SET language = 'fr' WHERE id = ${app.id}::uuid`,
      CHECK,
      'recruitment_applications_language_check',
    );
  });

  it('E42 — a CV waiting to be deleted keeps its link until the file is gone', async () => {
    const { id } = await job();
    const app = await application(id, 'cv@example.com', '01001114444');
    await expectRefused(
      db.$executeRaw`UPDATE recruitment_applications SET cv_pending_delete = true, cv_url = NULL WHERE id = ${app.id}::uuid`,
      CHECK,
      'recruitment_applications_cv_pending_check',
    );
    const url = `/files/recruitment-cvs/${app.id}.pdf`;
    await expect(
      db.$executeRaw`UPDATE recruitment_applications SET cv_pending_delete = true, cv_url = ${url} WHERE id = ${app.id}::uuid`,
    ).resolves.toBe(1);
  });

  it('G-20 — a stage, department or job title used by a job can’t be deleted (only hidden)', async () => {
    const stage = await db.stage.create({ data: { nameEn: 'KG', nameAr: 'رياض الأطفال' } });
    const department = await db.department.create({ data: { nameEn: 'Arts', nameAr: 'فنون' } });
    const title = await db.jobTitle.create({ data: { nameEn: 'Assistant', nameAr: 'مساعد' } });
    await job({ stageId: stage.id, departmentId: department.id, jobTitleId: title.id });
    await expectRefused(db.$executeRaw`DELETE FROM stages WHERE id = ${stage.id}::uuid`, FOREIGN_KEY, 'recruitment_jobs_stage_id_fkey');
    await expectRefused(
      db.$executeRaw`DELETE FROM departments WHERE id = ${department.id}::uuid`,
      FOREIGN_KEY,
      'recruitment_jobs_department_id_fkey',
    );
    await expectRefused(db.$executeRaw`DELETE FROM job_titles WHERE id = ${title.id}::uuid`, FOREIGN_KEY, 'recruitment_jobs_job_title_id_fkey');
    // Hiding is allowed: the job keeps it.
    await expect(db.stage.update({ where: { id: stage.id }, data: { isActive: false } })).resolves.toMatchObject({ isActive: false });
  });

  it('a draft may be incomplete; an open job may not; openings stay within 1–50', async () => {
    const draft = await job({ status: 'DRAFT', titleAr: '', departmentId: null, employmentType: null });
    expect(draft.status).toBe('DRAFT');
    const complete = 'recruitment_jobs_published_complete_check';
    await expectRefused(db.$executeRaw`UPDATE recruitment_jobs SET status = 'OPEN' WHERE id = ${draft.id}::uuid`, CHECK, complete);
    const open = await job();
    await expectRefused(db.$executeRaw`UPDATE recruitment_jobs SET title_ar = '' WHERE id = ${open.id}::uuid`, CHECK, complete);
    await expectRefused(db.$executeRaw`UPDATE recruitment_jobs SET department_id = NULL WHERE id = ${open.id}::uuid`, CHECK, complete);
    await expectRefused(db.$executeRaw`UPDATE recruitment_jobs SET employment_type = NULL WHERE id = ${open.id}::uuid`, CHECK, complete);
    for (const openings of [0, 51]) {
      await expectRefused(
        db.$executeRaw`UPDATE recruitment_jobs SET openings = ${openings} WHERE id = ${open.id}::uuid`,
        CHECK,
        'recruitment_jobs_openings_check',
      );
    }
    await expect(db.$executeRaw`UPDATE recruitment_jobs SET openings = 50 WHERE id = ${open.id}::uuid`).resolves.toBe(1);
  });

  it('G-11 — a closed job always has its closed-at and how it was closed', async () => {
    const open = await job();
    const closed = 'recruitment_jobs_closed_check';
    await expectRefused(db.$executeRaw`UPDATE recruitment_jobs SET status = 'CLOSED' WHERE id = ${open.id}::uuid`, CHECK, closed);
    await expectRefused(
      db.$executeRaw`UPDATE recruitment_jobs SET status = 'CLOSED', closed_at = now() WHERE id = ${open.id}::uuid`,
      CHECK,
      closed,
    );
    await expect(
      db.$executeRaw`UPDATE recruitment_jobs SET status = 'CLOSED', closed_at = now(), closed_how = 'BY_HAND' WHERE id = ${open.id}::uuid`,
    ).resolves.toBe(1);
  });

  it('a rating is 1–5 stars, one per person per application', async () => {
    const user = await db.user.create({ data: { email: 'hana@example.com', passwordHash: 'x', name: 'Hana' } });
    const { id } = await job();
    const app = await application(id, 'rated@example.com', '01002220000');
    const rate = (stars: number) =>
      db.$executeRaw`INSERT INTO recruitment_application_ratings (id, application_id, user_id, stars, updated_at)
        VALUES (gen_random_uuid(), ${app.id}::uuid, ${user.id}::uuid, ${stars}, now())`;
    await expectRefused(rate(6), CHECK, 'recruitment_application_ratings_stars_check');
    await expect(rate(4)).resolves.toBe(1);
    await expectUniqueRefused(db, rate(5), 'recruitment_application_ratings_application_id_user_id_key', 'application_id, user_id');
  });

  it('search columns: the reference, name, email, phone and its matching form while live; the reference only once cleared', async () => {
    const { id } = await job();
    const app = await application(id, 'Mona.Ali@Example.com', '0100 333 4444');
    const searchOf = async () =>
      (await db.$queryRaw<{ search_text: string }[]>`SELECT search_text FROM recruitment_applications WHERE id = ${app.id}::uuid`)[0]
        ?.search_text;
    const live = await searchOf();
    expect(live).toContain(app.reference.toLowerCase());
    expect(live).toContain('sara ahmed');
    expect(live).toContain('mona.ali@example.com');
    expect(live).toContain('0100 333 4444');
    expect(live).toContain('+201003334444');
    await db.recruitmentApplication.update({
      where: { id: app.id },
      data: {
        fullName: null,
        email: null,
        emailNorm: null,
        phone: null,
        phoneNorm: null,
        deletedAt: new Date(),
        stage: 'WITHDRAWN',
        decidedAt: new Date(),
      },
    });
    expect(await searchOf()).toBe(app.reference.toLowerCase());
    const jobSearch = (await db.$queryRaw<{ search_text: string }[]>`SELECT search_text FROM recruitment_jobs WHERE id = ${id}::uuid`)[0]
      ?.search_text;
    expect(jobSearch).toContain('maths teacher');
  });

  it('the starting roles hold the recruitment keys BUILT_IN_ROLES gives them, with their scopes', async () => {
    const rows = await db.rolePermission.findMany({
      where: { permissionKey: { startsWith: 'recruitment.' } },
      select: { permissionKey: true, scope: true, role: { select: { key: true } } },
    });
    const stored = rows.map((r) => `${r.role.key}:${r.permissionKey}:${r.scope}`).sort();
    const expected = BUILT_IN_ROLES.flatMap((role) =>
      Object.entries(role.permissions)
        .filter(([key]) => key.startsWith('recruitment.'))
        .map(([key, scope]) => `${role.key}:${key}:${scope}`),
    ).sort();
    expect(stored).toEqual(expected);
  });
});
