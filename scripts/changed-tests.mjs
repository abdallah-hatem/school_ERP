#!/usr/bin/env node
// The "Changed tests (fast)" CI job (owner, 2026-12-03; docs/CONVENTIONS.md → Where tests run).
// Runs only the tests a PR added or changed, plus the tests related to its changed source files, so a
// mistake in a new test shows in a few minutes instead of after the full CI. An early signal only:
// the full jobs still run every test and are what merging needs.
//
//   node scripts/changed-tests.mjs select <base-sha> <head-sha>
//       Diffs base...head, writes the plan to .changed-tests/plan.json and, on CI, the outputs
//       `any` (something to run) and `e2e` (API e2e files to run, so the job prepares Postgres).
//   node scripts/changed-tests.mjs run
//       Runs the plan package by package (all of them, even after a failure), writes a summary to
//       GITHUB_STEP_SUMMARY and exits 1 if any package failed.
//
// Per package: changed test files always run. Changed source files add the tests that import them
// (jest --findRelatedTests, vitest related), unless more than MAX_RELATED_SOURCES changed — then only
// the changed test files run. Related tests are found within a package only: a change in
// packages/shared doesn't pull in api or web tests (those read shared's build). Smoke specs are out
// of scope (they need the whole stack built).
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_RELATED_SOURCES = 25;

/** Each package's test runner and the patterns of its test and source files (repo-relative paths). */
export const PACKAGES = [
  {
    id: 'api-unit',
    label: 'API unit (jest)',
    dir: 'apps/api',
    runner: 'jest',
    // The seed's own unit tests (prisma/seed) run with the rest (the jest config's `roots`).
    test: /^apps\/api\/(src|prisma)\/.+\.spec\.ts$/,
    source: /^apps\/api\/(src|prisma)\/.+(?<!\.d)\.ts$/,
  },
  {
    id: 'api-e2e',
    label: 'API e2e (jest, Postgres)',
    dir: 'apps/api',
    runner: 'jest-e2e',
    test: /^apps\/api\/test\/.+\.e2e-spec\.ts$/,
    // e2e tests boot the whole app, so every source file is "related": changed e2e files only.
    source: null,
  },
  {
    id: 'web',
    label: 'Web (vitest)',
    dir: 'apps/web',
    runner: 'vitest',
    test: /^apps\/web\/src\/.+\.test\.tsx?$/,
    source: /^apps\/web\/src\/.+(?<!\.d)\.tsx?$/,
  },
  {
    id: 'website',
    label: 'Website (vitest)',
    dir: 'apps/website',
    runner: 'vitest',
    test: /^apps\/website\/src\/.+\.test\.tsx?$/,
    source: /^apps\/website\/src\/.+(?<!\.d)\.tsx?$/,
  },
  {
    id: 'shared',
    label: 'Shared (vitest)',
    dir: 'packages/shared',
    runner: 'vitest',
    test: /^packages\/shared\/(src|test)\/.+\.spec\.ts$/,
    source: /^packages\/shared\/src\/.+(?<!\.d)\.ts$/,
  },
  {
    id: 'scripts',
    label: 'Repo scripts (node --test)',
    dir: '.',
    runner: 'node-test',
    test: /^scripts\/tests\/.+\.test\.mjs$/,
    source: null,
  },
];

/**
 * What to run for a list of changed (added, modified or renamed — not deleted) repo-relative files.
 * Pure: the tests in scripts/tests/changed-tests.test.mjs call it directly.
 * mode: 'none' (nothing), 'tests' (only the changed test files), 'related' (tests + related tests).
 */
export function selectTests(files, { maxRelated = MAX_RELATED_SOURCES } = {}) {
  return PACKAGES.map((pkg) => {
    const tests = files.filter((f) => pkg.test.test(f));
    const sources = pkg.source ? files.filter((f) => pkg.source.test(f) && !pkg.test.test(f)) : [];
    let mode = 'none';
    let note = '';
    if (sources.length > maxRelated) {
      mode = tests.length ? 'tests' : 'none';
      note = `${sources.length} source files changed (over ${maxRelated}): related tests skipped, changed test files only`;
    } else if (sources.length) {
      mode = 'related';
    } else if (tests.length) {
      mode = 'tests';
    }
    return { id: pkg.id, label: pkg.label, dir: pkg.dir, runner: pkg.runner, mode, tests, sources: mode === 'related' ? sources : [], note };
  });
}

/** The command (in the package's folder) for one package's plan. Paths are relative to that folder. */
export function commandFor(entry, reportFile) {
  const rel = (f) => relative(entry.dir, f);
  const tests = entry.tests.map(rel);
  const all = [...entry.tests, ...entry.sources].map(rel);
  switch (entry.runner) {
    case 'jest':
      return entry.mode === 'related'
        ? ['jest', '--ci', '--passWithNoTests', '--json', `--outputFile=${reportFile}`, '--findRelatedTests', ...all]
        : ['jest', '--ci', '--json', `--outputFile=${reportFile}`, '--runTestsByPath', ...tests];
    case 'jest-e2e':
      return ['jest', '--ci', '--config', 'test/jest-e2e.json', '--runInBand', '--json', `--outputFile=${reportFile}`, '--runTestsByPath', ...tests];
    case 'vitest': {
      const report = ['--reporter=default', '--reporter=json', `--outputFile.json=${reportFile}`];
      return entry.mode === 'related'
        ? ['vitest', 'related', '--run', '--passWithNoTests', ...report, ...all]
        : ['vitest', 'run', ...report, ...tests];
    }
    case 'node-test':
      return ['node', '--test', ...tests];
    default:
      throw new Error(`unknown runner ${entry.runner}`);
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workDir = join(root, '.changed-tests');
const planFile = join(workDir, 'plan.json');

function output(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

function summary(text) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  console.log(text);
}

function select(base, head) {
  if (!base || !head) {
    console.error('usage: node scripts/changed-tests.mjs select <base-sha> <head-sha>');
    process.exit(2);
  }
  const diff = execFileSync('git', ['diff', '--name-only', '--diff-filter=d', `${base}...${head}`], { cwd: root, encoding: 'utf8' });
  const files = diff.split('\n').filter((f) => f && existsSync(join(root, f)));
  const plan = selectTests(files);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  writeFileSync(planFile, JSON.stringify(plan, null, 2));
  const toRun = plan.filter((p) => p.mode !== 'none');
  output('any', toRun.length ? 'true' : 'false');
  output('e2e', toRun.some((p) => p.id === 'api-e2e') ? 'true' : 'false');
  console.log(`${files.length} changed file(s).`);
  for (const p of plan) {
    console.log(`${p.label}: ${p.mode}${p.note ? ` (${p.note})` : ''}`);
    for (const f of [...p.tests, ...p.sources]) console.log(`  ${f}`);
  }
  if (!toRun.length) {
    summary('## Changed tests (fast)\n\nNothing to run: this PR changes no test files and no source files with unit tests.');
    summary('The full CI still runs every check.');
  }
}

function readReport(file) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    const results = r.testResults ?? [];
    return {
      files: results.length,
      failedFiles: results.filter((t) => t.status === 'failed').map((t) => relative(root, t.name)),
      tests: r.numTotalTests ?? 0,
      failedTests: r.numFailedTests ?? 0,
    };
  } catch {
    return null;
  }
}

function run() {
  const plan = JSON.parse(readFileSync(planFile, 'utf8'));
  const rows = [];
  const details = [];
  let failed = false;
  const started = Date.now();
  for (const entry of plan) {
    if (entry.mode === 'none') {
      rows.push(`| ${entry.label} | — | 0 | — | nothing to run${entry.note ? ` (${entry.note})` : ''} |`);
      continue;
    }
    const reportFile = join(workDir, `${entry.id}.json`);
    const args = commandFor(entry, reportFile);
    const t0 = Date.now();
    console.log(`::group::${entry.label}: pnpm exec ${args.join(' ')}`);
    const res = spawnSync('pnpm', ['exec', ...args], { cwd: join(root, entry.dir), stdio: 'inherit', env: process.env });
    console.log('::endgroup::');
    const secs = Math.round((Date.now() - t0) / 1000);
    const ok = res.status === 0;
    failed ||= !ok;
    const r = readReport(reportFile);
    const mode = entry.mode === 'related' ? `changed + related (${entry.tests.length} test, ${entry.sources.length} source)` : 'changed tests';
    // node --test writes no JSON report: its file count is the files it was given.
    const counts = r ? `${r.files}` : entry.runner === 'node-test' ? `${entry.tests.length}` : '?';
    const tests = r ? `${r.tests - r.failedTests}/${r.tests} passed` : '—';
    rows.push(`| ${entry.label} | ${mode} | ${counts} | ${tests} | ${ok ? 'pass' : '**FAIL**'} in ${secs}s${entry.note ? ` (${entry.note})` : ''} |`);
    if (!ok) {
      if (!res.status && res.error) console.log(`::error::${entry.label}: ${res.error.message}`);
      const list = r?.failedFiles.length ? r.failedFiles.map((f) => `- \`${f}\``).join('\n') : '- see the job log';
      details.push(`**${entry.label}** failed:\n${list}`);
      console.log(`::error::${entry.label} failed${r?.failedFiles.length ? `: ${r.failedFiles.join(', ')}` : ''}`);
    }
  }
  summary('## Changed tests (fast)\n');
  summary('An early signal only: merging still needs every full check green, and the full CI skips nothing.\n');
  summary('| Package | What ran | Test files | Tests | Result |');
  summary('| --- | --- | --- | --- | --- |');
  for (const row of rows) summary(row);
  if (details.length) summary(`\n${details.join('\n\n')}`);
  summary(`\nTotal: ${Math.round((Date.now() - started) / 1000)}s.`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'select') select(...rest);
  else if (cmd === 'run') run();
  else {
    console.error('usage: node scripts/changed-tests.mjs select <base-sha> <head-sha> | run');
    process.exit(2);
  }
}
