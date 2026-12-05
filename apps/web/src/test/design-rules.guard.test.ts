import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Guard (rules audit, 2026-12-05): the design rules lint can't see, because they live in CSS files
 * and package.json. The TS/TSX side is lint (`local/no-dark-variant`, `local/no-physical-direction`).
 *
 * - U2 light theme only (CLAUDE.md → Design): no dark tokens, no `.dark` class, no dark variant,
 *   no `prefers-color-scheme: dark`, no theme library.
 * - I4 logical direction: no physical margin / padding / border / inset / text-align in CSS, no
 *   four-value `inset:` (its right and left differ) and no horizontal move (`translateX(…)`,
 *   `translate(x, …)`, `translate: x …`) — a move doesn't mirror in RTL.
 *   PHYSICAL_OK lists each exception with why.
 */
const APP = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(APP, 'src');

/** CSS that must stay physical, matched by its text, each with why. */
const PHYSICAL_OK: { file: string; text: string; why: string }[] = [
  {
    file: 'app/globals.css',
    text: 'margin-left: 0 !important;',
    why: "Undoes the scroll lock's physical margin (react-remove-scroll writes margin-right/left): both sides 0, so it reads the same in RTL.",
  },
  {
    file: 'app/globals.css',
    text: 'margin-right: 0 !important;',
    why: 'The other side of the same reset.',
  },
  {
    file: 'core/auth/components/sign-in.module.css',
    text: 'margin-left: calc(-100% * 10 / 384);',
    why: 'The sign-in art never mirrors, so its crop is measured from the left in both languages.',
  },
];

const DARK: { re: RegExp; what: string }[] = [
  { re: /(^|[\s,{])\.dark\b/, what: 'a .dark class' },
  { re: /@custom-variant\s+dark\b|@variant\s+dark\b/, what: 'a dark variant' },
  { re: /prefers-color-scheme:\s*dark/, what: 'a prefers-color-scheme: dark switch' },
  { re: /color-scheme:[^;]*\bdark\b/, what: 'a dark color-scheme' },
];

const PHYSICAL_RE =
  /(?:^|[\s;{])(?:(?:margin|padding|scroll-margin|scroll-padding|border)-(?:left|right)(?:-(?:width|color|style))?|border-(?:top|bottom)-(?:left|right)-radius|left|right)\s*:|(?:text-align|float|clear)\s*:\s*(?:left|right)\b|(?:^|[\s;{])inset\s*:\s*[^\s;]+\s+[^\s;]+\s+[^\s;]+\s+[^\s;]+|\btranslate(?:X|3d)?\((?!\s*0(?:px)?\s*[,)])|(?:^|[\s;{])translate\s*:(?!\s*(?:0(?:px)?[\s;]|none\b))/;

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceDir(entry.name) ? cssFiles(path) : [];
    return entry.name.endsWith('.css') ? [path] : [];
  });
}
const sourceDir = (name: string) => name !== 'node_modules' && !name.startsWith('.');

/** Each CSS declaration line, comments removed, with its file and line number. */
function cssLines(): { rel: string; line: number; text: string }[] {
  return cssFiles(SRC).flatMap((path) => {
    const rel = relative(SRC, path).split('\\').join('/');
    const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    return code.split('\n').map((text, i) => ({ rel, line: i + 1, text: text.trim() }));
  });
}

describe('design rules in CSS and dependencies', () => {
  const lines = cssLines();

  it('sees the stylesheets', () => {
    expect(lines.some((l) => l.rel === 'app/globals.css')).toBe(true);
  });

  it('knows the patterns', () => {
    expect(PHYSICAL_RE.test('  margin-left: 4px;')).toBe(true);
    expect(PHYSICAL_RE.test('{ left: 0 }')).toBe(true);
    expect(PHYSICAL_RE.test('text-align: right;')).toBe(true);
    expect(PHYSICAL_RE.test('inset: 0 4px 0 0;')).toBe(true);
    expect(PHYSICAL_RE.test('transform: translateX(-50%);')).toBe(true);
    expect(PHYSICAL_RE.test('transform: translate(4px, 0);')).toBe(true);
    expect(PHYSICAL_RE.test('translate: 4px 0;')).toBe(true);
    expect(PHYSICAL_RE.test('margin-inline-start: 4px; inset-inline-end: 0; text-align: start;')).toBe(false);
    expect(PHYSICAL_RE.test('inset: 0; inset: 0 4px; transform: translateY(2px) translate(0, 4px); translate: 0 4px;')).toBe(false);
    expect(DARK.some((d) => d.re.test('.dark { --background: #000; }'))).toBe(true);
    expect(DARK.some((d) => d.re.test('@media (prefers-color-scheme: dark) {'))).toBe(true);
    expect(DARK.some((d) => d.re.test('color-scheme: light;'))).toBe(false);
  });

  it('light theme only: no dark tokens, class, variant or media switch (U2)', () => {
    const found = lines.flatMap((l) => DARK.filter((d) => d.re.test(l.text)).map((d) => `${l.rel}:${l.line} ${d.what}: ${l.text}`));
    expect(found, `The app is light theme only (CLAUDE.md → Design):\n${found.join('\n')}`).toEqual([]);
  });

  it('no theme library (U2)', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(deps).filter((d) => /theme/i.test(d))).toEqual([]);
  });

  it('logical direction in CSS: no physical left/right outside PHYSICAL_OK (I4)', () => {
    const found = lines
      .filter((l) => PHYSICAL_RE.test(l.text) && !PHYSICAL_OK.some((ok) => ok.file === l.rel && ok.text === l.text))
      .map((l) => `${l.rel}:${l.line} ${l.text}`);
    expect(
      found,
      `Physical direction in CSS breaks RTL. Use margin-inline-start / padding-inline-end / inset-inline-start / text-align: start, or add the line to PHYSICAL_OK with why:\n${found.join('\n')}`,
    ).toEqual([]);
  });

  it('every PHYSICAL_OK entry is still needed', () => {
    const stale = PHYSICAL_OK.filter((ok) => !lines.some((l) => l.rel === ok.file && l.text === ok.text));
    expect(stale.map((s) => `${s.file}: ${s.text}`)).toEqual([]);
  });
});
