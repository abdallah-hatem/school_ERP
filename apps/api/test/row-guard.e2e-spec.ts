import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseService } from '../src/database/database.service';
import { clientForSchema } from './helpers/setup-db';
import { ALLOW_LIST } from './row-guard/allow-list';
import { countRows } from './row-guard/count-rows';
import { allowListProblems, compareCounts, deadEntries, formatLeaks } from './row-guard/guard';

/*
 * The row guard (test/row-guard): every API e2e spec file must leave each table's row count as it
 * found it. Its comparison both ways, then the real environment run on two fixture spec files — one
 * that leaks a department (must fail, naming the table and the delta) and one that cleans up (must
 * pass).
 */

const allow = [{ table: 'audit_entries', reason: 'append-only' }];

describe('Row guard — the comparison', () => {
  it('passes when every count is back where it was', () => {
    const counts = { employees: 3, departments: 1, audit_entries: 10 };
    expect(compareCounts(counts, { ...counts }, allow)).toEqual({ leaks: [], allowed: [] });
  });

  it('reports a table that grew or shrank, with before and after', () => {
    const { leaks } = compareCounts({ employees: 3, departments: 2 }, { employees: 5, departments: 1 }, allow);
    expect(leaks).toEqual([
      { table: 'departments', before: 2, after: 1 },
      { table: 'employees', before: 3, after: 5 },
    ]);
  });

  it('counts a table missing on one side as empty', () => {
    expect(compareCounts({}, { stages: 1 }, allow).leaks).toEqual([{ table: 'stages', before: 0, after: 1 }]);
    expect(compareCounts({ stages: 0 }, {}, allow).leaks).toEqual([]);
  });

  it('lets an allow-listed table change, and records that it did', () => {
    const result = compareCounts({ audit_entries: 10, users: 1 }, { audit_entries: 14, users: 1 }, allow);
    expect(result.leaks).toEqual([]);
    expect(result.allowed).toEqual([{ table: 'audit_entries', before: 10, after: 14 }]);
  });

  it('names the file, each table and its delta in the failure', () => {
    const message = formatLeaks('test/x.e2e-spec.ts', [
      { table: 'employees', before: 3, after: 5 },
      { table: 'departments', before: 2, after: 1 },
    ]);
    expect(message).toContain('test/x.e2e-spec.ts');
    expect(message).toContain('employees: 3 → 5 (+2)');
    expect(message).toContain('departments: 2 → 1 (-1)');
  });

  it('flags allow-list entries for unknown tables, duplicates and missing reasons', () => {
    expect(allowListProblems(allow, ['audit_entries', 'users'])).toEqual([]);
    expect(
      allowListProblems(
        [
          { table: 'gone', reason: 'x' },
          { table: 'users', reason: ' ' },
          { table: 'users', reason: 'y' },
        ],
        ['users'],
      ),
    ).toEqual([
      '"gone" is not a table in the schema — remove the entry',
      '"users" has no reason',
      '"users" is listed twice',
    ]);
  });

  it('finds dead allow-list entries: tables no file changed', () => {
    const list = [...allow, { table: 'login_attempts', reason: 'x' }];
    expect(deadEntries(list, ['audit_entries'])).toEqual([{ table: 'login_attempts', reason: 'x' }]);
    expect(deadEntries(list, ['audit_entries', 'login_attempts'])).toEqual([]);
  });
});

describe('Row guard — the real environment', () => {
  let db: DatabaseService;

  beforeAll(() => {
    db = clientForSchema('public');
  });

  afterAll(async () => {
    // The leaking fixture's department, so this file leaves nothing behind either.
    await db.department.deleteMany({ where: { nameEn: { startsWith: 'row-guard-fixture' } } });
    await db.$disconnect();
  });

  it('the allow-list matches the schema', async () => {
    expect(allowListProblems(ALLOW_LIST, Object.keys(await countRows(db)))).toEqual([]);
  });

  it('counts every table of the schema', async () => {
    const counts = await countRows(db);
    expect(Object.keys(counts)).toEqual(expect.arrayContaining(['employees', 'departments', 'audit_entries', 'users']));
    expect(counts.departments).toBe(await db.department.count());
  });

  it('fails a spec file that leaves a row behind, and passes one that cleans up', () => {
    const out = mkdtempSync(join(tmpdir(), 'row-guard-'));
    try {
      const report = join(out, 'report.json');
      const run = spawnSync(
        process.execPath,
        [
          join(__dirname, '../node_modules/jest/bin/jest.js'),
          '--config',
          'test/row-guard/fixtures/jest-fixtures.json',
          '--runInBand',
          '--ci',
          '--json',
          `--outputFile=${report}`,
        ],
        { cwd: join(__dirname, '..'), encoding: 'utf8', timeout: 150_000 },
      );
      expect(run.status).toBe(1);
      const results = (
        JSON.parse(readFileSync(report, 'utf8')) as { testResults: { name: string; status: string; message: string }[] }
      ).testResults;
      const byFile = (name: string) => results.find((r) => r.name.endsWith(name));
      expect(byFile('leaks.fixture-spec.ts')?.status).toBe('failed');
      expect(byFile('leaks.fixture-spec.ts')?.message).toContain(
        'Row guard: test/row-guard/fixtures/leaks.fixture-spec.ts changed the row count of 1 table(s)',
      );
      expect(byFile('leaks.fixture-spec.ts')?.message).toMatch(/departments: \d+ → \d+ \(\+1\)/);
      expect(byFile('clean.fixture-spec.ts')?.status).toBe('passed');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 180_000);
});
