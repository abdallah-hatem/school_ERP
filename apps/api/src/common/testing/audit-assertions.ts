import ts from 'typescript';

/*
 * For A5 (`core/audit/audit-coverage.spec.ts`): which audit actions an API e2e spec **asserts were
 * recorded** — not merely mentions. An action string counts where it is checked:
 *   - inside an `expect(…)` chain: `expect(e.action).toBe('x')`, `expect(await entries(id, 'x')).toHaveLength(1)`,
 *     `expect(actions).toEqual(['x', 'y'])`;
 *   - inside a `…OrThrow(…)` lookup (`db.auditEntry.findFirstOrThrow({ where: { action: 'x' } })`),
 *     which fails the test when the entry is missing;
 *   - in a variable's initializer (`const expected = ['x']`, `const [entry] = await entries('x')`)
 *     whose name an `expect(…)` chain of the same file uses.
 * A comment, a request body or a helper call outside any check doesn't count.
 */

/** The call at the root of a member/call chain: `expect(a).not.toBe(b)` → the `expect(a)` call. */
function chainRoot(node: ts.Expression): ts.Expression {
  let cur: ts.Expression = node;
  for (;;) {
    if (ts.isCallExpression(cur)) {
      if (ts.isIdentifier(cur.expression)) return cur;
      cur = cur.expression;
    } else if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) cur = cur.expression;
    else if (ts.isAwaitExpression(cur) || ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
    else return cur;
  }
}

/** Whether `call` is part of an `expect(…)` chain (`expect(x)`, `expect(x).toBe(y)`, `expect(x).resolves.toEqual(y)`). */
function isExpectChain(call: ts.CallExpression): boolean {
  const root = chainRoot(call);
  return ts.isCallExpression(root) && ts.isIdentifier(root.expression) && root.expression.text === 'expect';
}

function isOrThrowLookup(call: ts.CallExpression): boolean {
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) && /OrThrow$/.test(callee.name.text);
}

/** The actions among `actions` that `source` (one spec file) asserts were recorded. */
export function assertedActions(source: string, actions: ReadonlySet<string>, fileName = 'spec.ts'): Set<string> {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = new Set<string>();
  /** Variable name → actions in its initializer, for the third rule. */
  const inVariables = new Map<string, Set<string>>();
  /** Identifiers used inside expect chains. */
  const checkedNames = new Set<string>();

  function checked(node: ts.Node): 'yes' | 'no' {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && (isExpectChain(p) || isOrThrowLookup(p))) return 'yes';
      if (ts.isFunctionLike(p) && !ts.isArrowFunction(p)) return 'no';
    }
    return 'no';
  }

  function boundNames(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : boundNames(e.name)));
  }

  function variablesOf(node: ts.Node): string[] {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
      if (ts.isVariableDeclaration(p)) return boundNames(p.name);
      if (ts.isStatement(p) || ts.isFunctionLike(p)) return [];
    }
    return [];
  }

  function visit(node: ts.Node): void {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && actions.has(node.text)) {
      if (checked(node) === 'yes') found.add(node.text);
      else {
        for (const name of variablesOf(node)) inVariables.set(name, new Set([...(inVariables.get(name) ?? []), node.text]));
      }
    }
    if (ts.isIdentifier(node) && checked(node) === 'yes') checkedNames.add(node.text);
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const [name, set] of inVariables) if (checkedNames.has(name)) for (const a of set) found.add(a);
  return found;
}
