// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): work that runs later or on a schedule goes through the job
 * runner (`src/core/jobs`) or the outbox, never a bare timer — its failures would reach no one.
 * Fails, however they are reached:
 *   - `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask`: the globals (called or passed
 *     around), `globalThis.` / `global.` ones (dotted or `['…']`), and destructured from them
 *     (`const { setTimeout } = globalThis`);
 *   - `process.nextTick` (dotted, `['…']`, destructured from `process`, or imported from `process`);
 *   - the timer modules `timers`, `node:timers`, `timers/promises`, `node:timers/promises`: imported,
 *     re-exported, `require`d, `import()`ed or `import x = require(…)`.
 * Wired in eslint.config.mjs for `src/` outside the jobs module and the specs.
 * A timeout that only stops a wait (it runs no work of its own) says so with a disable comment and
 * its reason: `// eslint-disable-next-line local/no-stray-timers -- <why it is only a timeout>`.
 */

const { moduleSourceVisitors, stringValue } = require('./module-sources.js');

const TIMERS = new Set(['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']);
const MODULES = new Set(['timers', 'node:timers', 'timers/promises', 'node:timers/promises']);
const PROCESS_MODULES = new Set(['process', 'node:process']);
const GLOBAL_OBJECTS = new Set(['globalThis', 'global']);

/** @param {any} node @returns {string | null} The property's name, dotted or `['…']`. */
const propertyName = (node) =>
  node.computed ? stringValue(node.property) : node.property.type === 'Identifier' ? node.property.name : null;

/** @param {any} node `globalThis` / `global` */
const isGlobalObject = (node) => node.type === 'Identifier' && GLOBAL_OBJECTS.has(node.name);

/** @param {any} node `process`, `globalThis.process`, `global['process']` */
const isProcess = (node) =>
  (node.type === 'Identifier' && node.name === 'process') ||
  (node.type === 'MemberExpression' && isGlobalObject(node.object) && propertyName(node) === 'process');

/** @param {any} p a destructured property @returns {string | null} */
const patternKey = (p) =>
  p.type !== 'Property' ? null : p.computed ? stringValue(p.key) : p.key.type === 'Identifier' ? p.key.name : stringValue(p.key);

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
    const modules = moduleSourceVisitors((source, name) => {
      if (MODULES.has(name)) context.report({ node: source, messageId: 'module', data: { name } });
    });
    /** `const { setTimeout } = globalThis` / `({ nextTick } = process)` @param {any} pattern @param {any} from */
    const destructured = (pattern, from) => {
      if (!pattern || pattern.type !== 'ObjectPattern' || !from) return;
      const fromGlobal = isGlobalObject(from);
      const fromProcess = isProcess(from);
      if (!fromGlobal && !fromProcess) return;
      for (const p of pattern.properties) {
        const key = patternKey(p);
        if (key && fromGlobal && TIMERS.has(key)) timer(p, `${from.name}.${key}`);
        if (key === 'nextTick' && fromProcess) timer(p, 'process.nextTick');
      }
    };
    return {
      ...modules,
      /** @param {any} node */
      ImportDeclaration(node) {
        modules.ImportDeclaration(node);
        // import { nextTick } from 'process'
        if (!PROCESS_MODULES.has(String(node.source.value))) return;
        for (const s of node.specifiers) {
          if (s.type === 'ImportSpecifier' && (s.imported.name ?? s.imported.value) === 'nextTick') {
            timer(s, 'process.nextTick');
          }
        }
      },
      /** @param {any} node */
      MemberExpression(node) {
        const name = propertyName(node);
        if (!name) return;
        // globalThis.setTimeout / global['setInterval']
        if (isGlobalObject(node.object) && TIMERS.has(name)) timer(node, `${node.object.name}.${name}`);
        // process.nextTick / globalThis.process['nextTick']
        if (name === 'nextTick' && isProcess(node.object)) timer(node, 'process.nextTick');
      },
      /** @param {any} node */
      VariableDeclarator(node) {
        destructured(node.id, node.init);
      },
      /** @param {any} node */
      AssignmentExpression(node) {
        destructured(node.left, node.right);
      },
      'Program:exit'(program) {
        // The globals: references nothing in the file declares (a local `setTimeout` is not one).
        // Unconfigured globals stay in `through`; configured ones (globals.node) resolve to a
        // global-scope variable with no definition.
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
