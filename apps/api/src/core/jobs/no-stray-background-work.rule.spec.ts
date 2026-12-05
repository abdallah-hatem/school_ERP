import { join } from 'node:path';
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';

/*
 * D17: work that runs later or on a schedule goes through the job runner (this module) or the
 * outbox. Three lint rules (eslint-rules/, wired in eslint.config.mjs) hold it:
 *   - `local/no-stray-timers`: no setTimeout / setInterval / setImmediate / queueMicrotask, and no
 *     timers module, in src/ outside this module;
 *   - `local/no-stray-scheduling`: no @nestjs/schedule or cron outside this module;
 *   - `local/no-void-promise`: `void promise` can't dodge no-floating-promises (type-aware).
 */

/* eslint-disable @typescript-eslint/no-require-imports -- the rules are plain CommonJS, outside src/ */
const noStrayTimers = require('../../../eslint-rules/no-stray-timers.js') as Rule.RuleModule;
const noStrayScheduling = require('../../../eslint-rules/no-stray-scheduling.js') as Rule.RuleModule;
const noVoidPromise = require('../../../eslint-rules/no-void-promise.js') as Rule.RuleModule;
/* eslint-enable @typescript-eslint/no-require-imports */

const syntaxOnly = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module' },
});

const timer = [{ messageId: 'timer' }];
const timerModule = [{ messageId: 'module' }];

syntaxOnly.run('no-stray-timers', noStrayTimers, {
  valid: [
    // A local function that happens to share the name is not the global.
    'function setTimeout(fn: () => void) { fn(); }\nsetTimeout(() => undefined);',
    'import { setTimeout } from "./clock";\nsetTimeout(() => undefined);',
    'const clock = { setTimeout: (f: () => void) => f() };\nclock.setTimeout(() => undefined);',
    // Clearing a timer starts nothing.
    'clearTimeout(t);',
    'import { delay } from "./util";\nawait delay(5);',
    'const later = runner.run("demo.job");',
  ],
  invalid: [
    { code: 'setTimeout(() => work(), 1000);', errors: timer },
    { code: 'setInterval(tick, 60_000);', errors: timer },
    { code: 'setImmediate(() => report());', errors: timer },
    { code: 'queueMicrotask(() => work());', errors: timer },
    // Passed around, not called.
    { code: 'new Promise((resolve) => setImmediate(resolve));', errors: timer },
    { code: 'const t = setTimeout;', errors: timer },
    // Inside a function or a class: still the global.
    { code: 'class A { start() { this.t = setInterval(() => this.tick(), 5); } }', errors: timer },
    { code: 'globalThis.setTimeout(work, 5);', errors: timer },
    { code: "global['setInterval'](work, 5);", errors: timer },
    // The timer modules, however imported.
    { code: "import { setTimeout } from 'timers';", errors: timerModule },
    { code: "import { setTimeout as sleep } from 'node:timers/promises';", errors: timerModule },
    { code: "import * as timers from 'node:timers';", errors: timerModule },
    { code: "import { setInterval } from 'timers/promises';", errors: timerModule },
    { code: "const timers = require('timers');", errors: timerModule },
    { code: "const timers = await import('node:timers');", errors: timerModule },
  ],
});

const scheduling = [{ messageId: 'scheduling' }];

syntaxOnly.run('no-stray-scheduling', noStrayScheduling, {
  valid: [
    "import { JobRunner } from '../core/jobs';",
    "import { Injectable } from '@nestjs/common';",
    // Another package whose name only starts the same.
    "import { parse } from 'cron-parser';",
  ],
  invalid: [
    { code: "import { Cron } from '@nestjs/schedule';\nclass A { @Cron('0 * * * *') run() {} }", errors: scheduling },
    { code: "import { Interval } from '@nestjs/schedule';", errors: scheduling },
    { code: "import { Timeout } from '@nestjs/schedule';", errors: scheduling },
    { code: "import { SchedulerRegistry } from '@nestjs/schedule';", errors: scheduling },
    { code: "import type { SchedulerRegistry } from '@nestjs/schedule';", errors: scheduling },
    { code: "import { ScheduleModule } from '@nestjs/schedule';", errors: scheduling },
    { code: "import { CronJob } from 'cron';", errors: scheduling },
    { code: "const { CronJob } = require('cron');", errors: scheduling },
    { code: "const s = await import('@nestjs/schedule');", errors: scheduling },
  ],
});

/* ---------------------------------------------------------- type-aware: no-void-promise */

const apiRoot = join(__dirname, '../../..');
const typed = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: {
      projectService: { allowDefaultProject: ['*.ts'], defaultProject: 'tsconfig.json' },
      tsconfigRootDir: apiRoot,
    },
  },
});
const voidPromise = [{ messageId: 'voidPromise' }];
const filename = join(apiRoot, 'no-void-promise-case.ts');
const typedCase = (code: string) => ({ code, filename });

typed.run('no-void-promise', noVoidPromise, {
  valid: [
    typedCase('void 0;'),
    typedCase('declare function log(): void;\nvoid log();'),
    typedCase('declare const n: number;\nvoid n;'),
    typedCase('declare function load(): Promise<number>;\nasync function f() { await load(); }'),
    // `any` is no-floating-promises' business, not this rule's.
    typedCase('declare const x: any;\nvoid x;'),
    // An unused parameter, voided to say so.
    typedCase('function f(_a: string) { void _a; }'),
  ],
  invalid: [
    { ...typedCase('declare function load(): Promise<number>;\nvoid load();'), errors: voidPromise },
    { ...typedCase('async function boot() {}\nvoid boot();'), errors: voidPromise },
    { ...typedCase('declare const p: Promise<void>;\nvoid p.catch(() => undefined);'), errors: voidPromise },
    { ...typedCase('declare const p: Promise<void>;\nvoid p.finally(() => undefined);'), errors: voidPromise },
    { ...typedCase('declare const ps: Promise<void>[];\nvoid Promise.all(ps).then(() => 1);'), errors: voidPromise },
    // A union holding a promise, or any thenable.
    { ...typedCase('declare function maybe(): Promise<void> | undefined;\nvoid maybe();'), errors: voidPromise },
    {
      ...typedCase('declare const t: { then(ok: (v: number) => void): void };\nvoid t;'),
      errors: voidPromise,
    },
    // Inside a callback (a timer's or an event's) it is still a lost promise.
    {
      ...typedCase('declare function load(): Promise<number>;\ndeclare function on(f: () => void): void;\non(() => { void load(); });'),
      errors: voidPromise,
    },
  ],
});
