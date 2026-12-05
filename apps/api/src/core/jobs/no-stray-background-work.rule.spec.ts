import { join } from 'node:path';
import { RuleTester, type Rule } from 'eslint';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/*
 * D17: work that runs later or on a schedule goes through the job runner (this module) or the
 * outbox. Four lint rules (eslint-rules/, wired in eslint.config.mjs) hold it:
 *   - `local/no-stray-timers`: no setTimeout / setInterval / setImmediate / queueMicrotask /
 *     process.nextTick, and no timers module, in src/ outside this module;
 *   - `local/no-stray-scheduling`: no scheduler or queue package outside this module;
 *   - `local/no-void-promise`: `void promise` can't dodge no-floating-promises (type-aware);
 *   - `local/no-detached-promise`: a discarded promise statement, even with `.catch`, in src/
 *     outside this module (type-aware).
 */

/* eslint-disable @typescript-eslint/no-require-imports -- the rules are plain CommonJS, outside src/ */
const noStrayTimers = require('../../../eslint-rules/no-stray-timers.js') as Rule.RuleModule;
const noStrayScheduling = require('../../../eslint-rules/no-stray-scheduling.js') as Rule.RuleModule;
const noVoidPromise = require('../../../eslint-rules/no-void-promise.js') as Rule.RuleModule;
const noDetachedPromise = require('../../../eslint-rules/no-detached-promise.js') as Rule.RuleModule;
/* eslint-enable @typescript-eslint/no-require-imports */

const syntaxOnly = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module' },
});
// As the real config runs it: Node's globals declared, so `setTimeout` resolves to a global-scope
// variable instead of staying an unresolved reference.
const withNodeGlobals = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.node } },
});

const timer = [{ messageId: 'timer' }];
const timerModule = [{ messageId: 'module' }];

/** Cases that hold with and without Node's globals declared. */
const timerCases = {
  valid: [
    // A local function that happens to share the name is not the global.
    'function setTimeout(fn: () => void) { fn(); }\nsetTimeout(() => undefined);',
    'import { setTimeout } from "./clock";\nsetTimeout(() => undefined);',
    'const clock = { setTimeout: (f: () => void) => f() };\nclock.setTimeout(() => undefined);',
    'const { nextTick } = scheduler;',
    'const { setTimeout } = clock;',
    'import { cwd } from "node:process";',
    'process.cwd();',
    'const { env } = process;',
    // Clearing a timer starts nothing.
    'clearTimeout(t);',
    'import { delay } from "./util";\nawait delay(5);',
    'const later = runner.run("demo.job");',
    'export { delay } from "./util";',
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
    { code: "globalThis['setTimeout'](work, 5);", errors: timer },
    { code: "global['setInterval'](work, 5);", errors: timer },
    // Destructured from the global object.
    { code: 'const { setTimeout } = globalThis;\nsetTimeout(work, 5);', errors: timer },
    { code: 'const { setImmediate: soon } = global;', errors: timer },
    { code: "let later;\n({ 'queueMicrotask': later } = globalThis);", errors: timer },
    // process.nextTick, however reached.
    { code: 'process.nextTick(work);', errors: timer },
    { code: "process['nextTick'](work);", errors: timer },
    { code: 'globalThis.process.nextTick(work);', errors: timer },
    { code: 'const { nextTick } = process;', errors: timer },
    { code: "import { nextTick } from 'node:process';", errors: timer },
    { code: "import { nextTick as soon } from 'process';", errors: timer },
    // The timer modules, however pulled in.
    { code: "import { setTimeout } from 'timers';", errors: timerModule },
    { code: "import { setTimeout as sleep } from 'node:timers/promises';", errors: timerModule },
    { code: "import * as timers from 'node:timers';", errors: timerModule },
    { code: "import { setInterval } from 'timers/promises';", errors: timerModule },
    { code: "const timers = require('timers');", errors: timerModule },
    { code: "const timers = await import('node:timers');", errors: timerModule },
    { code: "export { setTimeout } from 'node:timers';", errors: timerModule },
    { code: "export * from 'timers/promises';", errors: timerModule },
    { code: "export * as timers from 'timers';", errors: timerModule },
    { code: "import timers = require('node:timers');", errors: timerModule },
  ],
};

syntaxOnly.run('no-stray-timers', noStrayTimers, timerCases);
withNodeGlobals.run('no-stray-timers (Node globals declared)', noStrayTimers, timerCases);

const scheduling = [{ messageId: 'scheduling' }];

syntaxOnly.run('no-stray-scheduling', noStrayScheduling, {
  valid: [
    "import { JobRunner } from '../core/jobs';",
    "import { Injectable } from '@nestjs/common';",
    "export { JobRunner } from '../core/jobs';",
    "import config = require('./config');",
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
    { code: "import cron from 'node-cron';", errors: scheduling },
    { code: "import * as schedule from 'node-schedule';", errors: scheduling },
    { code: "import { Queue, Worker } from 'bullmq';", errors: scheduling },
    { code: "import { Agenda } from 'agenda';", errors: scheduling },
    { code: "export { Cron } from '@nestjs/schedule';", errors: scheduling },
    { code: "export * from 'bullmq';", errors: scheduling },
    { code: "import schedule = require('node-schedule');", errors: scheduling },
  ],
});

/* ------------------------------------------------- type-aware: no-void-promise, no-detached */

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
const filename = join(apiRoot, 'background-work-rule-case.ts');
const typedCase = (code: string) => ({ code, filename });
const voidPromise = [{ messageId: 'voidPromise' }];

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

const detached = [{ messageId: 'detached' }];

typed.run('no-detached-promise', noDetachedPromise, {
  valid: [
    typedCase('declare function load(): Promise<number>;\nasync function f() { await load(); }'),
    typedCase('declare function load(): Promise<number>;\nfunction f() { return load().catch(() => 0); }'),
    typedCase('declare function load(): Promise<number>;\nconst p = load();'),
    typedCase('declare function log(): void;\nlog();'),
    typedCase('declare const list: number[];\nlist.map((n) => n * 2);'),
    // `void` is no-void-promise's to report, not this rule's.
    typedCase('declare function load(): Promise<number>;\nvoid load();'),
    typedCase('declare const x: any;\nx.then(() => 1);'),
  ],
  invalid: [
    // Deferral on an already-resolved promise.
    { ...typedCase('declare function work(): void;\nPromise.resolve().then(work);'), errors: detached },
    { ...typedCase('declare function work(): void;\nPromise.resolve().then(work).catch(() => undefined);'), errors: detached },
    // A ".catch makes it handled" chain, discarded.
    { ...typedCase('declare function load(): Promise<number>;\nload().catch(() => 0);'), errors: detached },
    { ...typedCase('declare function load(): Promise<number>;\nload().then(() => 1, () => 2);'), errors: detached },
    { ...typedCase('declare function load(): Promise<number>;\nload().finally(() => undefined);'), errors: detached },
    { ...typedCase('declare const ps: Promise<void>[];\nPromise.all(ps).then(() => 1).catch(() => 2);'), errors: detached },
    { ...typedCase('new Promise<void>((resolve) => resolve());'), errors: detached },
    { ...typedCase('declare const o: { load?: () => Promise<void> };\no.load?.().catch(() => undefined);'), errors: detached },
    // Inside a callback: still discarded.
    {
      ...typedCase('declare function load(): Promise<number>;\ndeclare function on(f: () => void): void;\non(() => { load().catch(() => 0); });'),
      errors: detached,
    },
  ],
});
