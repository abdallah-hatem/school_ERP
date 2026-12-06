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
const PLAN = 'docs/plans/2026-12-03-fee-discounts-plan.md';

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

/**
 * Runs the check. `body` goes in PLANS_PR_BODY (undefined = local, no PR body); `event` is written
 * as the GitHub event file instead. `branch` goes in PLANS_BRANCH unless `headRef` is given.
 */
function check(root, { branch = 'feature/fee-discounts', headRef, body, event } = {}) {
  const env = { ...process.env, PLANS_ROOT: root, PLANS_BASE_REF: 'base' };
  for (const name of ['GITHUB_HEAD_REF', 'GITHUB_EVENT_PATH', 'PLANS_BRANCH', 'PLANS_PR_BODY']) delete env[name];
  if (headRef !== undefined) env.GITHUB_HEAD_REF = headRef;
  else env.PLANS_BRANCH = branch;
  if (body !== undefined) env.PLANS_PR_BODY = body;
  let eventDir;
  if (event !== undefined) {
    eventDir = mkdtempSync(join(tmpdir(), 'plans-event-'));
    env.GITHUB_EVENT_PATH = join(eventDir, 'event.json');
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  }
  const run = spawnSync('bash', [script], { env, encoding: 'utf8' });
  rmSync(root, { recursive: true, force: true });
  if (eventDir) rmSync(eventDir, { recursive: true, force: true });
  return { code: run.status, out: run.stdout + run.stderr };
}

const without = (heading) => template.replace(new RegExp(`## ${heading}\\n\\n[^#]*`), '');
const emptied = (heading) => template.replace(new RegExp(`(## ${heading}\\n\\n)[^#]*`), '$1');
const oldPlan = '# Plan\n\n## Spec\n\nx\n\n## Tasks\n\nx\n\n## Edge cases\n\nx\n';
const planBody = `## What and why\n\nPlan: ${PLAN}\n\n## Log entry\n\nx\n`;

test('fix/, chore/ and docs/ branches are exempt (refactor/ too)', () => {
  for (const branch of ['docs/plans', 'fix/payroll-rounding', 'chore/bump-deps', 'refactor/payroll']) {
    const r = check(repo(), { branch, body: 'no plan line' });
    assert.equal(r.code, 0, `${branch}: ${r.out}`);
    assert.match(r.out, /not a feature\/ branch/);
  }
});

test('locally, with no PR body, it warns and does not fail', () => {
  const r = check(repo());
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /! feature\/fee-discounts: no PR body to read here/);
});

test('a feature PR with no Plan: line fails', () => {
  const r = check(repo(), { body: '## What and why\n\nAdds discounts.\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /feature\/fee-discounts: the PR body has no "Plan:" line/);
  assert.match(r.out, /docs\/plans\/TEMPLATE\.md/);
});

test('the PR template left as it is fails', () => {
  const r = check(repo(), { body: 'Plan: <!-- docs/plans/<file>.md, or "not needed — <reason>" -->\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /names no plan/);
});

test('Plan: not needed — <reason> passes (and fails without a reason)', () => {
  const ok = check(repo(), { body: 'Plan: not needed — a new column on the employees list\n' });
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /plan not needed — a new column on the employees list/);

  for (const body of ['Plan: not needed', 'Plan: not needed — <reason>', 'Plan: Not needed -  ']) {
    const r = check(repo(), { body });
    assert.equal(r.code, 1, `${body}: ${r.out}`);
    assert.match(r.out, /"Plan: not needed" without a reason/);
  }
});

test('a complete plan passes (in the change or on the base)', () => {
  const inChange = check(repo({ changeFiles: { [PLAN]: template } }), { body: planBody });
  assert.equal(inChange.code, 0, inChange.out);
  assert.match(inChange.out, /feature\/fee-discounts → docs\/plans\/2026-12-03-fee-discounts-plan\.md/);

  const onBase = check(repo({ baseFiles: { [PLAN]: template }, remove: [PLAN] }), { body: planBody });
  assert.equal(onBase.code, 0, onBase.out);
});

test('the Plan: line may use bold, backticks or a link', () => {
  for (const body of [`**Plan:** \`${PLAN}\``, `Plan: [the plan](${PLAN})`, `- Plan: ${PLAN}\r\n`]) {
    const r = check(repo({ changeFiles: { [PLAN]: template } }), { body });
    assert.equal(r.code, 0, `${body}: ${r.out}`);
  }
});

test('Plan: naming a missing file fails', () => {
  const r = check(repo(), { body: planBody });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /"Plan: docs\/plans\/2026-12-03-fee-discounts-plan\.md" doesn't exist on the base or in this change/);
});

test('the template is not a plan', () => {
  const r = check(repo(), { body: 'Plan: docs/plans/TEMPLATE.md' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /points at the template/);
});

test('on CI the body and branch come from the GitHub event and GITHUB_HEAD_REF', () => {
  const fails = check(repo(), { headRef: 'feature/fee-discounts', event: { pull_request: { body: 'nothing' } } });
  assert.equal(fails.code, 1, fails.out);
  assert.match(fails.out, /has no "Plan:" line/);

  const nullBody = check(repo(), { headRef: 'feature/fee-discounts', event: { pull_request: { body: null } } });
  assert.equal(nullBody.code, 1, nullBody.out);

  const ok = check(repo(), {
    headRef: 'feature/fee-discounts',
    event: { pull_request: { body: 'Plan: not needed — copy only' } },
  });
  assert.equal(ok.code, 0, ok.out);

  const push = check(repo(), { event: { ref: 'refs/heads/dev' } }); // not a PR: only warns
  assert.equal(push.code, 0, push.out);
});

test('Plan: naming a plan that lacks a heading fails, and the message names the missing heading', () => {
  const r = check(repo({ changeFiles: { [PLAN]: without('Time walk') } }), { body: planBody });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /2026-12-03-fee-discounts-plan\.md \(plan of feature\/fee-discounts\): no "## Time walk" heading/);
  assert.match(r.out, /docs\/plans\/TEMPLATE\.md/);
});

test('every required heading is checked', () => {
  const headings = [...template.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.equal(headings.length, 16);
  for (const heading of headings) {
    const r = check(repo({ changeFiles: { [PLAN]: without(heading) } }), { body: planBody });
    assert.equal(r.code, 1, `${heading}: ${r.out}`);
    assert.ok(r.out.includes(`"## ${heading}"`), `${heading}: ${r.out}`);
  }
});

test('an empty heading fails; "not needed — <reason>" under a heading passes', () => {
  const r = check(repo({ changeFiles: { [PLAN]: emptied('Notifications') } }), { body: planBody });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /"## Notifications" is empty — fill it in, or write "not needed — <reason>"/);

  const notNeeded = template.replace(/(## Blind scenarios\n\n)[^#]*/, '$1not needed — no business rules or money.\n\n');
  assert.equal(check(repo({ changeFiles: { [PLAN]: notNeeded } }), { body: planBody }).code, 0);
});

test('a "#" line inside a code block is not a heading', () => {
  const plan = template.replace(/(## Audit\n\n)[^#]*/, '$1```bash\n# a comment\n```\n\n');
  assert.equal(check(repo({ changeFiles: { [PLAN]: plan } }), { body: planBody }).code, 0);
});

test('a plan dated before 2026-12-02 passes without the new headings (grandfathered)', () => {
  const oldPath = 'docs/plans/2026-11-20-fee-discounts-plan.md';
  const old = repo({ baseFiles: { [oldPath]: oldPlan } });
  assert.equal(check(old, { body: `Plan: ${oldPath}` }).code, 0);

  const newPath = 'docs/plans/2026-12-02-fee-discounts-plan.md';
  const sameShapeNew = repo({ changeFiles: { [newPath]: oldPlan } });
  assert.equal(check(sameShapeNew, { body: `Plan: ${newPath}` }).code, 1);

  const noEdgeCases = repo({ changeFiles: { [oldPath]: '# Plan\n\n## Spec\n\n## Tasks\n' } });
  const r = check(noEdgeCases, { body: `Plan: ${oldPath}` });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /has no edge case section/);
});

test('a new module without a plan still fails, even with "not needed"', () => {
  const module = { 'apps/api/src/modules/library/library.module.ts': 'export {};\n' };
  const none = check(repo({ changeFiles: module }), { branch: 'docs/x' });
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /new module "library" \(apps\/api\/src\/modules\) has no plan/);

  const small = check(repo({ changeFiles: module }), { body: 'Plan: not needed — small' });
  assert.equal(small.code, 1, small.out);

  const withPlan = repo({ changeFiles: { ...module, 'docs/plans/2026-12-03-library-plan.md': template } });
  assert.equal(check(withPlan, { branch: 'docs/x' }).code, 0);

  const incomplete = repo({ changeFiles: { ...module, 'docs/plans/2026-12-03-library-plan.md': without('Audit') } });
  assert.equal(check(incomplete, { branch: 'docs/x' }).code, 1);

  assert.equal(check(repo({ baseFiles: module }), { branch: 'docs/x' }).code, 0);
});

// dev's CI run (a push, no GITHUB_BASE_REF) checks out the merge commit with 2 commits of history,
// then runs plans:check and pr:check in that order. plans:check must leave HEAD's parents in place:
// a depth-1 fetch of dev (the same commit as HEAD) once cut them off and failed every dev run.
test('a push on CI keeps HEAD a merge commit, so pr:check still finds its base', () => {
  const origin = mkdtempSync(join(tmpdir(), 'plans-origin-'));
  git(origin, 'init', '-q', '-b', 'dev');
  write(origin, 'docs/plans/TEMPLATE.md', template);
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'dev before');
  git(origin, 'checkout', '-q', '-b', 'chore/x');
  write(origin, 'notes.md', 'x\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'change');
  git(origin, 'checkout', '-q', 'dev');
  git(origin, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #1', 'chore/x');

  const clone = mkdtempSync(join(tmpdir(), 'plans-clone-'));
  git(clone, 'init', '-q');
  git(clone, 'remote', 'add', 'origin', `file://${origin}`);
  git(clone, 'fetch', '-q', '--depth=2', 'origin', '+refs/heads/dev:refs/remotes/origin/dev');
  git(clone, 'checkout', '-q', '-B', 'dev', 'refs/remotes/origin/dev');

  const env = { ...process.env, PLANS_ROOT: clone, GITHUB_ACTIONS: 'true' };
  for (const name of ['GITHUB_HEAD_REF', 'GITHUB_BASE_REF', 'GITHUB_EVENT_PATH', 'PLANS_BRANCH', 'PLANS_PR_BODY', 'PLANS_BASE_REF']) delete env[name];
  const run = spawnSync('bash', [script], { env, encoding: 'utf8' });
  const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', 'HEAD'], { cwd: clone, encoding: 'utf8' })
    .trim()
    .split(' ');
  rmSync(origin, { recursive: true, force: true });
  rmSync(clone, { recursive: true, force: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(parents.length, 3, 'HEAD lost its parents: pr:check would find no base');
});
