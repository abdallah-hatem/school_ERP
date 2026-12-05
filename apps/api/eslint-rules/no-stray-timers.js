// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): work that runs later or on a schedule goes through the job
 * runner (`src/core/jobs`) or the outbox, never a bare timer — its failures would reach no one.
 * Fails `setTimeout`, `setInterval`, `setImmediate` and `queueMicrotask`: the globals (called or
 * passed around), `globalThis.` / `global.` ones, and any import of `timers`, `node:timers`,
 * `timers/promises` or `node:timers/promises`. Wired in eslint.config.mjs for `src/` outside the
 * jobs module and the specs.
 * A timeout that only stops a wait (it runs no work of its own) says so with a disable comment and
 * its reason: `// eslint-disable-next-line local/no-stray-timers -- <why it is only a timeout>`.
 */

const TIMERS = new Set(['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']);
const MODULES = new Set(['timers', 'node:timers', 'timers/promises', 'node:timers/promises']);
const GLOBAL_OBJECTS = new Set(['globalThis', 'global']);

/** @param {any} node */
const stringValue = (node) =>
  node && node.type === 'Literal' && typeof node.value === 'string'
    ? node.value
    : node && node.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : null;

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'No bare timers: background work goes through the job runner or the outbox (D17).' },
    messages: {
      timer:
        '`{{name}}` starts work outside the job runner (D17). Work that runs later or on a schedule goes through the job runner (src/core/jobs) or the outbox. A timeout that only stops a wait says so: `// eslint-disable-next-line local/no-stray-timers -- <reason>`.',
      module:
        "'{{name}}' is a timer module (D17). Work that runs later or on a schedule goes through the job runner (src/core/jobs) or the outbox.",
    },
    schema: [],
  },
  create(context) {
    /** @param {any} node @param {string} name */
    const timer = (node, name) => context.report({ node, messageId: 'timer', data: { name } });
    /** @param {any} node @param {string} name */
    const module_ = (node, name) => context.report({ node, messageId: 'module', data: { name } });
    return {
      ImportDeclaration(node) {
        const name = stringValue(node.source);
        if (name && MODULES.has(name)) module_(node.source, name);
      },
      ImportExpression(node) {
        const name = stringValue(node.source);
        if (name && MODULES.has(name)) module_(node.source, name);
      },
      CallExpression(node) {
        // require('timers')
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') return;
        const name = stringValue(node.arguments[0]);
        if (name && MODULES.has(name)) module_(node.arguments[0], name);
      },
      MemberExpression(node) {
        // globalThis.setTimeout / global['setInterval']
        if (node.object.type !== 'Identifier' || !GLOBAL_OBJECTS.has(node.object.name)) return;
        const name = node.computed ? stringValue(node.property) : node.property.type === 'Identifier' ? node.property.name : null;
        if (name && TIMERS.has(name)) timer(node, `${node.object.name}.${name}`);
      },
      'Program:exit'(program) {
        // The globals: references nothing in the file declares (a local `setTimeout` is not one).
        const global = context.sourceCode.getScope(program);
        for (const ref of global.through) {
          if (TIMERS.has(ref.identifier.name)) timer(ref.identifier, ref.identifier.name);
        }
        for (const variable of global.variables) {
          if (!TIMERS.has(variable.name) || variable.defs.length > 0) continue;
          for (const ref of variable.references) timer(ref.identifier, variable.name);
        }
      },
    };
  },
};
