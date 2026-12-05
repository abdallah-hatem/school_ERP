import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * Guard (rules audit I3, 2026-12-05): every translation key the code names exists. A missing key
 * renders as the key itself (`payroll.list.titel`), which no type check or unit test notices.
 *
 * The scan reads every `t('ns.key')` / `x.t('ns.key')` / `t(\`ns.key.${x}\`)` in apps/web/src
 * (tests left out), and the calls of a translator bound to a group in the same file
 * (`const tb = (key) => t(\`ns.group.${key}\`)` → `tb('bold')` is `ns.group.bold`):
 * - a whole literal key must name a message (a string, or plural forms) in the English locale —
 *   any literal, so `t('Plain English')` fails too;
 * - a template key's fixed start (`ns.key.` before `${…}`) must name a group of messages.
 * Namespaces are the files of `packages/shared/locales/en/` (`contract-templates.json` is
 * `contractTemplates`). `en` and `ar` have the same keys (`packages/shared/test/shared.spec.ts`),
 * so checking `en` covers both. The smoke specs back this up on screen (`e2e/support/raw-keys.ts`).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = fileURLToPath(new URL('../../../../packages/shared/locales/en', import.meta.url));
/** The names a translator is bound to in apps/web (`const { t } = useTranslation()`, `createTranslator`). */
const TRANSLATORS = new Set(['t']);

type Tree = { [key: string]: string | Tree };

const camel = (file: string) => file.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function loadMessages(): Tree {
  const tree: Tree = {};
  for (const name of readdirSync(LOCALES)) {
    if (!name.endsWith('.json')) continue;
    tree[camel(basename(name, '.json'))] = JSON.parse(readFileSync(join(LOCALES, name), 'utf8')) as Tree;
  }
  return tree;
}

function find(tree: Tree, key: string): string | Tree | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

const isMessage = (n: string | Tree | undefined) => typeof n === 'string' || (typeof n === 'object' && typeof n.other === 'string');

interface KeyUse {
  file: string;
  line: number;
  key: string;
  /** `prefix`: the fixed start of a template key, which must name a group. */
  kind: 'whole' | 'prefix';
}

/** Every literal translation key in a file. */
function keyUses(file: string, code: string, translators = TRANSLATORS): KeyUse[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: KeyUse[] = [];
  /** Translators bound to a group here: `const tb = (key) => t(\`ns.group.${key}\`)` → `ns.group.`. */
  const scoped = new Map<string, string>();
  const findScoped = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) {
      const fn = node.initializer;
      const param = fn.parameters[0]?.name;
      const body = fn.body;
      if (param && ts.isIdentifier(param) && ts.isCallExpression(body) && ts.isIdentifier(body.expression) && translators.has(body.expression.text)) {
        const arg = body.arguments[0];
        const spans = arg && ts.isTemplateExpression(arg) ? arg.templateSpans : undefined;
        const last = spans?.[spans.length - 1];
        if (arg && ts.isTemplateExpression(arg) && spans!.length === 1 && last && ts.isIdentifier(last.expression) && last.expression.text === param.text && last.literal.text === '') {
          scoped.set(node.name.text, arg.head.text);
        }
      }
    }
    ts.forEachChild(node, findScoped);
  };
  findScoped(sf);
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      const arg = node.arguments[0];
      const prefix = ts.isIdentifier(callee) ? scoped.get(name) : undefined;
      if (prefix !== undefined && arg && ts.isStringLiteralLike(arg)) {
        out.push({ file, line: sf.getLineAndCharacterOfPosition(arg.getStart(sf)).line + 1, key: prefix + arg.text, kind: 'whole' });
      } else if (translators.has(name) && arg) {
        const line = sf.getLineAndCharacterOfPosition(arg.getStart(sf)).line + 1;
        if (ts.isStringLiteralLike(arg)) {
          out.push({ file, line, key: arg.text, kind: 'whole' });
        } else if (ts.isTemplateExpression(arg)) {
          const head = arg.head.text;
          // `ns.group.${x}` → the group must exist. `ns.group.${x}Label` / `${ns}.x` can't be checked.
          const cut = head.lastIndexOf('.');
          if (cut > 0 && /^[a-zA-Z]+\.[\w.-]*$/.test(head)) out.push({ file, line, key: head.slice(0, cut), kind: 'prefix' });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** The keys among `uses` that the messages don't have. */
function missingKeys(uses: KeyUse[], messages: Tree): string[] {
  return uses
    .filter((u) => {
      const found = find(messages, u.key);
      return u.kind === 'whole' ? !isMessage(found) : typeof found !== 'object';
    })
    .map((u) => `${u.file}:${u.line} ${u.kind === 'prefix' ? `${u.key}.\${…}` : u.key}`);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' || entry.name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('every translation key the code names exists (I3)', () => {
  const messages = loadMessages();

  it('catches a misspelt key and a missing group, and passes real ones', () => {
    const uses = keyUses(
      'x.tsx',
      "t('ui.table.nope'); t(`payroll.nope.${k}`); t('ui.table.showing'); t(`payroll.list.columns.${c}`); t(`${ns}.x`); i18n.t('Plain English'); const tb = (key: string) => t(`contractTemplates.editor.toolbar.${key}`); tb('bold'); tb('nope');",
    );
    expect(missingKeys(uses, messages)).toEqual([
      'x.tsx:1 ui.table.nope',
      'x.tsx:1 payroll.nope.${…}',
      'x.tsx:1 Plain English',
      'x.tsx:1 contractTemplates.editor.toolbar.nope',
    ]);
  });

  it('every literal t() key in apps/web/src is in the locale files', () => {
    const files = sourceFiles(SRC);
    const uses = files.flatMap((path) => keyUses(relative(SRC, path).split('\\').join('/'), readFileSync(path, 'utf8')));
    expect(uses.length).toBeGreaterThan(2000);
    const missing = missingKeys(uses, messages);
    expect(
      missing,
      `These keys aren't in packages/shared/locales/en (a missing key shows on screen as the key itself). Fix the key or add it to both en and ar:\n${missing.join('\n')}`,
    ).toEqual([]);
  });
});
