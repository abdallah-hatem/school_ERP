import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Owner rule (2026-11-21, absolute): no paging, filtering, sorting or searching of lists in the
 * browser — the API does all four, and the totals over "all N" too. Two guards keep it:
 *
 * 1. At run time, `DataTable` throws (outside production) when handed more rows than its page
 *    size (`assertServerPage`): a whole list handed in to slice can't render in a test or in dev.
 * 2. This scan of `apps/web/src` (tests and fixtures left out) fails on the idioms of client-side
 *    lists: the text matcher, case-folded `includes` or an `includes(q)`, a page slice (also one cut
 *    from a computed start, `.slice(start, end)`), a page count from a length, a pagination `total`
 *    taken from an array's length, a sum folded with `.reduce(`, a `.filter(` over fetched rows or
 *    by the search, and any `.sort(` / `.toSorted(` / `localeCompare` — each outside the explicit
 *    allow-list below, where every entry is static config from code or one record's own parts,
 *    never a list of database records (widened by the rules audit, D37 / M3, 2026-12-05).
 */

const SRC = join(__dirname, '..');

/** Files the scan may contain a pattern in, each with why (static config, not a list of records). */
const ALLOWED: Record<string, { pattern: string; why: string }[]> = {
  'modules/access/components/permission-groups.tsx': [
    { pattern: 'length-total', why: "A role form's count of a module's permission keys — the keys are code (`PERMISSIONS`), not records." },
  ],
  'shared/components/ui/combobox.tsx': [
    {
      pattern: 'matcher',
      why: "A combobox WITHOUT `server` filters its own short options: code lists (enums such as a status, a work system, a penalty action). Every picker over records passes `server` and the API searches.",
    },
    { pattern: 'filter', why: "The same code-list filter (`matchesSearch` on that line); with `server` the list is the API's answer, untouched." },
  ],
  'shared/components/form/fields.tsx': [
    { pattern: 'reduce-sum', why: "A select's own option count (its groups' options), to decide whether it shows a search box — not a figure on screen." },
  ],
  'modules/hr/dashboard/charts/chart-kit.tsx': [
    { pattern: 'reduce-sum', why: "One month's stacked bar: the height of its own segments, from the API's monthly series." },
  ],
  'modules/settings/lib/catalogue-search.ts': [
    { pattern: 'slice-range', why: 'Cuts one name around the matched text to highlight it — a string, not a list.' },
  ],
  'modules/hr/contract-templates/editor/optional.ts': [
    { pattern: 'slice-range', why: "The editor document's selected range (ProseMirror `doc.slice`) — the template's text, not a list." },
  ],
  'core/navigation/nav-items.ts': [{ pattern: 'filter', why: "The sidebar's items (code) the user may see." }],
  'core/notifications/lib/text.ts': [
    { pattern: 'filter', why: "One grouped notification's own items (its parts), to word its line." },
  ],
  'modules/recruitment/lib/application-text.ts': [
    { pattern: 'filter', why: "Narrows a refusal's `data` (the refused references) to strings — one response's payload." },
  ],
  'modules/hr/contracts/lib/contract-text.ts': [
    { pattern: 'filter', why: "Narrows a refusal's `data` (the refused rows) to their type — one response's payload." },
  ],
  'modules/recruitment/components/applications-tab.tsx': [
    { pattern: 'filter', why: 'Which rows of the page on screen can be ticked for bulk reject — the page the API sent, not a list cut down.' },
  ],
  'modules/hr/contracts/components/contracts-list.tsx': [
    { pattern: 'filter', why: 'Which rows of the page on screen can be ticked for bulk renew — the page the API sent, not a list cut down.' },
  ],
  'modules/hr/contract-templates/components/fields-panel.tsx': [
    {
      pattern: 'matcher',
      why: "The template editor's Fields panel: the 19 contract fields are a constant in code (`CONTRACT_FIELDS`), searched by their names in both languages and their sample.",
    },
    { pattern: 'filter', why: 'The same constant contract fields, filtered by that search.' },
  ],
  'core/audit/components/record-history.tsx': [
    { pattern: 'locale-compare', why: 'The same field keys as `sort` below, compared by their translated label.' },
    {
      pattern: 'sort',
      why: "The History tab's field filter: the record's changed field KEYS (code identifiers, bounded by the schema), ordered by their translated label — the API can't order by a label it doesn't have.",
    },
  ],
  'core/audit/lib/entry-text.ts': [
    { pattern: 'sort', why: "One audit entry's own changed fields, in a fixed display order (status first)." },
  ],
  'core/notifications/components/type-switch-list.tsx': [
    { pattern: 'sort', why: 'The notification types are a constant in code (`NOTIFICATION_TYPES`), grouped approvals first.' },
  ],
  'modules/settings/components/violation-dialog.tsx': [
    { pattern: 'sort', why: "One violation's own levels (1, 2, 3…), in order, in its edit form." },
  ],
  'modules/settings/components/catalogue-section.tsx': [
    { pattern: 'sort', why: "One violation's own levels (1, 2, 3…), in order, in its row." },
  ],
  'modules/settings/components/hr-rules-section.tsx': [
    { pattern: 'sort', why: "The lateness rule's own steps (hour 1, 2…), a setting value, in its form." },
  ],
  'modules/hr/lateness/describe-rule.ts': [{ pattern: 'sort', why: "The lateness rule's own steps, put in words." }],
  'modules/hr/employees/lib/stage-band.ts': [
    {
      pattern: 'sort',
      why: "A colour per stage by its place in the school's order (the cards' bands): a colour map from the API's stage order, not a list on screen.",
    },
  ],
};

const PATTERNS: { name: string; re: RegExp; what: string }[] = [
  { name: 'matcher', re: /\b(matchesSearch|searchKey)\s*\(/, what: 'the text matcher (the API searches lists)' },
  { name: 'includes', re: /\.to(Locale)?LowerCase\(\)\s*\.includes\(/, what: 'a case-folded includes (a client-side search)' },
  { name: 'page-slice', re: /\.slice\(\s*\(\s*\w+\s*-\s*1\s*\)\s*\*/, what: 'a page slice (the API pages)' },
  { name: 'page-count', re: /Math\.ceil\([^)]*\.length\s*\/\s*\w+/, what: 'a page count from a length (the API counts)' },
  { name: 'length-total', re: /\btotal:\s*[\w.?!]+\.length\b(?!\s*[-+*/])/, what: "a pagination total from an array's length (the API counts)" },
  { name: 'sort', re: /\.sort\(/, what: 'a sort (the API orders lists)' },
  { name: 'to-sorted', re: /\.toSorted\(/, what: 'a sort (the API orders lists)' },
  { name: 'locale-compare', re: /\.localeCompare\(/, what: 'a comparison by text, for a sort (the API orders lists)' },
  { name: 'includes-search', re: /\.includes\(\s*(q|search|term|needle)\s*\)/, what: 'a search by `includes` (the API searches lists)' },
  { name: 'slice-range', re: /\.slice\(\s*(?!0\s*[,)])[^,()]+,/, what: 'a slice from a computed start (a page cut from a range; the API pages)' },
  {
    name: 'reduce-sum',
    re: /\.reduce\(\s*\(\s*\w+\s*,\s*\w+\s*\)\s*=>\s*[\w.]+\s*\+/,
    what: 'a sum folded in the browser (figures over "all N" come from the API)',
  },
  {
    name: 'filter',
    re: /\.filter\([^)]*\b(search|query|q|term|needle|matches)\b|\b(rows|items|records|results|data|list|lines|page)\b\s*(\?\?\s*\[\]\s*\))?\s*\.filter\(/,
    what: 'a filter over fetched rows or by the search (the API filters lists)',
  },
];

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
    expect(hit('const net = rows.reduce((s, r) => s + r.net, 0);')).toEqual(['reduce-sum']);
    expect(hit('const shown = data.filter((r) => r.active);')).toEqual(['filter']);
    expect(hit('list.filter((e) => e.name.includes(q))')).toEqual(['includes-search', 'filter']);
    expect(hit('rows.slice(start, start + limit)')).toEqual(['slice-range']);
    expect(hit('rows.toSorted((a, b) => a.name.localeCompare(b.name))')).toEqual(['to-sorted', 'locale-compare']);
    expect(hit("const parts = [a, b].filter(Boolean); text.slice(0, 7); Math.max(...xs.map((x) => x.n));")).toEqual([]);
  });

  it('no list is paged, searched, sorted or counted in the browser outside the allow-list', () => {
    const found: string[] = [];
    for (const f of files) {
      f.text.split('\n').forEach((line, i) => {
        // Comments may name the idioms.
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const p of PATTERNS) {
          if (!p.re.test(line)) continue;
          if (ALLOWED[f.rel]?.some((a) => a.pattern === p.name)) continue;
          found.push(`${f.rel}:${i + 1} — ${p.what}: ${line.trim()}`);
        }
      });
    }
    expect(found, `Client-side list handling found. Move it to the API (page, limit, search, filters, sort, totals) or, for static config only, add it to ALLOWED with the reason:\n${found.join('\n')}`).toEqual([]);
  });

  it('every allow-list entry is still needed (no stale exceptions)', () => {
    const stale: string[] = [];
    for (const [rel, entries] of Object.entries(ALLOWED)) {
      const file = files.find((f) => f.rel === rel);
      for (const entry of entries) {
        const re = PATTERNS.find((p) => p.name === entry.pattern)!.re;
        if (!file || !file.text.split('\n').some((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && re.test(l))) stale.push(`${rel} (${entry.pattern})`);
      }
    }
    expect(stale).toEqual([]);
  });
});
