// @ts-check
/**
 * D30 (docs/CONVENTIONS.md → Errors): don't swallow errors. A failure handler — a `try … catch`
 * clause, a `.catch(handler)`, or the second argument of `.then(onFulfilled, onRejected)` — must, on
 * **every path** through it, do one of:
 *   - throw (re-throw the error, or a coded refusal in its place), or return `Promise.reject(…)`;
 *   - report it: call `reportError(…)` / `reportRequestError(…)` **imported from
 *     common/error-tracking** (or defined in that file), or a function of this file whose every path
 *     throws (a `rethrow…(e): never` helper);
 *   - or say why the failure is expected and needs no report, in a comment inside the handler or on
 *     the line just above it: `// not reported: <reason>` (a missing file is "not found", an invalid
 *     token is a refusal, error tracking's own failure, a failure collected and thrown at the end of a
 *     job). The comment covers the whole handler: put it where the path that carries on is.
 * A handler that only logs and carries on is what this rule exists to stop, and so is one that throws
 * on one branch and quietly returns on another (`if (x) return null; throw e;` swallows every other
 * `x`): the log line is read by nobody, and the bug reaches no one.
 * Nested functions inside the handler don't count: their `throw` doesn't leave the handler.
 */

const MARKER = /not reported:\s*\S/i;
/** The reporting functions, by their exported names. */
const REPORTERS = new Set(['reportError', 'reportRequestError']);
/** Where they come from: common/error-tracking (its index or its file). */
const REPORTER_MODULE = /(^|\/)error-tracking(\/error-tracking)?(\.ts|\.js)?$/;

/** @param {any} node */
function isFunction(node) {
  return (
    !!node &&
    (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration')
  );
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'A catch must re-throw or report the error on every path, or say why it is not reported.' },
    schema: [],
    messages: {
      swallowed:
        'This catch swallows the error on at least one path: re-throw it, report it (reportError from ' +
        'common/error-tracking), or say why it is expected with a "// not reported: <reason>" comment ' +
        '(docs/CONVENTIONS.md → Errors).',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const keys = source.visitorKeys;
    const fileName = context.filename.replace(/\\/g, '/');
    /** Local names that report or always throw. Filled from the imports and the file's functions. */
    const handlers = new Set();
    if (/(^|\/)error-tracking\/error-tracking\.ts$/.test(fileName)) for (const r of REPORTERS) handlers.add(r);

    /** @param {any} node */
    function calleeName(node) {
      return node.callee.type === 'Identifier' ? node.callee.name : '';
    }

    /** A call to a reporter or an always-throwing helper, possibly awaited or returned. @param {any} node */
    function handledExpression(node) {
      if (!node) return false;
      if (node.type === 'AwaitExpression' || node.type === 'ChainExpression') return handledExpression(node.argument ?? node.expression);
      if (node.type === 'SequenceExpression') return node.expressions.some(handledExpression);
      if (node.type !== 'CallExpression') return false;
      if (handlers.has(calleeName(node))) return true;
      // Promise.reject(e): the rejection carries on.
      const c = node.callee;
      return (
        c.type === 'MemberExpression' &&
        c.object.type === 'Identifier' &&
        c.object.name === 'Promise' &&
        c.property.type === 'Identifier' &&
        c.property.name === 'reject'
      );
    }

    /** Whether `node` contains a return/break/continue that leaves it (not in a nested function). @param {any} node */
    function mayLeave(node) {
      if (!node || typeof node.type !== 'string' || isFunction(node)) return false;
      if (node.type === 'ReturnStatement' || node.type === 'BreakStatement' || node.type === 'ContinueStatement') return true;
      for (const key of keys[node.type] ?? []) {
        const child = node[key];
        for (const c of Array.isArray(child) ? child : [child]) if (c && typeof c.type === 'string' && mayLeave(c)) return true;
      }
      return false;
    }

    /** Whether every path through statement `node` throws or reports. @param {any} node @returns {boolean} */
    function always(node) {
      if (!node) return false;
      switch (node.type) {
        case 'ThrowStatement':
          return true;
        case 'ExpressionStatement':
          return handledExpression(node.expression);
        case 'ReturnStatement':
          return handledExpression(node.argument);
        case 'BlockStatement':
          return statements(node.body);
        case 'IfStatement':
          return always(node.consequent) && always(node.alternate);
        case 'TryStatement':
          return (always(node.block) && (!node.handler || always(node.handler.body))) || always(node.finalizer);
        case 'SwitchStatement': {
          const hasDefault = node.cases.some((/** @type {any} */ c) => c.test === null);
          return hasDefault && node.cases.every((/** @type {any} */ c) => c.consequent.length === 0 || statements(c.consequent));
        }
        default:
          return false;
      }
    }

    /** A statement list handles when one statement always does and none before it may leave. @param {any[]} list */
    function statements(list) {
      for (const s of list) {
        if (always(s)) return true;
        if (mayLeave(s)) return false;
      }
      return false;
    }

    /** A handler function's body: a block, or an arrow's expression. @param {any} fn */
    function handlerHandles(fn) {
      return fn.body.type === 'BlockStatement' ? always(fn.body) : handledExpression(fn.body);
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

    /** @type {Array<() => void>} */
    const pending = [];

    /** @param {any} handler @param {any} at the node reported and whose line a marker may sit above */
    function checkHandler(handler, at) {
      if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression') return;
      pending.push(() => {
        if (handlerHandles(handler)) return;
        const line = at.loc ? at.loc.start.line : 0;
        if (handler.range && marked([at.range?.[0] ?? handler.range[0], handler.range[1]], line)) return;
        context.report({ node: at, messageId: 'swallowed' });
      });
    }

    return {
      ImportDeclaration(node) {
        if (typeof node.source.value !== 'string' || !REPORTER_MODULE.test(node.source.value)) return;
        for (const s of node.specifiers) {
          if (s.type === 'ImportSpecifier' && s.imported.type === 'Identifier' && REPORTERS.has(s.imported.name)) {
            handlers.add(s.local.name);
          }
        }
      },
      CatchClause(node) {
        pending.push(() => {
          if (always(node.body)) return;
          if (node.range && node.loc && marked(node.range, node.loc.start.line)) return;
          context.report({ node, messageId: 'swallowed' });
        });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return;
        if (callee.property.name === 'catch' && node.arguments.length === 1) checkHandler(node.arguments[0], callee.property);
        if (callee.property.name === 'then' && node.arguments.length === 2) checkHandler(node.arguments[1], callee.property);
      },
      'Program:exit'(program) {
        // A function of this file whose every path throws (`function rethrowX(e): never`) is a handler
        // too. Repeat until nothing new: one such helper may call another.
        /** @type {Array<{ name: string; fn: any }>} */
        const fns = [];
        for (const s of program.body) {
          const decl = s.type === 'ExportNamedDeclaration' ? s.declaration : s;
          if (decl && decl.type === 'FunctionDeclaration' && decl.id) fns.push({ name: decl.id.name, fn: decl });
        }
        let grew = true;
        while (grew) {
          grew = false;
          for (const { name, fn } of fns) {
            if (!handlers.has(name) && always(fn.body)) {
              handlers.add(name);
              grew = true;
            }
          }
        }
        for (const check of pending) check();
      },
    };
  },
};
