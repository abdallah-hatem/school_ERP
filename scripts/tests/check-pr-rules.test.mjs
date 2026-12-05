// Tests for scripts/check-pr-rules.mjs (`pnpm pr:check`). Each test builds a throwaway git repo: the
// `base` branch is what the PR's base has, HEAD is the PR's change, committed on top. Runs with the
// unit tests (`pnpm test` → `pnpm test:scripts`), so on CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'check-pr-rules.mjs');
const MIG = 'apps/api/prisma/migrations';
const RC = 'docs/business/recent-changes';

function git(cwd, ...args) {
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, stdio: 'pipe' },
  );
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(root, path), { recursive: true, force: true });
      continue;
    }
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const BASE_FILES = {
  [`${MIG}/migration_lock.toml`]: 'provider = "postgresql"\n',
  [`${MIG}/20261201100000_first/migration.sql`]: 'CREATE TABLE a (id int);\n',
  [`${MIG}/20261203100000_second/migration.sql`]: 'CREATE TABLE b (id int);\n',
  'docs/BUILD_LOG.md': '# Build log\n',
  [`${RC}/00-recent-changes.md`]: '# Recent changes\n',
  [`${RC}/2026-12-03-081-apply-form.md`]: 'x\n',
};

/** A repo: `base` has BASE_FILES (plus `base`), HEAD adds `change` on top (null deletes a path). */
function repo({ base = {}, change = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pr-rules-'));
  git(root, 'init', '-q', '-b', 'main');
  write(root, { ...BASE_FILES, ...base });
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'branch', 'base');
  write(root, change);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'change');
  return root;
}

function check(root, { head = 'feature/x', into = 'dev', headRepo, base = 'base', ci = false } = {}) {
  const env = { ...process.env, PR_RULES_ROOT: root, PR_RULES_HEAD_REF: head, PR_RULES_BASE_REF: into };
  for (const name of ['GITHUB_ACTIONS', 'GITHUB_HEAD_REF', 'GITHUB_BASE_REF', 'GITHUB_EVENT_NAME', 'GITHUB_EVENT_PATH', 'GITHUB_REPOSITORY']) delete env[name];
  if (base) env.PR_RULES_BASE = base;
  if (headRepo !== undefined) Object.assign(env, { PR_RULES_HEAD_REPO: headRepo, PR_RULES_REPO: 'school/erp' });
  if (ci) env.GITHUB_ACTIONS = 'true';
  const run = spawnSync('node', [script], { env, encoding: 'utf8' });
  rmSync(root, { recursive: true, force: true });
  return { code: run.status, out: run.stdout + run.stderr };
}

test('a clean change passes: a new later migration, a new recent-changes file', () => {
  const r = check(
    repo({
      change: {
        [`${MIG}/20261205100000_third/migration.sql`]: 'CREATE TABLE c (id int);\n',
        [`${RC}/2026-12-05-082-new-rule.md`]: 'x\n',
        'apps/api/src/x.ts': 'export const x = 1;\n',
      },
    }),
  );
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ PR rules/);
});

test('D24 — editing, removing or renaming an applied migration fails', () => {
  const edited = check(repo({ change: { [`${MIG}/20261201100000_first/migration.sql`]: 'CREATE TABLE a (id bigint);\n' } }));
  assert.equal(edited.code, 1, edited.out);
  assert.match(edited.out, /D24: the migration 20261201100000_first is already on dev and was changed \(M migration\.sql\)/);

  const removed = check(repo({ change: { [`${MIG}/20261203100000_second`]: null } }));
  assert.equal(removed.code, 1, removed.out);
  assert.match(removed.out, /D24: the migration 20261203100000_second .*\(D migration\.sql\)/);

  const renamed = check(
    repo({
      change: {
        [`${MIG}/20261203100000_second`]: null,
        [`${MIG}/20261206100000_second/migration.sql`]: 'CREATE TABLE b (id int);\n',
      },
    }),
  );
  assert.equal(renamed.code, 1, renamed.out);
  assert.match(renamed.out, /D24: the migration 20261203100000_second/);
});

test('D24 — the lock file is not a migration', () => {
  const r = check(repo({ change: { [`${MIG}/migration_lock.toml`]: 'provider = "postgresql"\n# x\n' } }));
  assert.equal(r.code, 0, r.out);
});

test('D26 — two migrations sharing a timestamp fail, even when both are new', () => {
  const r = check(
    repo({
      change: {
        [`${MIG}/20261205100000_third/migration.sql`]: 'x',
        [`${MIG}/20261205100000_fourth/migration.sql`]: 'y',
      },
    }),
  );
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /D26: 2 migrations share the timestamp 20261205100000: 20261205100000_fourth, 20261205100000_third/);
});

test('D26 — a new migration older than the base’s latest fails (rename yours after merging dev)', () => {
  const r = check(repo({ change: { [`${MIG}/20261202100000_between/migration.sql`]: 'x' } }));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /D26: the new migration 20261202100000_between is not later than 20261203100000_second/);
});

test('D26 — a badly named migration folder fails', () => {
  const r = check(repo({ change: { [`${MIG}/2026_oops/migration.sql`]: 'x' } }));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /D26: migration folder "2026_oops"/);
});

test('P8 — the build log changes only on a docs/log-* branch', () => {
  const change = { 'docs/BUILD_LOG.md': '# Build log\n\n- #412\n' };
  const feature = check(repo({ change }), { head: 'feature/fees' });
  assert.equal(feature.code, 1, feature.out);
  assert.match(feature.out, /P8: docs\/BUILD_LOG\.md changed on "feature\/fees"/);
  for (const head of ['fix/x', 'chore/x', 'docs/team-rules']) {
    assert.equal(check(repo({ change }), { head }).code, 1, head);
  }
  const log = check(repo({ change }), { head: 'docs/log-412' });
  assert.equal(log.code, 0, log.out);
});

test('P9 — an existing recent-changes file is never edited or removed (00 included)', () => {
  const edited = check(repo({ change: { [`${RC}/2026-12-03-081-apply-form.md`]: 'y\n' } }));
  assert.equal(edited.code, 1, edited.out);
  assert.match(edited.out, /P9: docs\/business\/recent-changes\/2026-12-03-081-apply-form\.md is already on dev and was changed/);

  const index = check(repo({ change: { [`${RC}/00-recent-changes.md`]: '# Recent changes\n- x\n' } }));
  assert.equal(index.code, 1, index.out);

  const removed = check(repo({ change: { [`${RC}/2026-12-03-081-apply-form.md`]: null } }));
  assert.equal(removed.code, 1, removed.out);
  assert.match(removed.out, /was removed/);
});

test('P9 — a new file needs the name pattern and an NNN dev doesn’t have', () => {
  const taken = check(repo({ change: { [`${RC}/2026-12-05-081-other.md`]: 'x\n' } }));
  assert.equal(taken.code, 1, taken.out);
  assert.match(taken.out, /uses 081, which dev already has/);

  const badName = check(repo({ change: { [`${RC}/my-change.md`]: 'x\n' } }));
  assert.equal(badName.code, 1, badName.out);
  assert.match(badName.out, /isn't named YYYY-MM-DD-NNN-<slug>\.md/);
});

test('P8 / P9 apply to PRs into dev only (a promotion carries dev’s log and files)', () => {
  const change = { 'docs/BUILD_LOG.md': '# Build log\n- x\n', [`${RC}/2026-12-03-081-apply-form.md`]: 'y\n' };
  const r = check(repo({ change }), { head: 'dev', into: 'testing' });
  assert.equal(r.code, 0, r.out);
});

test('P11 — into testing only from dev, into production only from testing', () => {
  assert.equal(check(repo(), { head: 'dev', into: 'testing' }).code, 0);
  assert.equal(check(repo(), { head: 'testing', into: 'production' }).code, 0);

  const skip = check(repo(), { head: 'dev', into: 'production' });
  assert.equal(skip.code, 1, skip.out);
  assert.match(skip.out, /P11: a PR into production comes only from testing — this one is from "dev"/);

  const hotfix = check(repo(), { head: 'fix/urgent', into: 'testing' });
  assert.equal(hotfix.code, 1, hotfix.out);
  assert.match(hotfix.out, /P11: a PR into testing comes only from dev/);
});

test('P11 — a promotion PR from another repository’s dev fails, from ours passes', () => {
  assert.equal(check(repo(), { head: 'dev', into: 'testing', headRepo: 'school/erp' }).code, 0);
  const fork = check(repo(), { head: 'dev', into: 'testing', headRepo: 'someone/erp' });
  assert.equal(fork.code, 1, fork.out);
  assert.match(fork.out, /P11: a PR into testing comes only from this repository's dev — this one is from "someone\/erp"/);
});

test('no base on CI (HEAD is not a merge commit) fails loudly instead of skipping the diff checks', () => {
  const r = check(repo({ change: { 'docs/BUILD_LOG.md': '# Build log\n- x\n' } }), { base: null, ci: true });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /no base to compare with for dev: on CI HEAD must be a merge commit/);
});
