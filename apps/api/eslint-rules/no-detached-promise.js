// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): no detached promise chains. `no-floating-promises` accepts a
 * statement like `work().catch(log)` or `Promise.resolve().then(work).catch(noop)` as "handled", yet
 * nobody awaits it: the work runs after the caller has moved on, outside the job runner. Type-aware:
 * fails an expression statement whose value is a promise (any thenable) — its result discarded,
 * whether or not a `.catch` is attached. Await it or return it; work meant to run later goes through
 * the job runner (`src/core/jobs`) or the outbox. A callback handed to a callback API (a stream's
 * `on('close', …)`) that can only settle an outer promise says why with a reasoned disable.
 * Wired in eslint.config.mjs for `src/` outside the jobs module and the specs.
 */

/**
 * @param {import('typescript').TypeChecker} checker
 * @param {import('typescript').Node} at
 * @param {import('typescript').Type} type
 */
function isThenable(checker, at, type) {
  const parts = type.isUnion() ? type.types : [type];
  for (const part of parts) {
    const then = checker.getApparentType(part).getProperty('then');
    if (!then) continue;
    const thenType = checker.getTypeOfSymbolAtLocation(then, at);
    const members = thenType.isUnion() ? thenType.types : [thenType];
    if (members.some((m) => m.getCallSignatures().length > 0)) return true;
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'No detached promise chains: a discarded promise, even with .catch, is fire-and-forget (D17).' },
    messages: {
      detached:
        'This promise is discarded: its work runs after the caller has moved on, outside the job runner (D17). Await or return it. Work meant to run later goes through the job runner (src/core/jobs) or the outbox.',
    },
    schema: [],
  },
  create(context) {
    const services = /** @type {any} */ (context.sourceCode.parserServices);
    if (!services?.program || !services.esTreeNodeToTSNodeMap) return {};
    /** @type {import('typescript').TypeChecker} */
    const checker = services.program.getTypeChecker();
    return {
      /** @param {any} node */
      ExpressionStatement(node) {
        let expr = node.expression;
        if (expr.type === 'ChainExpression') expr = expr.expression;
        // `void x` is no-void-promise's; an assignment keeps the promise; `await` waits.
        if (expr.type !== 'CallExpression' && expr.type !== 'NewExpression') return;
        const tsNode = services.esTreeNodeToTSNodeMap.get(expr);
        if (!tsNode) return;
        if (isThenable(checker, tsNode, checker.getTypeAtLocation(tsNode))) {
          context.report({ node, messageId: 'detached' });
        }
      },
    };
  },
};
