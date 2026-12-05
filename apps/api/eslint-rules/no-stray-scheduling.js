// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): scheduled work is a job of the job runner (`src/core/jobs`),
 * which records each run and reports its failure. Outside it, no `@nestjs/schedule` (its `@Cron`,
 * `@Interval` and `@Timeout` decorators, `SchedulerRegistry`, `ScheduleModule`) and no `cron`
 * package: a job is registered with `JobRunner` instead. Wired in eslint.config.mjs for `src/`
 * outside the jobs module and the specs.
 */

const MODULES = new Set(['@nestjs/schedule', 'cron']);

/** @param {any} node */
const stringValue = (node) => (node && node.type === 'Literal' && typeof node.value === 'string' ? node.value : null);

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Scheduling only in the job runner (D17): no @nestjs/schedule or cron elsewhere.' },
    messages: {
      scheduling:
        "'{{name}}' schedules work outside the job runner (D17). Register a job with JobRunner (src/core/jobs): its runs are recorded and its failures reported.",
    },
    schema: [],
  },
  create(context) {
    /** @param {any} source */
    const check = (source) => {
      const name = stringValue(source);
      if (name && MODULES.has(name)) context.report({ node: source, messageId: 'scheduling', data: { name } });
    };
    return {
      ImportDeclaration(node) {
        check(node.source);
      },
      ImportExpression(node) {
        check(node.source);
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0]);
      },
    };
  },
};
