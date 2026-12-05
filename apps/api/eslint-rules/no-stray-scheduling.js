// @ts-check
/**
 * D17 (docs/CONVENTIONS.md → Errors): scheduled work is a job of the job runner (`src/core/jobs`),
 * which records each run and reports its failure. Outside it, no scheduler or queue package:
 * `@nestjs/schedule` (its `@Cron`, `@Interval` and `@Timeout` decorators, `SchedulerRegistry`,
 * `ScheduleModule`), `cron`, `node-cron`, `node-schedule`, `bullmq` and `agenda` — imported,
 * re-exported, `require`d, `import()`ed or `import x = require(…)`. Register a job with `JobRunner`
 * instead. Wired in eslint.config.mjs for `src/` outside the jobs module and the specs.
 */

const { moduleSourceVisitors } = require('./module-sources.js');

const MODULES = new Set(['@nestjs/schedule', 'cron', 'node-cron', 'node-schedule', 'bullmq', 'agenda']);

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Scheduling only in the job runner (D17): no scheduler or queue package elsewhere.' },
    messages: {
      scheduling:
        "'{{name}}' schedules work outside the job runner (D17). Register a job with JobRunner (src/core/jobs): its runs are recorded and its failures reported.",
    },
    schema: [],
  },
  create(context) {
    return moduleSourceVisitors((source, name) => {
      if (MODULES.has(name)) context.report({ node: source, messageId: 'scheduling', data: { name } });
    });
  },
};
