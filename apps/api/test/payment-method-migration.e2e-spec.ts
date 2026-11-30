import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hasBankDetails } from '@school-erp/shared';
import type { DatabaseService } from '../src/database/database.service';
import { clientForSchema, e2eDatabaseUrl } from './helpers/setup-db';

/*
 * The payment-method migration (§3 / §6, 2026-11-30): replays every migration before it in a
 * throwaway schema, adds the blind scenarios' four employees (two with bank details, two without),
 * January approved and February still a draft, then runs it. Blind scenario 1 and lead decisions 1,
 * 3 and 15.
 */

const MIGRATIONS = join(__dirname, '..', 'prisma', 'migrations');
const PAYMENT_METHOD = '20261130100000_payment_method';
const dbUrl = e2eDatabaseUrl();

const migrationSql = (name: string) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8');
const before = readdirSync(MIGRATIONS)
  .filter((n) => /^\d{14}_/.test(n) && n < PAYMENT_METHOD)
  .sort();

function runSql(schema: string, sql: string): void {
  execFileSync('pnpm', ['exec', 'prisma', 'db', 'execute', '--stdin', '--url', dbUrl], {
    cwd: join(__dirname, '..'),
    input: `SET search_path TO "${schema}";\n${sql}`,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

const E = (n: number) => `88888888-8888-4888-8888-00000000000${n}`;
const STAGE = '22222222-2222-4222-8222-0000000000c1';
const DEPT = '33333333-3333-4333-8333-0000000000c1';
const TITLE = '44444444-4444-4444-8444-0000000000c1';
const JANUARY = '99999999-9999-4999-8999-0000000000c1';
const FEBRUARY = '99999999-9999-4999-8999-0000000000c2';

const IBAN = (d: string) => `'EG38001900050000000026318000${d}'`;
/** The fixture: Amira and Karim have bank details, Bassem and Dina none (Dina: a bank name only). */
const PEOPLE: [n: number, name: string, bankName: string, account: string, iban: string][] = [
  [1, 'Amira Hassan', "'Bank Misr'", "'1001'", IBAN('1')],
  [2, 'Bassem Adel', 'NULL', 'NULL', 'NULL'],
  [3, 'Karim Fathy', "'NBE'", "'1003'", IBAN('3')],
  [4, 'Dina Samir', "'Bank Misr'", "'  '", 'NULL'],
];

const employee = ([n, name, bank, account, iban]: (typeof PEOPLE)[number]) =>
  `('${E(n)}','EMP-000${n}','${name}','م${n}','FEMALE','1990-01-01','010','2020-01-01','${STAGE}','${DEPT}',
    '${TITLE}','FULL_TIME',900000,'2026-06-01','2027-05-31',${bank},${account},${iban},now())`;
const line = (run: string, n: number) =>
  `(gen_random_uuid(),'${run}','${E(n)}','EMP-000${n}','E${n}','م${n}','${DEPT}','D','ق',900000,'FULL_TIME',900000,30000,900000,
    'NOT_INSURED',now())`;

describe('payment method backfill (2026-11-30 migration, e2e)', () => {
  const schema = `payment_method_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  let db: DatabaseService;

  beforeAll(() => {
    for (const m of before) runSql(schema, `CREATE SCHEMA IF NOT EXISTS "${schema}";\n${migrationSql(m)}`);
    runSql(
      schema,
      `INSERT INTO "stages" ("id","name_en","name_ar","updated_at") VALUES ('${STAGE}','Primary','ابتدائي',now());
       INSERT INTO "departments" ("id","name_en","name_ar","updated_at") VALUES ('${DEPT}','Science','علوم',now());
       INSERT INTO "job_titles" ("id","name_en","name_ar","updated_at") VALUES ('${TITLE}','Teacher','معلم',now());
       INSERT INTO "employees" ("id","code","name_en","name_ar","gender","date_of_birth","phone",
         "hire_date","stage_id","department_id","job_title_id","work_system","basic_salary",
         "contract_start","contract_end","bank_name","bank_account_number","iban","updated_at")
       VALUES ${PEOPLE.map(employee).join(', ')};
       INSERT INTO "payroll_runs" ("id","month","status","approved_at","updated_at")
       VALUES ('${JANUARY}','2027-01','APPROVED',now(),now()), ('${FEBRUARY}','2027-02','DRAFT',NULL,now());
       INSERT INTO "payroll_lines" ("id","run_id","employee_id","employee_code","name_en","name_ar","department_id",
         "department_name_en","department_name_ar","basic_salary","work_system","month_salary","day_value","net",
         "insurance_status","updated_at")
       VALUES ${[1, 2, 3, 4].flatMap((n) => [line(JANUARY, n), line(FEBRUARY, n)]).join(', ')};`,
    );
    runSql(schema, migrationSql(PAYMENT_METHOD));
    db = clientForSchema(schema);
  });

  afterAll(async () => {
    await db?.$disconnect();
    runSql('public', `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`);
  });

  it('backfill_sets_bank_when_bank_details_exist_else_cash (scenario 1)', async () => {
    const rows = await db.employee.findMany({
      select: { code: true, paymentMethod: true, bankName: true, bankAccountNumber: true, iban: true },
      orderBy: { code: 'asc' },
    });
    expect(rows.map((r) => [r.code, r.paymentMethod])).toEqual([
      ['EMP-0001', 'BANK'],
      ['EMP-0002', 'CASH'],
      ['EMP-0003', 'BANK'],
      ['EMP-0004', 'CASH'],
    ]);
    // The same test as the API's (decision 1): no Bank employee is left without bank details.
    for (const r of rows) expect(r.paymentMethod === 'BANK').toBe(hasBankDetails(r));
    // Nothing else changes: the bank details are kept as they were (Dina's bank name too).
    expect(rows.find((r) => r.code === 'EMP-0004')).toMatchObject({ bankName: 'Bank Misr', bankAccountNumber: '  ' });
  });

  it('lines_of_a_run_approved_before_the_feature_are_bank (decision 3: its bank sheet stays as it was)', async () => {
    const lines = await db.payrollLine.findMany({ where: { runId: JANUARY }, select: { paymentMethod: true } });
    expect(lines).toHaveLength(4);
    expect(lines.every((l) => l.paymentMethod === 'BANK')).toBe(true);
  });

  it('a_draft_run_lines_take_the_employee_method_as_its_next_calculation_would', async () => {
    const lines = await db.payrollLine.findMany({
      where: { runId: FEBRUARY },
      select: { employeeCode: true, paymentMethod: true },
      orderBy: { employeeCode: 'asc' },
    });
    expect(lines.map((l) => l.paymentMethod)).toEqual(['BANK', 'CASH', 'BANK', 'CASH']);
  });

  it('the_backfill_is_silent: no audit entries (decision 15)', async () => {
    expect(await db.auditEntry.count({ where: { entityType: 'employee' } })).toBe(0);
  });
});
