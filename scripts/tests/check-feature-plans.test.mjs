// Tests for scripts/check-feature-plans.sh (`pnpm plans:check`). Each test builds a throwaway git
// repo: the "base" branch is what dev would have, the working tree is the change. Runs with the
// unit tests (`pnpm test` → `pnpm test:scripts`), so on CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'check-feature-plans.sh');
const template = readFileSync(join(here, '..', '..', 'docs', 'plans', 'TEMPLATE.md'), 'utf8');

function git(cwd, ...args) {
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, stdio: 'pipe' },
  );
}

function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A repo whose base has `baseFiles`; the working tree then gets `changeFiles` on top. */
function repo({ baseFiles = {}, changeFiles = {}, remove = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'plans-check-'));
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'docs/plans/TEMPLATE.md', template);
  for (const [path, text] of Object.entries(baseFiles)) write(root, path, text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'branch', 'base');
  for (const [path, text] of Object.entries(changeFiles)) write(root, path, text);
  for (const path of remove) rmSync(join(root, path), { recursive: true });
  return root;
}

/** Runs the check; `branch` goes in PLANS_BRANCH unless `headRef` (GITHUB_HEAD_REF) is given. */
function check(root, { branch, headRef } = {}) {
  const env = { ...process.env, PLANS_ROOT: root, PLANS_BASE_REF: 'base' };
  delete env.GITHUB_HEAD_REF;
  delete env.PLANS_BRANCH;
  if (branch !== undefined) env.PLANS_BRANCH = branch;
  if (headRef !== undefined) env.GITHUB_HEAD_REF = headRef;
  const run = spawnSync('bash', [script], { env, encoding: 'utf8' });
  rmSync(root, { recursive: true, force: true });
  return { code: run.status, out: run.stdout + run.stderr };
}

const without = (heading) => template.replace(new RegExp(`## ${heading}\\n\\n[^#]*`), '');
const emptied = (heading) => template.replace(new RegExp(`(## ${heading}\\n\\n)[^#]*`), '$1');
const oldPlan = '# Plan\n\n## Spec\n\nx\n\n## Tasks\n\nx\n\n## Edge cases\n\nx\n';

test('a docs/ branch needs no plan', () => {
  const r = check(repo(), { branch: 'docs/plans-for-every-feature' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /not a feature\/ branch/);
});

test('fix/, chore/ and refactor/ branches need no plan', () => {
  for (const branch of ['fix/payroll-rounding', 'chore/bump-deps', 'refactor/payroll-service']) {
    assert.equal(check(repo(), { branch }).code, 0, branch);
  }
});

test('a feature branch without a plan fails and points at the template', () => {
  const r = check(repo(), { branch: 'feature/fee-discounts' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /feature\/fee-discounts: no plan in docs\/plans\/ whose file name contains "fee-discounts"/);
  assert.match(r.out, /copy docs\/plans\/TEMPLATE\.md to docs\/plans\/\d{4}-\d{2}-\d{2}-fee-discounts-plan\.md/);
});

test('the template itself is not a plan', () => {
  assert.equal(check(repo(), { branch: 'feature/TEMPLATE' }).code, 1);
});

test('a complete plan added in the change passes', () => {
  const root = repo({ changeFiles: { 'docs/plans/2026-12-03-fee-discounts-plan.md': template } });
  const r = check(root, { branch: 'feature/fee-discounts' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /feature\/fee-discounts → docs\/plans\/2026-12-03-fee-discounts-plan\.md/);
});

test('a complete plan already on the base passes', () => {
  const plan = 'docs/plans/2026-12-03-fee-discounts-plan.md';
  const root = repo({ baseFiles: { [plan]: template }, remove: [plan] });
  assert.equal(check(root, { branch: 'feature/fee-discounts' }).code, 0);
});

test('the branch comes from GITHUB_HEAD_REF on CI', () => {
  assert.equal(check(repo(), { headRef: 'feature/fee-discounts' }).code, 1);
  assert.equal(check(repo(), { headRef: 'fix/fee-discounts' }).code, 0);
});

test('a task branch of a bigger plan matches it', () => {
  const root = repo({ baseFiles: { 'docs/plans/2026-12-03-fee-discounts-plan.md': template } });
  assert.equal(check(root, { branch: 'feature/fee-discounts-t2' }).code, 0);
});

test('a missing heading fails, naming the heading and the template', () => {
  const root = repo({ changeFiles: { 'docs/plans/2026-12-03-fee-discounts-plan.md': without('Time walk') } });
  const r = check(root, { branch: 'feature/fee-discounts' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /2026-12-03-fee-discounts-plan\.md \(plan of feature\/fee-discounts\): no "## Time walk" heading/);
  assert.match(r.out, /docs\/plans\/TEMPLATE\.md/);
});

test('every required heading is checked', () => {
  const headings = [...template.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.equal(headings.length, 16);
  for (const heading of headings) {
    const escaped = heading.replace(/[/]/g, '\\/');
    const root = repo({ changeFiles: { 'docs/plans/2026-12-03-x-plan.md': without(escaped) } });
    const r = check(root, { branch: 'feature/x' });
    assert.equal(r.code, 1, `${heading}: ${r.out}`);
    assert.ok(r.out.includes(`"## ${heading}"`), `${heading}: ${r.out}`);
  }
});

test('an empty heading fails; "not needed — <reason>" passes', () => {
  const empty = repo({ changeFiles: { 'docs/plans/2026-12-03-x-plan.md': emptied('Notifications') } });
  const r = check(empty, { branch: 'feature/x' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /"## Notifications" is empty — fill it in, or write "not needed — <reason>"/);

  const notNeeded = template.replace(/(## Blind scenarios\n\n)[^#]*/, '$1not needed — no business rules or money.\n\n');
  const ok = repo({ changeFiles: { 'docs/plans/2026-12-03-x-plan.md': notNeeded } });
  assert.equal(check(ok, { branch: 'feature/x' }).code, 0);
});

test('a "#" line inside a code block is not a heading', () => {
  const plan = template.replace(/(## Audit\n\n)[^#]*/, '$1```bash\n# a comment\n```\n\n');
  const root = repo({ changeFiles: { 'docs/plans/2026-12-03-x-plan.md': plan } });
  assert.equal(check(root, { branch: 'feature/x' }).code, 0);
});

test('plans dated before 2026-12-02 are grandfathered: Spec, Tasks and Edge cases are enough', () => {
  const old = repo({ baseFiles: { 'docs/plans/2026-11-20-fee-discounts-plan.md': oldPlan } });
  assert.equal(check(old, { branch: 'feature/fee-discounts' }).code, 0);

  const sameShapeNew = repo({ changeFiles: { 'docs/plans/2026-12-02-fee-discounts-plan.md': oldPlan } });
  assert.equal(check(sameShapeNew, { branch: 'feature/fee-discounts' }).code, 1);

  const noEdgeCases = repo({ changeFiles: { 'docs/plans/2026-11-20-x-plan.md': '# Plan\n\n## Spec\n\n## Tasks\n' } });
  const r = check(noEdgeCases, { branch: 'feature/x' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /has no edge case section/);
});

test('a new module still needs a plan, on any branch', () => {
  const module = { 'apps/api/src/modules/library/library.module.ts': 'export {};\n' };
  const none = check(repo({ changeFiles: module }), { branch: 'docs/x' });
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /new module "library" \(apps\/api\/src\/modules\) has no plan/);

  const withPlan = repo({ changeFiles: { ...module, 'docs/plans/2026-12-03-library-plan.md': template } });
  assert.equal(check(withPlan, { branch: 'docs/x' }).code, 0);

  const existing = repo({ baseFiles: module });
  assert.equal(check(existing, { branch: 'docs/x' }).code, 0);
});
