// Tests for scripts/changed-tests.mjs — which tests the "Changed tests (fast)" CI job picks for a
// PR's changed files, and the command it runs for each package. Runs with the unit tests
// (`pnpm test` → `pnpm test:scripts`), so on CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectTests, commandFor } from '../changed-tests.mjs';

const pick = (files, opts) => Object.fromEntries(selectTests(files, opts).map((p) => [p.id, p]));

test('a docs-only change runs nothing', () => {
  const plan = pick(['docs/CONVENTIONS.md', 'README.md', '.github/workflows/ci.yml']);
  for (const p of Object.values(plan)) assert.equal(p.mode, 'none', p.id);
});

test('a new API unit test runs alone; a new e2e spec goes to the e2e package', () => {
  const plan = pick(['apps/api/src/modules/hr/payroll.spec.ts', 'apps/api/test/hr-payroll.e2e-spec.ts']);
  assert.equal(plan['api-unit'].mode, 'tests');
  assert.deepEqual(plan['api-unit'].tests, ['apps/api/src/modules/hr/payroll.spec.ts']);
  assert.equal(plan['api-e2e'].mode, 'tests');
  assert.deepEqual(plan['api-e2e'].tests, ['apps/api/test/hr-payroll.e2e-spec.ts']);
  assert.equal(plan.web.mode, 'none');
});

test('a changed source file runs its related tests; e2e helpers and spec files are not sources', () => {
  const plan = pick([
    'apps/api/src/modules/hr/payroll.service.ts',
    'apps/api/src/types.d.ts',
    'apps/api/test/helpers.ts',
    'apps/web/src/modules/hr/list.tsx',
    'apps/web/src/modules/hr/list.test.tsx',
    'packages/shared/src/rules/penalties.ts',
    'packages/shared/test/rules.spec.ts',
  ]);
  assert.equal(plan['api-unit'].mode, 'related');
  assert.deepEqual(plan['api-unit'].sources, ['apps/api/src/modules/hr/payroll.service.ts']);
  assert.equal(plan['api-e2e'].mode, 'none');
  assert.equal(plan.web.mode, 'related');
  assert.deepEqual(plan.web.tests, ['apps/web/src/modules/hr/list.test.tsx']);
  assert.deepEqual(plan.web.sources, ['apps/web/src/modules/hr/list.tsx']);
  assert.equal(plan.shared.mode, 'related');
  assert.deepEqual(plan.shared.tests, ['packages/shared/test/rules.spec.ts']);
});

test('over the cap of source files, only the changed test files run', () => {
  const sources = Array.from({ length: 4 }, (_, i) => `apps/website/src/lib/f${i}.ts`);
  const withTest = pick([...sources, 'apps/website/src/lib/f0.test.ts'], { maxRelated: 3 });
  assert.equal(withTest.website.mode, 'tests');
  assert.deepEqual(withTest.website.sources, []);
  assert.match(withTest.website.note, /4 source files/);
  const noTest = pick(sources, { maxRelated: 3 });
  assert.equal(noTest.website.mode, 'none');
});

test('commands: runTestsByPath / vitest run for changed tests, related runners otherwise', () => {
  const plan = pick([
    'apps/api/src/a.spec.ts',
    'apps/api/test/b.e2e-spec.ts',
    'apps/web/src/c.ts',
    'packages/shared/test/d.spec.ts',
  ]);
  const api = commandFor(plan['api-unit'], '/r.json');
  assert.deepEqual(api.slice(-2), ['--runTestsByPath', 'src/a.spec.ts']);
  const e2e = commandFor(plan['api-e2e'], '/r.json');
  assert.ok(e2e.includes('test/jest-e2e.json') && e2e.includes('--runInBand'));
  assert.deepEqual(e2e.slice(-1), ['test/b.e2e-spec.ts']);
  const web = commandFor(plan.web, '/r.json');
  assert.deepEqual(web.slice(0, 3), ['vitest', 'related', '--run']);
  assert.deepEqual(web.slice(-1), ['src/c.ts']);
  const shared = commandFor(plan.shared, '/r.json');
  assert.deepEqual([shared[0], shared[1], shared.at(-1)], ['vitest', 'run', 'test/d.spec.ts']);
  const related = commandFor(pick(['apps/api/src/x.ts', 'apps/api/src/x.spec.ts'])['api-unit'], '/r.json');
  assert.deepEqual(related.slice(-3), ['--findRelatedTests', 'src/x.spec.ts', 'src/x.ts']);
  const scripts = commandFor(pick(['scripts/tests/changed-tests.test.mjs']).scripts, '/r.json');
  assert.deepEqual(scripts, ['node', '--test', 'scripts/tests/changed-tests.test.mjs']);
});
