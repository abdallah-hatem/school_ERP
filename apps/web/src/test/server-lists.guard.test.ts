import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Owner rule (2026-11-21, absolute): no paging, filtering, sorting or searching of lists in the
 * browser — the API does all four, and the totals over "all N" too. Three guards keep it:
 *
 * 1. At run time, `DataTable` throws (outside production) when handed more rows than its page
 *    size (`assertServerPage`): a whole list handed in to slice can't render in a test or in dev.
 * 2. Lint `local/no-client-list-work` (type-aware, tooling/eslint/frontend-rules.mjs): `.filter`,
 *    `.sort`, `.toSorted`, `.reduce`, `.slice(…)` and totals added up in a loop, on any array of the
 *    API's record types (`packages/shared/src/types`) — whatever the variable is called.
 * 3. This scan of `apps/web/src` (tests and fixtures left out), for what types can't see: the text
 *    matcher, a case-folded `includes` or an `includes(q)`, a page slice (also one cut from a
 *    computed start), a page count from a length, a pagination `total` from an array's length, and
 *    any `.sort(` / `.toSorted(` / `localeCompare` — on any array, typed or not.
 *
 * An exception names its exact line (the trimmed text) and says why; a whole file is never allowed,
 * and an entry whose line is gone fails as stale (rules audit D37 / M3, 2026-12-05; tightened after
 * the review of #417).
 */

const SRC = join(__dirname, '..');

/** Lines the scan may find a pattern on: file, the line's exact trimmed text, the pattern, why. */
const ALLOWED: { file: string; line: string; pattern: string; why: string }[] = [
  {
    file: 'core/audit/components/record-history.tsx',
    line: '.sort((a, b) => a.label.localeCompare(b.label, locale));',
    pattern: 'sort',
    why: "The History tab's field filter: the record's changed field KEYS (code identifiers, bounded by the schema), ordered by their translated label — the API can't order by a label it doesn't have.",
  },
  {
    file: 'core/audit/components/record-history.tsx',
    line: '.sort((a, b) => a.label.localeCompare(b.label, locale));',
    pattern: 'locale-compare',
    why: 'The same field keys, compared by their translated label.',
  },
  {
    file: 'core/audit/lib/entry-text.ts',
    line: 'return keys.sort((a, b) => rank(a) - rank(b));',
    pattern: 'sort',
    why: "One audit entry's own changed field keys, in a fixed display order.",
  },
  {
    file: 'core/audit/lib/entry-text.ts',
    line: "if (action === 'hr.payroll.approve') return [...rows].sort((x, y) => Number(x.field !== 'status') - Number(y.field !== 'status'));",
    pattern: 'sort',
    why: "One audit entry's own changed fields, status first.",
  },
  {
    file: 'core/notifications/components/type-switch-list.tsx',
    line: "const ordered = [...rows].sort((a, b) => (a.category === b.category ? 0 : a.category === 'approval' ? -1 : 1));",
    pattern: 'sort',
    why: 'The notification types are a constant in code (`NOTIFICATION_TYPES`), grouped approvals first.',
  },
  {
    file: 'shared/components/ui/combobox.tsx',
    line: 'server ? list : list.filter((o) => matchesSearch(query, [o.label, ...(o.hint ? [o.hint] : []), ...(o.keywords ?? [])]));',
    pattern: 'matcher',
    why: 'A combobox WITHOUT `server` filters its own short options: code lists (enums such as a status, a work system). Every picker over records passes `server` and the API searches.',
  },
  {
    file: 'modules/settings/components/violation-dialog.tsx',
    line: 'levels: [...v.levels].sort((a, b) => a.level - b.level).map((l) => ({ actionId: l.action.id, value: valueOf(l) })),',
    pattern: 'sort',
    why: "One violation's own levels (1, 2, 3…), in order, in its edit form.",
  },
  {
    file: 'modules/settings/components/catalogue-section.tsx',
    line: 'const levels = [...violation.levels].sort((a, b) => a.level - b.level);',
    pattern: 'sort',
    why: "One violation's own levels (1, 2, 3…), in order, in its row.",
  },
  {
    file: 'modules/settings/components/hr-rules-section.tsx',
    line: 'steps: [...s.lateness.steps].sort((a, b) => a.hour - b.hour).map((step) => ({ days: step.days })),',
    pattern: 'sort',
    why: "The lateness rule's own steps (hour 1, 2…), a setting value, in its form.",
  },
  {
    file: 'modules/hr/lateness/describe-rule.ts',
    line: 'return [...rule.steps].sort((a, b) => a.hour - b.hour);',
    pattern: 'sort',
    why: "The lateness rule's own steps, put in words.",
  },
  {
    file: 'modules/hr/employees/lib/stage-band.ts',
    line: 'const ordered = [...stages].filter((s) => !s.isNoStage).sort((a, b) => a.sortOrder - b.sortOrder);',
    pattern: 'sort',
    why: "A colour per stage by its place in the school's order (the cards' bands): a colour map from the API's stage order, not a list on screen.",
  },
  {
    file: 'modules/settings/lib/catalogue-search.ts',
    line: 'return [text.slice(0, at), text.slice(at, at + q.length), text.slice(at + q.length)];',
    pattern: 'slice-range',
    why: 'Cuts one name around the matched text to highlight it — a string, not a list.',
  },
  {
    file: 'modules/access/components/permission-groups.tsx',
    line: "{t('access.roleForm.groupCount', { on, total: keys.length })}",
    pattern: 'length-total',
    why: "A role form's count of a module's permission keys — the keys are code (`PERMISSIONS`), not records.",
  },
  {
    file: 'modules/hr/contract-templates/components/fields-panel.tsx',
    line: "return matchesSearch(query, [f.name, f.otherName, f.sample ?? '']);",
    pattern: 'matcher',
    why: "The template editor's Fields panel: the 19 contract fields are a constant in code (`CONTRACT_FIELDS`), searched by their names in both languages and their sample.",
  },
  {
    file: 'modules/hr/contract-templates/editor/optional.ts',
    line: 'const slice = state.doc.slice(from, to).content;',
    pattern: 'slice-range',
    why: "The editor document's selected range (ProseMirror `doc.slice`) — the template's text, not a list.",
  },
];

const PATTERNS: { name: string; re: RegExp; what: string }[] = [
  { name: 'matcher', re: /\b(matchesSearch|searchKey)\s*\(/, what: 'the text matcher (the API searches lists)' },
  { name: 'includes', re: /\.to(Locale)?LowerCase\(\)\s*\.includes\(/, what: 'a case-folded includes (a client-side search)' },
  { name: 'page-slice', re: /\.slice\(\s*\(\s*\w+\s*-\s*1\s*\)\s*\*/, what: 'a page slice (the API pages)' },
  { name: 'page-count', re: /Math\.ceil\([^)]*\.length\s*\/\s*\w+/, what: 'a page count from a length (the API counts)' },
  { name: 'length-total', re: /\btotal:\s*[\w.?!]+\.length\b(?!\s*[-+*/])/, what: "a pagination total from an array's length (the API counts)" },
  { name: 'sort', re: /\.sort\(/, what: 'a sort (the API orders lists)' },
  { name: 'to-sorted', re: /\.toSorted\(/, what: 'a sort (the API orders lists)' },
  { name: 'locale-compare', re: /\.localeCompare\(/, what: 'a comparison by text, for a sort (the API orders lists)' },
  { name: 'includes-search', re: /\.includes\(\s*(q|search|term|needle|query)\s*\)/, what: 'a search by `includes` (the API searches lists)' },
  { name: 'slice-range', re: /\.slice\(\s*(?!0\s*[,)])[^,()]+,/, what: 'a slice from a computed start (a page cut from a range; the API pages)' },
];

const isComment = (line: string) => /^\s*(\/\/|\*|\/\*)/.test(line);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === 'test' || name === '__tests__' || name === 'node_modules') continue;
      sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe('no client-side lists (owner, 2026-11-21)', () => {
  const files = sourceFiles(SRC).map((path) => ({ path, rel: relative(SRC, path), text: readFileSync(path, 'utf8') }));

  it('scans the app (sanity: it sees the screens)', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.some((f) => f.rel === 'modules/accounting/components/statement.tsx')).toBe(true);
  });

  it('knows the idioms, and leaves plain code alone', () => {
    const hit = (line: string) => PATTERNS.filter((p) => p.re.test(line)).map((p) => p.name);
    expect(hit('list.filter((e) => e.name.includes(q))')).toEqual(['includes-search']);
    expect(hit('rows.slice(start, start + limit)')).toEqual(['slice-range']);
    expect(hit('rows.slice((page - 1) * limit, page * limit)')).toEqual(['page-slice']);
    expect(hit('anything.toSorted((a, b) => a.name.localeCompare(b.name))')).toEqual(['to-sorted', 'locale-compare']);
    expect(hit('const total = rows.length; total: data.meta.total')).toEqual([]);
    expect(hit('meta: { total: items.length }')).toEqual(['length-total']);
    expect(hit("const parts = [a, b].filter(Boolean); text.slice(0, 7); Math.max(...xs.map((x) => x.n));")).toEqual([]);
  });

  it('no list is paged, searched, sorted or counted in the browser outside the allow-list', () => {
    const found: string[] = [];
    for (const f of files) {
      f.text.split('\n').forEach((line, i) => {
        if (isComment(line)) return;
        for (const p of PATTERNS) {
          if (!p.re.test(line)) continue;
          if (ALLOWED.some((a) => a.file === f.rel && a.pattern === p.name && a.line === line.trim())) continue;
          found.push(`${f.rel}:${i + 1} — ${p.what}: ${line.trim()}`);
        }
      });
    }
    expect(found, `Client-side list handling found. Move it to the API (page, limit, search, filters, sort, totals) or, for code constants or one record's own parts only, add the exact line to ALLOWED with the reason:\n${found.join('\n')}`).toEqual([]);
  });

  it('every allow-list entry is still needed (no stale exceptions) and says why', () => {
    const stale = ALLOWED.filter((a) => {
      const file = files.find((f) => f.rel === a.file);
      const re = PATTERNS.find((p) => p.name === a.pattern)?.re;
      return !file || !re || !file.text.split('\n').some((l) => !isComment(l) && l.trim() === a.line && re.test(l));
    });
    expect(stale.map((a) => `${a.file}: ${a.line} (${a.pattern})`)).toEqual([]);
    expect(ALLOWED.filter((a) => a.why.split(/\s+/).length < 5).map((a) => a.file)).toEqual([]);
  });
});
