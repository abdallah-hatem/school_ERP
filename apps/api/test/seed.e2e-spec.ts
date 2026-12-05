/**
 * T16 — the demo seed, run twice against the e2e database. One test per planned edge case
 * (plan → "### T16") plus the full flow. Uses the local client data when the git-ignored
 * `prisma/seed-data.local/` exists, else the generic fallback (CI).
 *
 * The seed follows the day it runs on (`prisma/seed/data/calendar.ts`): every run here is for
 * `TODAY` (today, on the school's clock), and the expected months come from the same calendar, so
 * the spec passes on any day of any month.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ErrorCode, PayrollFlag, SEED_ADMIN_EMAIL, shiftMonth } from '@school-erp/shared';
import { assertCatalogue, loadSeedData } from '../prisma/seed/data/load';
import { demoCalendar, FIRST_DEMO_DAY, seedToday } from '../prisma/seed/data/calendar';
import { ADJUSTMENTS, LATENESS, PENALTIES, STAGE_HEADS } from '../prisma/seed/data/demo-month';
import { EMPLOYEES, generatedFields } from '../prisma/seed/data/employees';
import { HISTORY_MONTHS } from '../prisma/seed/data/history';
import { DEMO_JOB } from '../prisma/seed/data/recruitment';
import { runSeed } from '../prisma/seed/run';
import { AppModule } from '../src/app.module';
import { monthDateRange } from '../src/common/utils/dates.util';
import { normalizeEmail } from '../src/common/utils/password.util';
import { FileStorageService, SettingsService } from '../src/core/settings';
import { DatabaseService } from '../src/database/database.service';
import { PayrollService, PenaltyActionsService, PenaltyCatalogueService, PenaltyRecordsService } from '../src/modules/hr';
import { countPriorInWindow, penaltyLevel } from '../src/modules/hr/domain';
import { deleteEmployees } from './helpers/employees';
import { ACTION_ID } from './helpers/penalty-actions';
import { cleanUpSideEffects } from './helpers/side-effects';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const data = loadSeedData();
/** The day every seed run here is for, and the months it fills. */
const TODAY = seedToday({});
const calendar = demoCalendar(TODAY);
const DEMO_MONTH = calendar.demoMonth;

/** The seed's recruitment job and its applications (they hold the stages, departments and admin). */
async function wipeRecruitment(db: DatabaseService, files: FileStorageService): Promise<void> {
  const jobs = (await db.recruitmentJob.findMany({ where: { publicId: DEMO_JOB.publicId }, select: { id: true } })).map((j) => j.id);
  const apps = await db.recruitmentApplication.findMany({ where: { jobId: { in: jobs } }, select: { id: true, cvUrl: true } });
  for (const a of apps) if (a.cvUrl) await files.remove(a.cvUrl);
  const ids = apps.map((a) => a.id);
  await db.recruitmentApplicationAnswer.deleteMany({ where: { applicationId: { in: ids } } });
  await db.recruitmentApplicationNote.deleteMany({ where: { applicationId: { in: ids } } });
  await db.recruitmentApplicationRating.deleteMany({ where: { applicationId: { in: ids } } });
  await db.recruitmentInterviewRound.deleteMany({ where: { applicationId: { in: ids } } });
  await db.recruitmentApplication.deleteMany({ where: { id: { in: ids } } });
  // Only the seed's own: the "new applications" notifications about its job.
  await db.notification.deleteMany({
    where: { type: { startsWith: 'recruitment.' }, items: { some: { entityId: { in: jobs } } } },
  });
  await db.recruitmentJob.deleteMany({ where: { id: { in: jobs } } });
}

/** Empties every table the seed writes (this is an `_e2e` database — setup-env checks). */
async function wipe(db: DatabaseService, files: FileStorageService): Promise<void> {
  await wipeRecruitment(db, files);
  // The approved months' taxes (accounting's own rows, worked out from the seed's approvals).
  await db.accountingPayrollRun.deleteMany({});
  await db.payrollRun.deleteMany({});
  await db.latenessEntry.deleteMany({});
  await db.penaltyRecord.deleteMany({});
  await db.violationLevel.deleteMany({});
  await db.violation.deleteMany({});
  await db.penaltyGroup.deleteMany({});
  await db.employee.updateMany({ data: { managerId: null } });
  await deleteEmployees(db);
  // The sample contract template (its contracts and printed copies went with the employees).
  await db.contractTemplateVersion.deleteMany({});
  await db.contractTemplate.deleteMany({});
  await db.department.deleteMany({});
  await db.jobTitle.deleteMany({});
  await db.employeeGrade.deleteMany({});
  await db.stage.deleteMany({});
  await db.schoolSetting.deleteMany({});
  await db.user.deleteMany({ where: { email: SEED_ADMIN_EMAIL } });
  // The demo stage heads' accounts (their role assignments go with them).
  await db.user.deleteMany({ where: { email: { in: STAGE_HEADS.map((h) => normalizeEmail(h.email)) } } });
}

/** Row counts of everything the seed creates, plus the employee codes and the code counter. */
async function snapshot(db: DatabaseService) {
  const [users, stages, departments, jobTitles, grades, employees, groups, violations, levels] =
    await Promise.all([
      db.user.count({ where: { email: SEED_ADMIN_EMAIL } }),
      db.stage.count(),
      db.department.count(),
      db.jobTitle.count(),
      db.employeeGrade.count(),
      db.employee.count(),
      db.penaltyGroup.count(),
      db.violation.count(),
      db.violationLevel.count(),
    ]);
  const [penalties, lateness, runs, adjustments, codes, counter] = await Promise.all([
    db.penaltyRecord.count(),
    db.latenessEntry.count(),
    db.payrollRun.count(),
    db.payrollAdjustment.count(),
    db.employee.findMany({ select: { code: true }, orderBy: { code: 'asc' } }),
    db.counter.findUnique({ where: { name: 'employee_code' } }),
  ]);
  // Recruitment (T22): the demo job, its applications by stage, and the admin's stars and notes.
  const [recruitmentJobs, applications, notes, ratings, byStage, rounds] = await Promise.all([
    db.recruitmentJob.count(),
    db.recruitmentApplication.count(),
    db.recruitmentApplicationNote.count(),
    db.recruitmentApplicationRating.count(),
    db.recruitmentApplication.groupBy({ by: ['stage'], _count: true }),
    db.recruitmentInterviewRound.groupBy({ by: ['result'], _count: true }),
  ]);
  return {
    counts: {
      users,
      stages,
      departments,
      jobTitles,
      grades,
      employees,
      groups,
      violations,
      levels,
      penalties,
      lateness,
      runs,
      adjustments,
      recruitmentJobs,
      applications,
      notes,
      ratings,
    },
    applicationStages: Object.fromEntries(byStage.map((s) => [s.stage, s._count])),
    roundResults: Object.fromEntries(rounds.map((r) => [r.result, r._count])),
    codes: codes.map((c) => c.code),
    counter: counter?.value ?? 0,
  };
}

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('Seed (e2e)', () => {
  let app: INestApplicationContext;
  let db: DatabaseService;
  let first: Awaited<ReturnType<typeof snapshot>>;

  beforeAll(async () => {
    // SEED_ADMIN_PASSWORD comes from setup-env.ts (a throwaway e2e value).
    app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
    db = app.get(DatabaseService);
    await wipe(db, app.get(FileStorageService));
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await runSeed({ app, today: TODAY });
    first = await snapshot(db);
  }, 120_000);

  afterAll(async () => {
    // Let fire-and-forget history writes land, then leave the database empty for other suites.
    await new Promise((r) => setTimeout(r, 300));
    await wipe(db, app.get(FileStorageService));
    await app.close();
  });

  it('Seed run twice → no duplicate employees or admin; codes not reused', async () => {
    await runSeed({ app, today: TODAY });
    const second = await snapshot(db);

    expect(second).toEqual(first);
    expect(second.counts.users).toBe(1);
    expect(second.counts.employees).toBe(EMPLOYEES.length);
    // The counter never advanced on the second run: no code was handed out and thrown away.
    expect(second.counter).toBe(first.counter);
    expect(new Set(second.codes).size).toBe(second.codes.length);
    // Recruitment: one job, six applications in the demo's spread, three stars and two notes — once.
    expect(second.counts).toMatchObject({ recruitmentJobs: 1, applications: 6, notes: 2, ratings: 3 });
    expect(second.applicationStages).toEqual({ NEW: 2, SHORTLISTED: 1, INTERVIEW: 1, OFFER: 1, REJECTED: 1 });
    // Interview rounds (owner, 2026-12-05): at Interview a passed HR round and a scheduled Technical
    // one; at Offer a passed HR round and a passed demo lesson — once.
    expect(second.roundResults).toEqual({ PASSED: 3, SCHEDULED: 1 });
  }, 120_000);

  it('Recruitment (T22): a demo applicant HR deleted, and the job renamed, are not seeded again', async () => {
    const job = await db.recruitmentJob.findUniqueOrThrow({ where: { publicId: DEMO_JOB.publicId } });
    const [gone] = await db.recruitmentApplication.findMany({ where: { jobId: job.id, stage: 'REJECTED' } });
    await db.recruitmentJob.update({ where: { id: job.id }, data: { titleEn: 'Maths teacher (renamed)' } });
    // As Delete now leaves it: the record cleared, the row kept.
    await db.recruitmentApplication.update({
      where: { id: gone.id },
      data: { deletedAt: new Date(), fullName: null, email: null, emailNorm: null, phone: null, phoneNorm: null },
    });
    try {
      await runSeed({ app, today: TODAY });
      expect(await db.recruitmentJob.count()).toBe(1);
      expect(await db.recruitmentApplication.count()).toBe(6);
    } finally {
      await db.recruitmentJob.update({ where: { id: job.id }, data: { titleEn: job.titleEn } });
    }
  }, 120_000);

  it('S68 (seed twice, school renames kept) + edge case 27: seed run twice, or after the school renamed "Warning" → the ten are ensured by code, never renamed back', async () => {
    const actions = app.get(PenaltyActionsService);
    expect(await db.penaltyAction.count({ where: { code: { not: null } } })).toBe(10);
    await actions.update(ACTION_ID.WARNING, { nameEn: 'Written warning', isActive: false }, null);
    try {
      await runSeed({ app, today: TODAY });
      const warning = await db.penaltyAction.findUniqueOrThrow({ where: { id: ACTION_ID.WARNING }, select: { nameEn: true, isActive: true } });
      expect(warning).toEqual({ nameEn: 'Written warning', isActive: false });
      expect(await db.penaltyAction.count({ where: { code: { not: null } } })).toBe(10);
    } finally {
      await actions.update(ACTION_ID.WARNING, { nameEn: 'Warning', isActive: true }, null);
    }
  }, 120_000);

  it('S68 (unknown code stops the seed) + edge case 28: a catalogue naming an unknown action code → the seed stops with a clear error', () => {
    const catalogue = {
      groups: [
        {
          nameEn: 'G',
          nameAr: 'م',
          violations: [{ nameEn: 'Late', nameAr: 'تأخر', levels: [{ action: 'NO_SUCH_ACTION' }] }],
        },
      ],
    };
    expect(() => assertCatalogue(catalogue, 'local')).toThrow('names an unknown penalty action code "NO_SUCH_ACTION"');
    // A school's own action named in `actions` is known.
    expect(() =>
      assertCatalogue({ ...catalogue, actions: [{ code: 'NO_SUCH_ACTION', nameEn: 'Own', nameAr: 'خاص', effect: 'RECORD_ONLY' }] }, 'local'),
    ).not.toThrow('unknown penalty action');
  });

  it('Exactly one seeded employee (no. 1, a man) has the portrait photo; re-seeding keeps it', async () => {
    const withPhoto = await db.employee.findMany({
      where: { photoUrl: { not: null } },
      select: { nameEn: true, gender: true, photoUrl: true },
    });
    expect(withPhoto).toHaveLength(1);
    expect(withPhoto[0]).toMatchObject({ nameEn: EMPLOYEES[0].nameEn, gender: 'MALE' });
    expect(withPhoto[0].photoUrl).toMatch(/^\/files\/employee-photos\/.+\.jpg$/);
    await runSeed({ app, today: TODAY });
    const again = await db.employee.findMany({ where: { photoUrl: { not: null } }, select: { photoUrl: true } });
    expect(again).toEqual([{ photoUrl: withPhoto[0].photoUrl }]);
  }, 120_000);

  it('Re-seeding after the catalogue data changed updates groups and violations by English name, creating nothing', async () => {
    const catalogue = app.get(PenaltyCatalogueService);
    const seedGroup = data.catalogue.groups[1];
    const seedViolation = seedGroup.violations[0];
    const group = await db.penaltyGroup.findFirstOrThrow({ where: { nameEn: seedGroup.nameEn } });
    const violation = await db.violation.findFirstOrThrow({
      where: { groupId: group.id, nameEn: seedViolation.nameEn },
    });
    // Stand-in for an older seed's wording and levels.
    await catalogue.updateGroup(group.id, { nameAr: 'اسم قديم للمجموعة' }, null);
    await catalogue.updateViolation(
      violation.id,
      {
        nameAr: 'اسم قديم',
        note: null,
        oncePerDay: !(seedViolation.oncePerDay ?? true),
        levels: [{ level: 1, actionId: ACTION_ID.NOTICE }],
      },
      null,
    );

    await runSeed({ app, today: TODAY });

    const after = await db.violation.findUniqueOrThrow({
      where: { id: violation.id },
      include: { levels: { orderBy: { level: 'asc' } }, group: true },
    });
    expect(after.group.nameAr).toBe(seedGroup.nameAr);
    expect(after.nameAr).toBe(seedViolation.nameAr);
    expect(after.note).toBe(seedViolation.note ?? null);
    expect(after.oncePerDay).toBe(seedViolation.oncePerDay ?? true);
    const codes = new Map((await db.penaltyAction.findMany({ select: { id: true, code: true } })).map((a) => [a.id, a.code]));
    expect(after.levels.map((l) => [codes.get(l.actionId), l.days === null ? null : Number(l.days)])).toEqual(
      seedViolation.levels.map((l) => [l.action, l.days ?? null]),
    );
    expect((await snapshot(db)).counts).toEqual(first.counts);
  }, 120_000);

  it('Seeded catalogue = 4 groups, 72 violations, each with 1–5 gap-free levels; DEDUCT_DAYS levels have days > 0', async () => {
    const groups = await db.penaltyGroup.findMany({
      include: { violations: { include: { levels: true } } },
    });
    const violations = groups.flatMap((g) => g.violations);

    expect(groups).toHaveLength(4);
    const expected = data.catalogue.groups.reduce((n, g) => n + g.violations.length, 0);
    expect(violations).toHaveLength(data.source === 'local' ? 72 : expected);
    for (const v of violations) {
      const numbers = v.levels.map((l) => l.level).sort((a, b) => a - b);
      expect(numbers.length).toBeGreaterThanOrEqual(1);
      expect(numbers.length).toBeLessThanOrEqual(5);
      expect(numbers).toEqual(numbers.map((_, i) => i + 1));
      for (const l of v.levels) {
        if (l.actionId === ACTION_ID.DEDUCT_DAYS) expect(Number(l.days)).toBeGreaterThan(0);
      }
    }
  });

  it('Seeded once-per-day flags (§4): on unless the data marks the violation as repeating in a day', async () => {
    const rows = await db.violation.findMany({
      select: { nameEn: true, oncePerDay: true, group: { select: { nameEn: true } } },
    });
    const flag = new Map(rows.map((r) => [`${r.group.nameEn}|${r.nameEn}`, r.oncePerDay]));
    for (const g of data.catalogue.groups) {
      for (const v of g.violations) {
        expect([v.nameEn, flag.get(`${g.nameEn}|${v.nameEn}`)]).toEqual([v.nameEn, v.oncePerDay ?? true]);
      }
    }
    // Late to class happens several times a day: every catalogue lets it repeat.
    const late = data.catalogue.groups.flatMap((g) => g.violations).find((v) => v.seedKey === 'late-to-class')!;
    expect(late.oncePerDay).toBe(false);
  });

  it('Seeded repeated penalties carry the levels penaltyLevel() gives over earlier approved ones', async () => {
    const window = (await app.get(SettingsService).getValues(['hr.penalties.repetitionWindow']))[
      'hr.penalties.repetitionWindow'
    ];
    const records = await db.penaltyRecord.findMany({
      include: { violation: { include: { levels: true } } },
    });
    const approved = records.filter((r) => r.status === 'APPROVED');
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    // Every record's place in the repeat order: date, then when recorded, then id (§4).
    const positions = records.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      violationId: r.violationId,
      status: r.status,
      date: iso(r.date),
      recordedAt: r.createdAt,
    }));

    for (const r of approved) {
      const target = positions.find((p) => p.id === r.id)!;
      const prior = countPriorInWindow(target, window, positions);
      expect(r.level).toBe(penaltyLevel(prior, r.violation.levels));
      const catalogueLevel = r.violation.levels.find((l) => l.level === r.level)!;
      expect(r.actionId).toBe(catalogueLevel.actionId);
    }
    // The demo really repeats: someone reached level 3, someone else level 2.
    expect(Math.max(...approved.map((r) => r.level))).toBe(3);
    expect(approved.filter((r) => r.level === 2).length).toBeGreaterThanOrEqual(2);
    // Same date, same violation, same employee: the one recorded first is level 1, the next 2.
    const sameDay = approved
      .filter((r) =>
        approved.some(
          (o) =>
            o.id !== r.id &&
            o.employeeId === r.employeeId &&
            o.violationId === r.violationId &&
            iso(o.date) === iso(r.date),
        ),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(sameDay.map((r) => r.level)).toEqual([1, 2]);
  });

  it('Seeding again later in the same month (the calendar may place the days differently) creates nothing', async () => {
    // A day of the same period: the month's last day, or — while the demo month is last month (the
    // first days of a month) — the last of those days.
    const [y, m] = TODAY.split('-').map(Number) as [number, number];
    const later =
      DEMO_MONTH === TODAY.slice(0, 7)
        ? new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
        : `${TODAY.slice(0, 7)}-0${FIRST_DEMO_DAY - 1}`;
    const summary = await runSeed({ app, today: later });
    expect(summary).toMatchObject({ month: DEMO_MONTH, monthSeeded: true });
    expect(await snapshot(db)).toEqual(first);
  }, 120_000);

  it('A database seeded for another month is refused before any write, naming what to do', async () => {
    const nextPeriod = `${shiftMonth(DEMO_MONTH, 2)}-15`;
    const pastPeriod = `${shiftMonth(DEMO_MONTH, -8)}-15`;
    for (const today of [nextPeriod, pastPeriod]) {
      await expect(runSeed({ app, today })).rejects.toThrow(/seeded for (an earlier month|a later date)[\s\S]*Seed a fresh database/);
    }
    expect(await snapshot(db)).toEqual(first);
  }, 120_000);

  it('The demo month\'s penalties are all in the demo month and never after today', async () => {
    const records = await db.penaltyRecord.findMany({ where: { date: monthDateRange(DEMO_MONTH) }, select: { date: true } });
    expect(records).toHaveLength(PENALTIES.length);
    for (const r of records) expect(r.date.toISOString().slice(0, 10) <= TODAY).toBe(true);
    // Nothing anywhere after the demo month either.
    expect(await db.penaltyRecord.count({ where: { date: { gte: monthDateRange(DEMO_MONTH).lt } } })).toBe(0);
  });

  it('The seeded demo-month run recalculates with penalty, lateness and adjustment lines, and PENDING_PENALTIES where penalties are pending', async () => {
    const run = await db.payrollRun.findUniqueOrThrow({ where: { month: DEMO_MONTH } });
    expect(run.status).toBe('DRAFT');
    const payroll = app.get(PayrollService);

    await payroll.recalculate(run.id);
    // A run's read pages its lines (≤ 500): one page holds the seed's staff.
    const recalculated = await payroll.get(run.id, { limit: 500 });
    const lines = recalculated.lines;
    const active = EMPLOYEES.filter((e) => !e.inactive).length;
    expect(lines).toHaveLength(active);
    expect(lines.some((l) => l.penaltyAmount! > 0 && l.penaltyDays > 0)).toBe(true);
    expect(lines.some((l) => l.latenessAmount! > 0 && l.latenessDays > 0)).toBe(true);
    expect(lines.some((l) => l.adjustmentAdditions! > 0)).toBe(true);
    expect(lines.some((l) => l.adjustmentDeductions! > 0)).toBe(true);
    // Every seeded adjustment's employee has a line on this one page: each rides on its line.
    expect(lines.flatMap((l) => l.adjustments)).toHaveLength(ADJUSTMENTS.length);
    expect(recalculated.notAppliedAdjustments).toHaveLength(0);

    const pendingIds = new Set(
      (await db.penaltyRecord.findMany({ where: { status: { in: ['PENDING_REVIEW', 'WAITING_HR'] } } })).map((p) => p.employeeId),
    );
    expect(pendingIds.size).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l.flags.includes(PayrollFlag.PENDING_PENALTIES)).toBe(pendingIds.has(l.employeeId));
    }
    await expect(payroll.approve(run.id, null)).rejects.toMatchObject({
      code: ErrorCode.PENDING_PENALTIES,
    });
  });

  it('No credentials or client catalogue text in tracked files', () => {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
    const tracked = git('ls-files').split('\n').filter(Boolean);

    expect(tracked.filter((p) => p.includes('seed-data.local/'))).toEqual([]);
    expect(tracked.filter((p) => /(^|\/)\.env$|\.local\.md$|CREDENTIALS/.test(p))).toEqual([]);
    // Throws (non-zero exit) if the folder were not ignored.
    git('check-ignore', '-q', 'apps/api/prisma/seed-data.local/catalogue.json');

    if (data.source !== 'local') return;
    // The school's names, the regulations' Arabic wording, and the English renderings long enough
    // to be distinctive (a short generic phrase like "Using a phone in class" is fair game for a
    // test fixture elsewhere).
    const violations = data.catalogue.groups.flatMap((g) => g.violations);
    const needles = [
      data.school.nameEn,
      data.school.nameAr,
      ...violations.map((v) => v.nameAr).filter((s) => s.length >= 12),
      ...violations.map((v) => v.nameEn).filter((s) => s.length >= 30),
    ];
    const text = tracked.filter((p) => /\.(ts|tsx|js|mjs|cjs|json|md|css|html|ya?ml|txt)$/.test(p));
    for (const path of text) {
      if (path === 'pnpm-lock.yaml') continue;
      const content = readFileSync(join(REPO_ROOT, path), 'utf8');
      const leaked = needles.filter((n) => content.includes(n));
      expect({ path, leaked }).toEqual({ path, leaked: [] });
    }
  });

  it('full flow: admin, identity, lists, staff, the demo month\'s lateness, penalties and the DRAFT run', async () => {
    const school = await app.get(SettingsService).getSchoolSettings();
    expect(school.nameEn).toBe(data.school.nameEn);
    expect(school.nameAr).toBe(data.school.nameAr);
    if (data.logoPath) expect(school.logoUrl).toMatch(/^\/files\/logo\/logo-.+\.png$/);

    expect(await db.stage.count()).toBe(4);
    // §3: exactly one stage is the "no stage" entry, marked by the seed — the "None" one.
    const noStage = await db.stage.findMany({ where: { isNoStage: true }, select: { nameEn: true } });
    expect(noStage).toEqual([{ nameEn: 'None' }]);
    expect(await db.department.count()).toBeGreaterThanOrEqual(10);
    expect(await db.jobTitle.count()).toBeGreaterThanOrEqual(15);
    // §3 (owner, 2026-11-24): the example grades, and the active demo staff each hold one.
    expect(await db.employeeGrade.count()).toBeGreaterThanOrEqual(4);
    expect(await db.employee.count({ where: { employeeGradeId: null } })).toBe(0);
    expect(await db.employee.count({ where: { status: 'INACTIVE' } })).toBe(2);
    expect(await db.employee.count({ where: { managerId: { not: null } } })).toBeGreaterThan(5);
    // §3: the leading titles manage people, and every seeded manager holds one.
    expect(await db.jobTitle.count({ where: { managesPeople: true } })).toBeGreaterThanOrEqual(3);
    expect(
      await db.employee.count({
        where: { managerId: { not: null }, manager: { jobTitle: { managesPeople: false } } },
      }),
    ).toBe(0);
    const workSystems = await db.employee.groupBy({ by: ['workSystem'], _count: true });
    expect(workSystems).toHaveLength(4);
    const salaries = await db.employee.aggregate({
      _min: { basicSalary: true },
      _max: { basicSalary: true },
    });
    expect(salaries._min.basicSalary).toBeGreaterThanOrEqual(500_000);
    expect(salaries._max.basicSalary).toBeLessThanOrEqual(2_000_000);

    expect(await db.latenessEntry.count({ where: { month: DEMO_MONTH } })).toBe(LATENESS.length);
    // The demo month's own penalties (the months before it carry approved ones of their own, below).
    const byStatus = await db.penaltyRecord.groupBy({
      by: ['status'],
      where: { date: { gte: new Date(`${DEMO_MONTH}-01T00:00:00Z`) } },
      _count: true,
    });
    const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
    // §4 two steps (owner 2026-11-21): the demo has a penalty in every status.
    for (const status of ['PENDING_REVIEW', 'WAITING_HR', 'APPROVED', 'REJECTED', 'CANCELLED'] as const) {
      const expected = PENALTIES.filter((p) => p.status === status).length;
      expect({ status, count: count(status) }).toEqual({ status, count: expected });
      expect(expected).toBeGreaterThan(0);
    }
    // The multi-stage teacher's prep penalty is prep's (the primary head never sees it).
    const prep = await db.stage.findFirst({ where: { nameEn: 'Preparatory' }, select: { id: true } });
    expect(await db.employeeStage.count({ where: { stageId: prep!.id } })).toBeGreaterThan(0);
    expect(await db.payrollAdjustment.count()).toBe(ADJUSTMENTS.length);
  });

  it('the six months before the demo month are approved, with their lateness, penalties and taxes (the dashboard charts)', async () => {
    const months = calendar.historyMonths;
    expect(months).toHaveLength(HISTORY_MONTHS.length);
    expect(months[months.length - 1]).toBe(shiftMonth(DEMO_MONTH, -1));
    const runs = await db.payrollRun.findMany({ where: { month: { in: months } }, select: { month: true, status: true } });
    expect(runs.map((r) => r.month).sort()).toEqual([...months].sort());
    expect(runs.every((r) => r.status === 'APPROVED')).toBe(true);
    expect(await db.accountingPayrollRun.count({ where: { month: { in: months } } })).toBe(months.length);
    const historyPenalties = HISTORY_MONTHS.reduce((n, h) => n + h.penalties.length, 0);
    expect(
      await db.penaltyRecord.count({ where: { status: 'APPROVED', date: { lt: new Date(`${DEMO_MONTH}-01T00:00:00Z`) } } }),
    ).toBe(historyPenalties);
    // The demo month's penalties go to other employees, so their repeat levels are as written.
    const demoPeople = new Set(PENALTIES.map((p) => p.employee));
    expect(HISTORY_MONTHS.flatMap((h) => h.penalties).some(([n]) => demoPeople.has(n))).toBe(false);
    // Only these seven months have payroll.
    expect(await db.payrollRun.count()).toBe(months.length + 1);
  });

  // The tests below add the school's own records; they run last (afterAll wipes them).

  it('A penalty recorded in the demo (backdated between two of the seed\'s) is never taken for a seed record on a re-run', async () => {
    const employee = await db.employee.findUniqueOrThrow({
      where: { nationalId: generatedFields(EMPLOYEES.find((e) => e.n === 14)!).nationalId },
      select: { id: true },
    });
    const seedViolation = data.catalogue.groups.flatMap((g) => g.violations).find((v) => v.seedKey === 'unexcused-absence')!;
    const violation = await db.violation.findFirstOrThrow({ where: { nameEn: seedViolation.nameEn }, select: { id: true } });
    // The free day between EMP-0014's first and second seeded absence (DEMO_SCRIPT, backdated step).
    const first = calendar.demoDate(PENALTIES.find((p) => p.employee === 14)!.day);
    const free = new Date(Date.parse(`${first}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const own = await app.get(PenaltyRecordsService).create({ employeeId: employee.id, violationId: violation.id, date: free, note: null }, null);
    const before = await db.penaltyRecord.findUniqueOrThrow({ where: { id: own.id } });

    await runSeed({ app, today: TODAY });

    expect(await db.penaltyRecord.findUniqueOrThrow({ where: { id: own.id } })).toEqual(before);
    expect(await db.penaltyRecord.count({ where: { date: monthDateRange(DEMO_MONTH) } })).toBe(PENALTIES.length + 1);
  }, 120_000);

  it('On the 1st–3rd (the demo month is last month), the school\'s own run for the current month doesn\'t stop the seed', async () => {
    const current = shiftMonth(DEMO_MONTH, 1);
    await app.get(PayrollService).create(current, null);
    const runs = await db.payrollRun.count();
    // The 2nd of the month after the demo month: the same period.
    const summary = await runSeed({ app, today: `${current}-02` });
    expect(summary).toMatchObject({ month: DEMO_MONTH, monthSeeded: true });
    expect(await db.payrollRun.count()).toBe(runs);
    // From the 4th, the demo month is that month: the database's demo month is then an earlier one.
    await expect(runSeed({ app, today: `${current}-10` })).rejects.toThrow(/seeded for an earlier month/);
  }, 120_000);
});
