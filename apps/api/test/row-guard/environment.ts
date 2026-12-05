import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative } from 'node:path';
import NodeEnvironment from 'jest-environment-node';
import type { DatabaseService } from '../../src/database/database.service';
import { clientForSchema, e2eDatabaseUrl } from '../helpers/setup-db';
import { ALLOW_LIST } from './allow-list';
import { countRows, runLogPath, type RunLogLine } from './count-rows';
import { allowListProblems, compareCounts, formatLeaks, type RowCounts } from './guard';

type Config = ConstructorParameters<typeof NodeEnvironment>[0];
type Context = ConstructorParameters<typeof NodeEnvironment>[1];

/**
 * The API e2e test environment: Node's, plus the row guard (guard.ts). jest-circus sends `run_start`
 * after the spec file is loaded and before its first beforeAll, and `run_finish` after its last
 * afterAll — so the counts bracket everything the file does, cleanup included. A leak becomes an
 * error of the file (circus' unhandled errors), which fails it with the tables and deltas.
 */
export default class RowGuardEnvironment extends NodeEnvironment {
  private readonly file: string;
  private db?: DatabaseService;
  private before?: RowCounts;
  private startError?: unknown;

  constructor(config: Config, context: Context) {
    super(config, context);
    this.file = relative(config.projectConfig.rootDir, context.testPath);
  }

  async handleTestEvent(event: { name: string }, state: { unhandledErrors: unknown[] }): Promise<void> {
    if (event.name === 'run_start') await this.start();
    if (event.name === 'run_finish') await this.finish(state);
  }

  private async start(): Promise<void> {
    try {
      const url = new URL(e2eDatabaseUrl());
      this.db = clientForSchema(url.searchParams.get('schema') ?? 'public');
      this.before = await countRows(this.db);
    } catch (error) {
      this.startError = error;
    }
  }

  private async finish(state: { unhandledErrors: unknown[] }): Promise<void> {
    if (this.startError !== undefined) {
      state.unhandledErrors.push(new Error(`Row guard: couldn't count rows for ${this.file}: ${String(this.startError)}`));
      await this.db?.$disconnect();
      return;
    }
    try {
      if (!this.db || !this.before) return;
      const after = await countRows(this.db);
      const problems = allowListProblems(ALLOW_LIST, Object.keys(after));
      if (problems.length) {
        state.unhandledErrors.push(new Error(`Row guard: test/row-guard/allow-list.ts — ${problems.join('; ')}`));
      }
      const { leaks, allowed } = compareCounts(this.before, after, ALLOW_LIST);
      if (leaks.length) state.unhandledErrors.push(new Error(formatLeaks(this.file, leaks)));
      const line: RunLogLine = { file: this.file, allowedChanged: allowed.map((c) => c.table) };
      appendFileSync(runLogPath(e2eDatabaseUrl(), tmpdir()), `${JSON.stringify(line)}\n`);
    } catch (error) {
      state.unhandledErrors.push(new Error(`Row guard: couldn't count rows for ${this.file}: ${String(error)}`));
    } finally {
      await this.db?.$disconnect();
    }
  }
}
