import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * Guard: money and grouped figures go through the shared engine — `MoneyField` / `MoneyInput` /
 * `NumberField` in `shared/components/form/fields.tsx`, or `GroupedNumberInput` — which groups
 * thousands live while typing and completes on blur. A raw `<Input>` / `<input>` with
 * `inputMode="decimal"` / `"numeric"` or `type="number"` is a hand-rolled number box that doesn't,
 * so it fails here. Codes typed as digits (national ID, insurance number) use `TextField` with
 * `inputMode="numeric"`, which this allows; a `TextField` with `inputMode="decimal"` is money or a
 * figure, so it fails. A `type` / `inputMode` worked out at run time must be a choice between
 * literals this can read (`shown ? 'text' : 'password'`), else it fails too (rules audit U4,
 * 2026-12-05).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
// `ui/input.tsx` is the primitive itself: it passes its caller's `type` through.
const ALLOWED = ['shared/components/form/', 'shared/components/ui/grouped-number-input.tsx', 'shared/components/ui/input.tsx'];
const RAW_TAGS = new Set(['Input', 'input']);
const NUMBER_VALUES = new Set(['decimal', 'numeric', 'number']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** The values an attribute can take — literals, or both sides of `a ? 'x' : 'y'` — or null when not readable. */
function attrValues(attr: ts.JsxAttribute): string[] | null {
  const init = attr.initializer;
  if (!init) return [];
  if (ts.isStringLiteral(init)) return [init.text];
  const values = (e: ts.Expression): string[] | null => {
    if (ts.isStringLiteralLike(e)) return [e.text];
    if (ts.isParenthesizedExpression(e)) return values(e.expression);
    if (ts.isConditionalExpression(e)) {
      const a = values(e.whenTrue);
      const b = values(e.whenFalse);
      return a && b ? [...a, ...b] : null;
    }
    return null;
  };
  return ts.isJsxExpression(init) && init.expression ? values(init.expression) : null;
}

/** `file:line <tag ...>` for each raw number input in the file. */
function rawNumberInputs(fileName: string, code: string): string[] {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    const tag = (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(sf);
    if (tag && (RAW_TAGS.has(tag) || tag === 'TextField')) {
      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop)) continue;
        const name = prop.name.getText(sf);
        if (name !== 'inputMode' && name !== 'type') continue;
        const values = attrValues(prop);
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        if (values === null) {
          hits.push(`${fileName}:${line} <${tag} ${name}={…}> (worked out at run time)`);
          continue;
        }
        // TextField: digits-only codes (`numeric`) are fine; `decimal` is money or a figure.
        const bad = tag === 'TextField' ? values.filter((v) => v === 'decimal') : values.filter((v) => NUMBER_VALUES.has(v));
        for (const value of bad) hits.push(`${fileName}:${line} <${tag} ${name}="${value}">`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe('number inputs go through the shared engine', () => {
  it('flags a raw Input with inputMode="decimal", and leaves the shared fields alone', () => {
    expect(rawNumberInputs('x.tsx', '<Input inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} />')).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', "<input type={'number'} />")).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', '<Input inputMode="numeric">x</Input>')).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', '<MoneyInput value={v} onChange={set} />')).toEqual([]);
    expect(rawNumberInputs('x.tsx', '<TextField inputMode="numeric" name="nationalId" />')).toEqual([]);
    expect(rawNumberInputs('x.tsx', '<TextField inputMode="decimal" name="amount" />')).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', '<Input type={kind} />')).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', "<Input type={shown ? 'text' : 'password'} />")).toEqual([]);
    expect(rawNumberInputs('x.tsx', "<input inputMode={big ? 'decimal' : 'text'} />")).toHaveLength(1);
    expect(rawNumberInputs('x.tsx', '<Input inputMode="email" />')).toEqual([]);
  });

  it('no raw <Input>/<input> takes a number anywhere in apps/web/src outside shared/components/form', () => {
    const hits = sourceFiles(SRC)
      .map((path) => relative(SRC, path).split('\\').join('/'))
      .filter((rel) => !ALLOWED.some((allowed) => rel.startsWith(allowed)))
      .flatMap((rel) => rawNumberInputs(rel, readFileSync(join(SRC, rel), 'utf8')));
    expect(
      hits,
      `Raw number inputs don't group thousands while typing. Use MoneyField (in a form) or MoneyInput (outside one) from ` +
        `@/shared/components/form/fields for money, NumberField or GroupedNumberInput for other figures:\n${hits.join('\n')}`,
    ).toEqual([]);
  });
});
