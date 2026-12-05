// @ts-check
/**
 * D30 (docs/CONVENTIONS.md → Errors): don't swallow errors. A `catch` — a `try … catch` clause, or a
 * `.catch(handler)` on a promise — must do one of:
 *   - throw (re-throw the error, or a coded refusal in its place);
 *   - report it: call `reportError(…)` / `reportRequestError(…)` (common/error-tracking), or a
 *     `rethrow…(e)` helper that always throws;
 *   - say why the failure is expected and needs no report, in a comment inside the handler or on the
 *     line just above it: `// not reported: <reason>` (a missing file is "not found", an invalid token
 *     is a refusal, error tracking's own failure, a failure collected and thrown at the end of a job).
 * A catch that only logs and carries on is what this rule exists to stop: the log line is read by
 * nobody, and the bug reaches no one (CONVENTIONS → Errors: bugs reach error tracking).
 * Nested functions inside the handler don't count: their `throw` doesn't leave the handler.
 */

const MARKER = /not reported:\s*\S/i;
const HANDLED_CALLEE = /^(report\w*Error|rethrow\w*)$/;

/** @param {import('estree').Node | null | undefined} node */
function isFunction(node) {
  return (
    !!node &&
    (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration')
  );
}

/** @param {import('estree').Node} callee */
function calleeName(callee) {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'A catch must re-throw, report the error, or say why it is not reported.' },
    schema: [],
    messages: {
      swallowed:
        'This catch swallows the error: re-throw it, report it (reportError from common/error-tracking), ' +
        'or say why it is expected with a "// not reported: <reason>" comment (docs/CONVENTIONS.md → Errors).',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const keys = source.visitorKeys;

    /**
     * Whether `node` (not descending into nested functions) throws or reports.
     * @param {any} node
     * @returns {boolean}
     */
    function handles(node) {
      if (!node || typeof node.type !== 'string') return false;
      if (node.type === 'ThrowStatement') return true;
      if (node.type === 'CallExpression' && HANDLED_CALLEE.test(calleeName(node.callee))) return true;
      for (const key of keys[node.type] ?? []) {
        const child = node[key];
        for (const c of Array.isArray(child) ? child : [child]) {
          if (c && typeof c.type === 'string' && !isFunction(c) && handles(c)) return true;
        }
      }
      return false;
    }

    /**
     * A "not reported:" comment inside [start, end], or on the line just above `line`.
     * @param {[number, number]} range
     * @param {number} line
     */
    function marked(range, line) {
      return source
        .getAllComments()
        .some(
          (c) =>
            MARKER.test(c.value) &&
            c.range &&
            c.loc &&
            ((c.range[0] >= range[0] && c.range[1] <= range[1]) || c.loc.end.line === line - 1),
        );
    }

    return {
      CatchClause(node) {
        if (handles(node.body)) return;
        if (node.range && node.loc && marked(node.range, node.loc.start.line)) return;
        context.report({ node, messageId: 'swallowed' });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return;
        if (callee.property.name !== 'catch' || node.arguments.length !== 1) return;
        const handler = node.arguments[0];
        if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression') return;
        if (handles(handler.body)) return;
        const line = callee.property.loc ? callee.property.loc.start.line : 0;
        if (handler.range && marked([callee.property.range?.[0] ?? handler.range[0], handler.range[1]], line)) return;
        context.report({ node: callee.property, messageId: 'swallowed' });
      },
    };
  },
};
