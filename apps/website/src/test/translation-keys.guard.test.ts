import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import careersEn from '@/modules/careers/i18n/en.json';
import shellEn from '@/shared/i18n/messages/en.json';

/*
 * Guard (rules audit I3, 2026-12-05): every translation key the website names exists — the same
 * check as apps/web's `translation-keys.guard.test.ts`. A missing key renders as the key itself.
 * Messages: the shell's (`site`, `language`, `footer`, `notFound`, `error`) and the careers
 * module's (`careers`); `en` and `ar` have the same keys (`i18n.test.ts`).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
/** The names a translator is bound to here: `t`, and `careers` / `shell` where a file holds two. */
const TRANSLATORS = new Set(['t', 'careers', 'shell']);

type Tree = { [key: string]: string | Tree };
const MESSAGES = { ...shellEn, ...careersEn } as unknown as Tree;

function find(key: string): string | Tree | undefined {
  let node: string | Tree | undefined = MESSAGES;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

const isMessage = (n: string | Tree | undefined) => typeof n === 'string' || (typeof n === 'object' && typeof n.other === 'string');

/** `file:line key` for each literal key (or a template key's fixed group) the messages don't have. */
function missingKeys(file: string, code: string): string[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    const callee = ts.isCallExpression(node) ? node.expression : undefined;
    const name = callee && ts.isIdentifier(callee) ? callee.text : callee && ts.isPropertyAccessExpression(callee) && callee.name.text === 't' ? 't' : '';
    if (ts.isCallExpression(node) && TRANSLATORS.has(name)) {
      const arg = node.arguments[0];
      const line = arg ? sf.getLineAndCharacterOfPosition(arg.getStart(sf)).line + 1 : 0;
      // Any literal: `t('Plain English')` is not a key either.
      if (arg && ts.isStringLiteralLike(arg)) {
        if (!isMessage(find(arg.text))) out.push(`${file}:${line} ${arg.text}`);
      } else if (arg && ts.isTemplateExpression(arg)) {
        const head = arg.head.text;
        const cut = head.lastIndexOf('.');
        if (cut > 0 && /^[a-zA-Z]+\.[\w.-]*$/.test(head) && typeof find(head.slice(0, cut)) !== 'object') {
          out.push(`${file}:${line} ${head}\${…}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('every translation key the website names exists (I3)', () => {
  it('catches a misspelt key and passes real ones', () => {
    expect(missingKeys('x.ts', "t('site.nope'); t('site.careers'); careers(`careers.nope.${k}`); i18n.t('Plain English');")).toEqual([
      'x.ts:1 site.nope',
      'x.ts:1 careers.nope.${…}',
      'x.ts:1 Plain English',
    ]);
  });

  it('every literal key in apps/website/src is in the messages', () => {
    const missing = sourceFiles(SRC).flatMap((path) => missingKeys(relative(SRC, path).split('\\').join('/'), readFileSync(path, 'utf8')));
    expect(missing, `Missing translation keys (fix the key or add it to both en and ar):\n${missing.join('\n')}`).toEqual([]);
  });
});
