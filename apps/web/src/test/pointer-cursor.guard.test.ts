import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * Guard: every clickable thing shows the hand, a disabled one "not allowed" (building-frontends;
 * the careers form's Send button and consent box once showed the arrow). Two halves:
 *  - globals.css keeps the base-layer rules that give `cursor: pointer` to every enabled
 *    interactive element (buttons, links, summaries, selects, checkable / file / button inputs,
 *    the clickable ARIA roles, labels of a checkable control) and `cursor: not-allowed` to the
 *    disabled ones;
 *  - a non-interactive element (`div`, `li`, `tr`, `img`…) with its own `onClick` says so itself:
 *    a `cursor-*` class (`cursor-pointer`, or `cursor-text` / `cursor-zoom-in` where that is the
 *    truth) or a role the base rule covers.
 * The smoke specs check the computed cursor on every page they open (e2e/support/cursor.ts).
 * apps/website has the same guard.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const GLOBALS = join(SRC, 'app/globals.css');

/** What the base rule must cover; the same list the smoke check walks. */
const POINTER_SELECTORS = [
  'button',
  'a[href]',
  'summary',
  'select',
  '[type="checkbox"]',
  '[type="radio"]',
  '[type="file"]',
  '[type="submit"]',
  '[type="button"]',
  '[type="range"]',
  '[type="color"]',
  '::file-selector-button',
  'label:has(',
  ...['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio'].map((r) => `[role="${r}"]`),
];
const DISABLED_SELECTORS = [':disabled', '[aria-disabled="true"]', '[data-disabled]'];
const COVERED_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio']);
/** Elements the base rule already covers, so an `onClick` on them needs nothing more. */
const INTERACTIVE_TAGS = new Set(['button', 'a', 'input', 'select', 'summary', 'option', 'textarea', 'label']);
/** Components that render a plain non-interactive element (`next/image` → `<img>`). */
const PLAIN_COMPONENTS = new Set(['Image']);

/** The selectors of every rule in `@layer base` whose body sets `cursor: <value>`. */
function baseSelectorsFor(css: string, value: string): string {
  const start = css.indexOf('@layer base');
  if (start < 0) return '';
  let depth = 0;
  let end = start;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const base = css.slice(css.indexOf('{', start) + 1, end).replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...base.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return rules
    .filter(([, , body]) => new RegExp(`cursor:\\s*${value}\\s*;`).test(body ?? ''))
    .map(([, selector]) => selector)
    .join('\n');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** `file:line <tag>` for each non-interactive element with an `onClick` and no cursor of its own. */
function clickablesWithoutCursor(fileName: string, code: string): string[] {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(sf);
      const plain = /^[a-z]/.test(tag) ? !INTERACTIVE_TAGS.has(tag) : PLAIN_COMPONENTS.has(tag);
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
      const attr = (name: string) => attrs.find((a) => a.name.getText(sf) === name);
      if (plain && attr('onClick')) {
        const role = attr('role')?.initializer?.getText(sf).replace(/^\{?['"`]|['"`]\}?$/g, '');
        const className = attr('className')?.initializer?.getText(sf) ?? '';
        if (!(role && COVERED_ROLES.has(role)) && !/\bcursor-[a-z]/.test(className)) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          hits.push(`${fileName}:${line} <${tag} onClick>`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe('every clickable thing shows the pointer cursor', () => {
  it('globals.css gives the pointer to every enabled interactive element, in the base layer', () => {
    const pointer = baseSelectorsFor(readFileSync(GLOBALS, 'utf8'), 'pointer');
    const missing = POINTER_SELECTORS.filter((s) => !pointer.includes(s));
    expect(missing, `app/globals.css @layer base must give cursor: pointer to: ${missing.join(', ')}`).toEqual([]);
  });

  it('globals.css gives "not allowed" to the disabled ones, in the base layer', () => {
    const disabled = baseSelectorsFor(readFileSync(GLOBALS, 'utf8'), 'not-allowed');
    const missing = [...DISABLED_SELECTORS, 'button', 'select', '[role="option"]', '[role="checkbox"]'].filter((s) => !disabled.includes(s));
    expect(missing, `app/globals.css @layer base must give cursor: not-allowed to disabled: ${missing.join(', ')}`).toEqual([]);
  });

  it('flags a div with onClick and no cursor, and leaves covered ones alone', () => {
    expect(clickablesWithoutCursor('x.tsx', '<div onClick={go}>x</div>')).toHaveLength(1);
    expect(clickablesWithoutCursor('x.tsx', '<tr className="hover:bg-muted" onClick={go} />')).toHaveLength(1);
    expect(clickablesWithoutCursor('x.tsx', '<Image src={s} alt="" onClick={go} />')).toHaveLength(1);
    expect(clickablesWithoutCursor('x.tsx', '<li className={cn("flex cursor-pointer")} onClick={go} />')).toEqual([]);
    expect(clickablesWithoutCursor('x.tsx', '<li role="option" onClick={go} />')).toEqual([]);
    expect(clickablesWithoutCursor('x.tsx', '<div className="cursor-text" onClick={focus} />')).toEqual([]);
    expect(clickablesWithoutCursor('x.tsx', '<button onClick={go} />')).toEqual([]);
    expect(clickablesWithoutCursor('x.tsx', '<Button onClick={go} />')).toEqual([]);
  });

  it('no non-interactive element in apps/web/src has an onClick without a cursor', () => {
    const hits = sourceFiles(SRC)
      .map((path) => relative(SRC, path).split('\\').join('/'))
      .flatMap((rel) => clickablesWithoutCursor(rel, readFileSync(join(SRC, rel), 'utf8')));
    expect(
      hits,
      `A clickable element that isn't a button or link shows the arrow. Make it a <button> / <a>, give it a role the ` +
        `base rule covers (option, tab, menuitem…), or add cursor-pointer (cursor-text / cursor-zoom-in when that is what a click does):\n${hits.join('\n')}`,
    ).toEqual([]);
  });
});
