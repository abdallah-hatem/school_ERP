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
 *    the clickable ARIA roles, labels around a checkable control) and `cursor: not-allowed` to the
 *    disabled ones — the buttons' rule on its own, so a selector a browser rejects (`:has()`,
 *    `::file-selector-button`) can't take it down;
 *  - an element that isn't a button, a link with href or a form control, and has its own
 *    `onClick` (`div`, `li`, `tr`, `img`, `<a>` without href, a label, or a component that renders
 *    one: `<TableRow onClick>`, `<Card onClick>`), says so itself: a `cursor-*` class that applies
 *    when enabled (`cursor-pointer`, or `cursor-text` / `cursor-zoom-in` where that is the truth —
 *    not `cursor-default`, not only `disabled:cursor-*`) or a role the base rule covers. An
 *    `onClick` that only stops propagation isn't a click target. Where the cursor comes from
 *    somewhere the scan can't see (a computed role, spread props), a `// cursor: <reason>` comment
 *    on or just above the element says so.
 * The smoke specs check the computed cursor on every page and dialog they open (e2e/support/cursor.ts).
 * apps/website has the same guard.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const GLOBALS = join(SRC, 'app/globals.css');

const ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio'];
/** What the plain rule (buttons and friends) must cover; the same list the smoke check walks. */
const PLAIN_POINTER = [
  'button',
  'a[href]',
  'summary',
  'select:not([multiple])',
  ...['checkbox', 'radio', 'file', 'submit', 'button', 'color'].map((type) => `[type="${type}"]`),
  ...ROLES.map((r) => `[role="${r}"]`),
];
const DISABLED_STATES = [':disabled', '[aria-disabled="true"]', '[data-disabled]'];
const COVERED_ROLES = new Set(ROLES);
/** Elements the base rule covers by themselves (`a` only with an href). */
const INTERACTIVE_TAGS = new Set(['button', 'input', 'select', 'summary', 'option', 'textarea']);
/** Components that render a button or a link, so the base rule covers them. */
const BUTTON_COMPONENTS = new Set(['Button', 'Link', 'SwitchPrimitive.Root']);
const isButtonComponent = (tag: string) => BUTTON_COMPONENTS.has(tag) || /Button$/.test(tag);

interface CssRule {
  selector: string;
  body: string;
}

/** The rules directly inside `@layer base`. */
function baseRules(css: string): CssRule[] {
  const start = css.indexOf('@layer base');
  if (start < 0) return [];
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const base = css.slice(open + 1, end).replace(/\/\*[\s\S]*?\*\//g, '');
  return [...base.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({ selector: selector.trim(), body }));
}
const sets = (rule: CssRule, value: string) => new RegExp(`cursor:\\s*${value}\\s*;`).test(rule.body);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' || entry.name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** A `cursor-*` class that applies to the enabled element: no variant prefix, not default / auto. */
const OWN_CURSOR = /(?:^|[\s'"`{(,[])cursor-(?!default\b|auto\b)[a-z]/;

/** An `onClick={(e) => e.stopPropagation()}` (or with preventDefault too): not a click target. */
function onlyStopsPropagation(attr: ts.JsxAttribute, sf: ts.SourceFile): boolean {
  const init = attr.initializer;
  if (!init || !ts.isJsxExpression(init) || !init.expression) return false;
  const fn = init.expression;
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  const statements = ts.isBlock(fn.body) ? fn.body.statements.map((s) => s.getText(sf)) : [fn.body.getText(sf)];
  return statements.length > 0 && statements.every((s) => /^\w+\.(stopPropagation|preventDefault)\(\);?$/.test(s.trim()));
}

/** `file:line <tag onClick>` for each clickable non-button element with no cursor of its own. */
function clickablesWithoutCursor(fileName: string, code: string): string[] {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = code.split('\n');
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(sf);
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
      const attr = (name: string) => attrs.find((a) => a.name.getText(sf) === name);
      const onClick = attr('onClick');
      const covered = /^[a-z]/.test(tag) ? INTERACTIVE_TAGS.has(tag) || (tag === 'a' && !!attr('href')) : isButtonComponent(tag);
      if (onClick && !covered && !onlyStopsPropagation(onClick, sf)) {
        const roleInit = attr('role')?.initializer;
        const role = roleInit && ts.isStringLiteral(roleInit) ? roleInit.text : undefined;
        const className = attr('className')?.initializer?.getText(sf) ?? '';
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
        const around = [...lines.slice(Math.max(0, line - 2), line), node.getText(sf)].join('\n');
        const explained = /(\/\/|\/\*)\s*cursor:\s*\S/.test(around);
        if (!(role && COVERED_ROLES.has(role)) && !OWN_CURSOR.test(className) && !explained) {
          hits.push(`${fileName}:${line + 1} <${tag} onClick>`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe('every clickable thing shows the pointer cursor', () => {
  const rules = baseRules(readFileSync(GLOBALS, 'utf8'));

  it('globals.css gives the pointer to every enabled interactive element, in its own base-layer rule', () => {
    const plain = rules.find((r) => sets(r, 'pointer') && r.selector.includes('button') && r.selector.includes('a[href]'));
    expect(plain, 'app/globals.css @layer base needs a cursor: pointer rule for buttons and links').toBeTruthy();
    const missing = PLAIN_POINTER.filter((s) => !plain!.selector.includes(s));
    expect(missing, `the buttons' cursor: pointer rule must cover: ${missing.join(', ')}`).toEqual([]);
    expect(plain!.selector, "the buttons' rule must not share a selector list with :has() or a pseudo-element").not.toMatch(/:has\(|::/);
    expect(plain!.selector, 'a range slider and a multiple select keep their own cursor').not.toMatch(/"range"|select,|select\s*\)/);
    expect(rules.some((r) => sets(r, 'pointer') && r.selector.startsWith('label:has('))).toBe(true);
    expect(rules.some((r) => sets(r, 'pointer') && r.selector.includes('::file-selector-button'))).toBe(true);
  });

  it('globals.css gives "not allowed" to the disabled ones, in the base layer', () => {
    const disabled = rules.find((r) => sets(r, 'not-allowed') && r.selector.includes('button') && r.selector.includes('a[href]'));
    expect(disabled, 'app/globals.css @layer base needs a cursor: not-allowed rule for disabled buttons').toBeTruthy();
    const missing = [...DISABLED_STATES, '[role="option"]', '[role="checkbox"]', '[role="switch"]'].filter((s) => !disabled!.selector.includes(s));
    expect(missing, `the disabled rule must cover: ${missing.join(', ')}`).toEqual([]);
    expect(rules.some((r) => sets(r, 'not-allowed') && r.selector.startsWith('label:has('))).toBe(true);
  });

  it('flags clickable non-buttons without a cursor, and leaves covered ones alone', () => {
    const flags = (code: string) => clickablesWithoutCursor('x.tsx', code);
    expect(flags('<div onClick={go}>x</div>')).toHaveLength(1);
    expect(flags('<tr className="hover:bg-muted" onClick={go} />')).toHaveLength(1);
    expect(flags('<Image src={s} alt="" onClick={go} />')).toHaveLength(1);
    expect(flags('<TableRow onClick={go} />')).toHaveLength(1);
    expect(flags('<Card className="p-4" onClick={go} />')).toHaveLength(1);
    expect(flags('<a onClick={go}>x</a>')).toHaveLength(1);
    expect(flags('<label onClick={go}>x</label>')).toHaveLength(1);
    expect(flags('<div className="cursor-default" onClick={go} />')).toHaveLength(1);
    expect(flags('<div className="disabled:cursor-not-allowed" onClick={go} />')).toHaveLength(1);
    expect(flags('<div role={kind} onClick={go} />')).toHaveLength(1);
    expect(flags('<li className={cn("flex cursor-pointer")} onClick={go} />')).toEqual([]);
    expect(flags('<li role="option" onClick={go} />')).toEqual([]);
    expect(flags('<div className="cursor-text" onClick={focus} />')).toEqual([]);
    expect(flags('<div onClick={(e) => e.stopPropagation()} />')).toEqual([]);
    expect(flags('<div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }} />')).toEqual([]);
    expect(flags('// cursor: role comes from props\n<div {...props} onClick={go} />')).toEqual([]);
    expect(flags('<a href="/x" onClick={go} />')).toEqual([]);
    expect(flags('<button onClick={go} />')).toEqual([]);
    expect(flags('<Button onClick={go} />')).toEqual([]);
    expect(flags('<ToolButton onClick={go} />')).toEqual([]);
    expect(flags('<Link href="/x" onClick={go} />')).toEqual([]);
  });

  it('no clickable non-button element in the app lacks a cursor', () => {
    const hits = sourceFiles(SRC)
      .map((path) => relative(SRC, path).split('\\').join('/'))
      .flatMap((rel) => clickablesWithoutCursor(rel, readFileSync(join(SRC, rel), 'utf8')));
    expect(
      hits,
      `A clickable element that isn't a button or link shows the arrow. Make it a <button> / <a href>, give it a role the ` +
        `base rule covers (option, tab, menuitem…), add cursor-pointer (cursor-text / cursor-zoom-in when that is what a ` +
        `click does), or — when the cursor comes from somewhere the scan can't see — a "// cursor: <reason>" comment:\n${hits.join('\n')}`,
    ).toEqual([]);
  });
});
