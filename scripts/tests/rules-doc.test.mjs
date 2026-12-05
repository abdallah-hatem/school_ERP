// docs/RULES.md lists every rule and what enforces it (CONVENTIONS → The PR: a rule or guard added
// or removed updates it in the same PR). These checks keep it from drifting silently:
//   - every `## ` section of docs/CONVENTIONS.md is in RULES.md's "CONVENTIONS sections covered here"
//     table (and that table names no section CONVENTIONS doesn't have);
//   - every rule id appears once;
//   - every rule's status is one of the five;
//   - the summary table's counts match the area tables.
// Reads two files, no network, no clock: runs with the unit tests (`pnpm test` → `pnpm test:scripts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const conventions = readFileSync(join(root, 'docs/CONVENTIONS.md'), 'utf8');
const rules = readFileSync(join(root, 'docs/RULES.md'), 'utf8');

const STATUSES = ['Enforced', 'Partly', 'Not enforced', 'Review only', 'Claude behaviour'];
const COVERAGE = 'CONVENTIONS sections covered here';
const NOT_AREAS = new Set(['How to read it', 'Summary', 'Biggest gaps', COVERAGE]);

/** `## ` headings outside fenced code blocks. */
function h2(markdown) {
  let fenced = false;
  const out = [];
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    else if (!fenced && line.startsWith('## ')) out.push(line.slice(3).trim());
  }
  return out;
}

/** The lines of the `## <title>` section. */
function section(markdown, title) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  assert.notEqual(start, -1, `docs/RULES.md has no "## ${title}" section`);
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

const cells = (row) => row.split('|').slice(1, -1).map((c) => c.trim());
const tableRows = (lines) => lines.filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l)).slice(1).map(cells);

/** Rule rows per area: { area: [{ id, status }] }. */
function areas() {
  const out = {};
  for (const title of h2(rules).filter((t) => !NOT_AREAS.has(t))) {
    out[title] = tableRows(section(rules, title))
      .filter((c) => /^[A-Z]+\d+$/.test(c[0]))
      .map((c) => ({ id: c[0], status: c[3] }));
  }
  return out;
}

test('every CONVENTIONS section is in the coverage table, and the table names only real sections', () => {
  const wanted = h2(conventions);
  const listed = tableRows(section(rules, COVERAGE)).map((c) => c[0]);
  const missing = wanted.filter((t) => !listed.includes(t));
  assert.deepEqual(missing, [], `add these CONVENTIONS sections to "${COVERAGE}" in docs/RULES.md (and their rules)`);
  const stale = listed.filter((t) => !wanted.includes(t));
  assert.deepEqual(stale, [], `these rows of "${COVERAGE}" name no CONVENTIONS section (renamed or removed?)`);
});

test('every rule id appears once and has a known status', () => {
  const seen = new Map();
  for (const [area, list] of Object.entries(areas())) {
    assert.ok(list.length > 0, `the "${area}" section has no rule rows`);
    for (const { id, status } of list) {
      assert.ok(!seen.has(id), `${id} appears in both "${seen.get(id)}" and "${area}"`);
      seen.set(id, area);
      assert.ok(STATUSES.includes(status), `${id}: status "${status}" isn't one of ${STATUSES.join(', ')}`);
    }
  }
});

test('the summary table matches the area tables', () => {
  const summary = tableRows(section(rules, 'Summary')).filter((c) => c.length === STATUSES.length + 2);
  const byArea = areas();
  const totals = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const [area, list] of Object.entries(byArea)) {
    const row = summary.find((c) => c[0] === area);
    assert.ok(row, `the summary has no row for "${area}"`);
    const counts = STATUSES.map((s) => list.filter((r) => r.status === s).length);
    counts.forEach((n, i) => (totals[STATUSES[i]] += n));
    assert.deepEqual(row.slice(1).map(Number), [...counts, list.length], `the summary row for "${area}" is out of date`);
  }
  const all = summary.find((c) => c[0].replace(/\*/g, '') === 'All');
  assert.ok(all, 'the summary has no "All" row');
  const allTotal = Object.values(totals).reduce((a, b) => a + b, 0);
  assert.deepEqual(all.slice(1).map((c) => Number(c.replace(/\*/g, ''))), [...STATUSES.map((s) => totals[s]), allTotal], 'the summary\'s "All" row is out of date');
  assert.equal(summary.length, Object.keys(byArea).length + 1, 'the summary has a row for an area that has no section');
});
