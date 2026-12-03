import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUILT_IN_ROLES, applicationReference, normalizeApplicantEmail, normalizeApplicantPhone } from '@school-erp/shared';
import type { DatabaseService } from '../src/database/database.service';
import { clientForSchema, e2eDatabaseUrl } from './helpers/setup-db';

/*
 * Recruitment's foundation migration (plan T1, `20261203100000_recruitment_foundation`): replays every
 * migration file in a throwaway schema and checks what the database itself guarantees, beneath the
 * services that come in T2–T7 — one live application per job per email and per phone (E16–E18, G-10),
 * one application per employee (E33), a stage, department or job title used by a job never deleted
 * (G-20), a published job complete, the reference sequence, the search columns, and the starting
 * roles' recruitment keys.
 */

const MIGRATIONS = join(__dirname, '..', 'prisma', 'migrations');
const MIGRATION = '20261203100000_recruitment_foundation';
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
    await expect(application(id, 'Sara@Example.com', '01119876543')).rejects.toThrow();
  });

  it('E16 / G-10 — one live application per job per phone: +20 100 123 4567 after 01001234567 is the same phone', async () => {
    const { id } = await job();
    await application(id, 'sara@example.com', '01001234567');
    await expect(application(id, 'other@example.com', '+20 100 123 4567')).rejects.toThrow();
  });

  it('E17 — once the first is deleted (its contact cleared), the same email and phone make a new application', async () => {
    const { id } = await job();
    const first = await application(id, 'sara@example.com', '01001234567');
    await db.recruitmentApplication.update({
      where: { id: first.id },
      data: { deletedAt: new Date(), fullName: null, email: null, emailNorm: null, phone: null, phoneNorm: null, stage: 'REJECTED' },
    });
    await expect(application(id, 'sara@example.com', '01001234567')).resolves.toMatchObject({ jobId: id });
  });

  it('edge case 6 — the same person may apply to two jobs', async () => {
    const a = await job();
    const b = await job();
    await application(a.id, 'omar@example.com', '01005550000');
    await expect(application(b.id, 'omar@example.com', '01005550000')).resolves.toMatchObject({ jobId: b.id });
  });

  it('E33 — an employee is linked to at most one application', async () => {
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
    await db.recruitmentApplication.update({ where: { id: first.id }, data: { stage: 'HIRED', employeeId: employee.id } });
    await expect(
      db.recruitmentApplication.update({ where: { id: second.id }, data: { stage: 'HIRED', employeeId: employee.id } }),
    ).rejects.toThrow();
  });

  it('G-20 — a stage, department or job title used by a job can’t be deleted (only hidden)', async () => {
    const stage = await db.stage.create({ data: { nameEn: 'KG', nameAr: 'رياض الأطفال' } });
    const department = await db.department.create({ data: { nameEn: 'Arts', nameAr: 'فنون' } });
    const title = await db.jobTitle.create({ data: { nameEn: 'Assistant', nameAr: 'مساعد' } });
    await job({ stageId: stage.id, departmentId: department.id, jobTitleId: title.id });
    await expect(db.stage.delete({ where: { id: stage.id } })).rejects.toThrow();
    await expect(db.department.delete({ where: { id: department.id } })).rejects.toThrow();
    await expect(db.jobTitle.delete({ where: { id: title.id } })).rejects.toThrow();
    // Hiding is allowed: the job keeps it.
    await expect(db.stage.update({ where: { id: stage.id }, data: { isActive: false } })).resolves.toMatchObject({ isActive: false });
  });

  it('a draft may be incomplete; an open job may not; openings stay within 1–50', async () => {
    await expect(job({ status: 'DRAFT', titleAr: '', departmentId: null, employmentType: null })).resolves.toMatchObject({ status: 'DRAFT' });
    await expect(job({ titleAr: '' })).rejects.toThrow();
    await expect(job({ departmentId: null })).rejects.toThrow();
    await expect(job({ employmentType: null })).rejects.toThrow();
    await expect(job({ openings: 0 })).rejects.toThrow();
    await expect(job({ openings: 51 })).rejects.toThrow();
    await expect(job({ openings: 50 })).resolves.toMatchObject({ openings: 50 });
  });

  it('a rating is 1–5 stars, one per person per application', async () => {
    const user = await db.user.create({ data: { email: 'hana@example.com', passwordHash: 'x', name: 'Hana' } });
    const { id } = await job();
    const app = await application(id, 'rated@example.com', '01002220000');
    await expect(db.recruitmentApplicationRating.create({ data: { applicationId: app.id, userId: user.id, stars: 6 } })).rejects.toThrow();
    await db.recruitmentApplicationRating.create({ data: { applicationId: app.id, userId: user.id, stars: 4 } });
    await expect(db.recruitmentApplicationRating.create({ data: { applicationId: app.id, userId: user.id, stars: 5 } })).rejects.toThrow();
  });

  it('the reference sequence counts up from 1 and never repeats', async () => {
    const next = async () => Number((await db.$queryRaw<{ n: bigint }[]>`SELECT nextval('recruitment_application_reference_seq') AS n`)[0]?.n);
    const first = await next();
    expect(first).toBe(1);
    expect(await next()).toBe(2);
  });

  it('search columns: the reference, name, email and phone while live; the reference only once cleared', async () => {
    const { id } = await job();
    const app = await application(id, 'Mona.Ali@Example.com', '01003334444');
    const searchOf = async () =>
      (await db.$queryRaw<{ search_text: string }[]>`SELECT search_text FROM recruitment_applications WHERE id = ${app.id}::uuid`)[0]
        ?.search_text;
    const live = await searchOf();
    expect(live).toContain(app.reference.toLowerCase());
    expect(live).toContain('sara ahmed');
    expect(live).toContain('mona.ali@example.com');
    expect(live).toContain('01003334444');
    await db.recruitmentApplication.update({
      where: { id: app.id },
      data: { fullName: null, email: null, emailNorm: null, phone: null, phoneNorm: null, deletedAt: new Date(), stage: 'WITHDRAWN' },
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
