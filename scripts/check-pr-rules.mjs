#!/usr/bin/env node
// What a PR may change, checked on every push (`pnpm ci:local` → `pnpm pr:check`, so on CI too, in the
// required "Lint, typecheck, unit tests, module rules" job). docs/CONVENTIONS.md names each rule:
//
//   D24  an applied migration is never edited: a migration folder the base already has is unchanged
//        (no file changed, removed or renamed in it). migration_lock.toml is not a migration.
//   D26  migration folders are `<14-digit timestamp>_<name>`, no two share a timestamp, and a new one
//        is later than every migration the base has — after merging dev, rename yours (one not yet
//        merged anywhere may be renamed; an applied one may not).
//   P8   docs/BUILD_LOG.md is written only by the merger's `docs/log-*` PR into dev.
//   P9   docs/business/recent-changes/: a PR into dev only adds files, named
//        YYYY-MM-DD-NNN-<slug>.md with an NNN the base doesn't have — never edits or removes one
//        (00-recent-changes.md included).
//   P11  promotion is one way: into testing only from dev, into production only from testing.
//
// (D25 — the schema and the migrations agree — needs a database: CI's API e2e job runs
// `prisma migrate diff --exit-code`.)
//
// The base: on CI the checkout is GitHub's merge of the PR into its base (or dev's merge commit on a
// push), so it is HEAD's first parent (the checks job fetches 2 commits). Locally: the merge base
// with origin/dev. What changed: `git diff --name-status --no-renames <base> HEAD` (committed work).
//
// Overrides (scripts/tests/check-pr-rules.test.mjs):
//   PR_RULES_ROOT      the repo (default: this script's repo)
//   PR_RULES_BASE      the base commit, used as-is (default: as above)
//   PR_RULES_HEAD_REF  the PR's branch (default: GITHUB_HEAD_REF, else the current branch)
//   PR_RULES_BASE_REF  the branch the PR goes into (default: GITHUB_BASE_REF, else dev)
//   PR_RULES_HEAD_REPO the PR's head repository, owner/name (default: the event's
//                      pull_request.head.repo.full_name); PR_RULES_REPO this repository (default:
//                      GITHUB_REPOSITORY). P11 needs both equal: a fork's `dev` isn't ours.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.PR_RULES_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = 'apps/api/prisma/migrations';
const BUILD_LOG = 'docs/BUILD_LOG.md';
const RECENT = 'docs/business/recent-changes';
const PROMOTION_FROM = { testing: 'dev', production: 'testing' };

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
const lines = (text) => (text ? text.split('\n').filter(Boolean) : []);

const onCi = Boolean(process.env.GITHUB_ACTIONS);
const headRef = process.env.PR_RULES_HEAD_REF ?? (process.env.GITHUB_HEAD_REF || git('rev-parse', '--abbrev-ref', 'HEAD') || '');
const baseRef = process.env.PR_RULES_BASE_REF ?? (process.env.GITHUB_BASE_REF || 'dev');
const isPr = process.env.PR_RULES_HEAD_REF !== undefined || Boolean(process.env.GITHUB_HEAD_REF) || !onCi;

function eventHeadRepo() {
  try {
    return JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'))?.pull_request?.head?.repo?.full_name ?? null;
  } catch {
    return null; // not reported: no event file (a local run) — the head repo is then unknown
  }
}
const headRepo = process.env.PR_RULES_HEAD_REPO ?? (onCi ? eventHeadRepo() : null);
const thisRepo = process.env.PR_RULES_REPO ?? process.env.GITHUB_REPOSITORY ?? null;

function findBase() {
  if (process.env.PR_RULES_BASE) return git('rev-parse', '--verify', `${process.env.PR_RULES_BASE}^{commit}`);
  if (onCi) {
    // A PR's checkout and a push to dev (only ever a PR's merge) are both merge commits: the first
    // parent is the base. Anything else on CI is a push nobody should make — refuse it, don't guess.
    const parents = lines(git('rev-list', '--parents', '-n', '1', 'HEAD')?.replace(/ /g, '\n'));
    if (parents.length === 3) return parents[1];
    return null;
  } else {
    git('fetch', '-q', 'origin', baseRef);
  }
  return git('merge-base', `origin/${baseRef}`, 'HEAD');
}

const failures = [];
const fail = (message, hint) => failures.push(hint ? `${message}\n    ${hint}` : message);
const notes = [];

// ── P11: promotion source ─────────────────────────────────────────────────────────────────────────
if (isPr && baseRef in PROMOTION_FROM) {
  const from = PROMOTION_FROM[baseRef];
  if ((onCi || process.env.PR_RULES_HEAD_REPO !== undefined) && headRepo !== thisRepo) {
    fail(
      `P11: a PR into ${baseRef} comes only from this repository's ${from} — this one is from "${headRepo ?? 'an unknown repository'}"`,
      'promotion is one way inside this repository: dev → testing → production',
    );
  } else if (headRef !== from) {
    fail(
      `P11: a PR into ${baseRef} comes only from ${from} — this one is from "${headRef}"`,
      `promotion is one way: dev → testing → production; a fix goes through dev (CONVENTIONS → Branches, Hotfixes)`,
    );
  } else notes.push(`promotion ${from} → ${baseRef}`);
}

// ── D26 on HEAD alone: names and unique timestamps ────────────────────────────────────────────────
const migrationDirs = (ref) => lines(git('ls-tree', '-d', '--name-only', `${ref}:${MIGRATIONS}`));
const headDirs = migrationDirs('HEAD');
const stamp = (dir) => dir.slice(0, 14);
for (const dir of headDirs) {
  if (!/^\d{14}_[a-z0-9_]+$/.test(dir)) fail(`D26: migration folder "${dir}" isn't <14-digit timestamp>_<snake_case_name>`);
}
const byStamp = new Map();
for (const dir of headDirs) byStamp.set(stamp(dir), [...(byStamp.get(stamp(dir)) ?? []), dir]);
for (const [ts, dirs] of byStamp) {
  if (dirs.length > 1) {
    fail(
      `D26: ${dirs.length} migrations share the timestamp ${ts}: ${dirs.join(', ')}`,
      'rename yours to the next free timestamp (one not yet merged anywhere may be renamed; an applied one may not)',
    );
  }
}

// ── against the base ──────────────────────────────────────────────────────────────────────────────
const base = findBase();
if (!base) {
  fail(
    `no base to compare with for ${baseRef}: on CI HEAD must be a merge commit (a PR's checkout or dev's merge of one); locally origin/${baseRef} must be fetchable`,
    'the diff checks (D24, D26 order, P8, P9) can’t run without it — a direct push to dev is not allowed (CONVENTIONS → Branches)',
  );
} else {
  const changes = lines(git('diff', '--name-status', '--no-renames', base, 'HEAD')).map((line) => {
    const [status, path] = line.split('\t');
    return { status: status[0], path };
  });

  // D24: an applied migration is never edited.
  const baseDirs = migrationDirs(base);
  const baseSet = new Set(baseDirs);
  const edited = new Map();
  for (const { status, path } of changes) {
    if (!path.startsWith(`${MIGRATIONS}/`)) continue;
    const dir = path.slice(MIGRATIONS.length + 1).split('/')[0];
    if (!path.slice(MIGRATIONS.length + 1).includes('/')) continue; // migration_lock.toml
    if (baseSet.has(dir)) edited.set(dir, [...(edited.get(dir) ?? []), `${status} ${path.split('/').pop()}`]);
  }
  for (const [dir, what] of edited) {
    fail(
      `D24: the migration ${dir} is already on ${baseRef} and was changed (${what.join(', ')})`,
      'never edit an applied migration: add a new one that makes the change (CONVENTIONS → Before opening a PR)',
    );
  }

  // D26: a new migration is later than every one the base has.
  const latest = [...baseDirs].sort().pop();
  for (const dir of headDirs.filter((d) => !baseSet.has(d))) {
    if (latest && stamp(dir) <= stamp(latest)) {
      fail(
        `D26: the new migration ${dir} is not later than ${latest}, already on ${baseRef}`,
        'rename it to a timestamp after that one (CONVENTIONS → Numbers taken by parallel branches)',
      );
    }
  }

  if (isPr && baseRef === 'dev') {
    // P8: the build log has one writer, the merger's docs/log-* PR.
    if (changes.some((c) => c.path === BUILD_LOG) && !headRef.startsWith('docs/log-')) {
      fail(
        `P8: ${BUILD_LOG} changed on "${headRef}" — only the merger's docs/log-* PR writes it`,
        'put a "Log entry" section in the PR body instead (CONVENTIONS → The PR); undo the change to the log',
      );
    }

    // P9: recent changes are only ever added, each with a fresh NNN.
    const baseNnn = new Set(
      lines(git('ls-tree', '--name-only', `${base}:${RECENT}`))
        .map((f) => /^\d{4}-\d{2}-\d{2}-(\d{3})-/.exec(f)?.[1])
        .filter(Boolean),
    );
    for (const { status, path } of changes) {
      if (!path.startsWith(`${RECENT}/`)) continue;
      const name = path.slice(RECENT.length + 1);
      if (status !== 'A') {
        fail(
          `P9: ${path} is already on dev and was ${status === 'D' ? 'removed' : 'changed'}`,
          'never edit 00-recent-changes.md or another PR’s file: add one new file (CONVENTIONS → Before opening a PR)',
        );
        continue;
      }
      const match = /^\d{4}-\d{2}-\d{2}-(\d{3})-[a-z0-9-]+\.md$/.exec(name);
      if (!match) {
        fail(`P9: ${path} isn't named YYYY-MM-DD-NNN-<slug>.md`);
      } else if (baseNnn.has(match[1])) {
        fail(
          `P9: ${path} uses ${match[1]}, which dev already has`,
          'rename yours to the next free NNN (CONVENTIONS → Numbers taken by parallel branches)',
        );
      }
    }
  }
}

for (const note of notes) console.log(`  · ${note}`);
if (failures.length) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  console.log(`\npr:check failed (${failures.length}). See docs/CONVENTIONS.md for each rule.`);
  process.exit(1);
}
console.log(`  ✓ PR rules (migrations, build log, recent changes, promotion) — ${headRef || 'HEAD'} into ${baseRef}`);
