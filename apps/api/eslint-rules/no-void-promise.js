// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): no fire-and-forget promises. `@typescript-eslint/no-floating-
 * promises` lets `void promise` through on purpose; this rule closes that door. Type-aware: fails
 * `void <expression>` when the expression is a promise (any thenable, or a union holding one). Await
 * it; work meant to run later goes through the job runner (`src/core/jobs`) or the outbox.
 * `void 0` and `void` on anything that isn't a promise are fine. Without type information (a plain
 * JS file) the rule does nothing.
 */

/**
 * @param {import('typescript').TypeChecker} checker
 * @param {import('typescript').Node} at
 * @param {import('typescript').Type} type
 * @returns {boolean}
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
    docs: { description: '`void` must not hide a promise from no-floating-promises (D17).' },
    messages: {
      voidPromise:
        '`void` on a promise is a fire-and-forget call: its failure reaches no one (D17). Await it. Work meant to run later goes through the job runner (src/core/jobs) or the outbox.',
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
      "UnaryExpression[operator='void']"(node) {
        if (node.argument.type === 'Literal') return; // void 0
        const tsNode = services.esTreeNodeToTSNodeMap.get(node.argument);
        if (!tsNode) return;
        if (isThenable(checker, tsNode, checker.getTypeAtLocation(tsNode))) {
          context.report({ node, messageId: 'voidPromise' });
        }
      },
    };
  },
};
