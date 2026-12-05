/*
 * The e2e row guard (docs/CONVENTIONS.md → Where tests run): API e2e spec files share one database,
 * so a file that leaves rows behind changes what a later file sees, depending on CI's file order
 * (#414: two employees left by recruitment-intake failed hr-visibility's "every employee"). The
 * guard's environment (environment.ts) counts every table's rows before a spec file runs and after
 * its last afterAll, and fails the file for any table whose count changed. This file holds the
 * comparison, kept pure so row-guard.e2e-spec.ts can test it both ways.
 */

/** Rows per table, by table name. */
export type RowCounts = Readonly<Record<string, number>>;

/** A table spec files may change without cleaning up, and why it can't be cleaned. */
export interface AllowEntry {
  readonly table: string;
  readonly reason: string;
}

export interface TableChange {
  readonly table: string;
  readonly before: number;
  readonly after: number;
}

export interface Comparison {
  /** Changed tables not on the allow-list: the spec file fails. */
  readonly leaks: TableChange[];
  /** Changed tables on the allow-list: recorded, so a dead entry shows. */
  readonly allowed: TableChange[];
}

/** Every table whose count differs (a table missing on one side counts as 0 rows), sorted by name. */
export function compareCounts(before: RowCounts, after: RowCounts, allowList: readonly AllowEntry[]): Comparison {
  const allowed = new Set(allowList.map((e) => e.table));
  const tables = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changes = tables
    .map((table) => ({ table, before: before[table] ?? 0, after: after[table] ?? 0 }))
    .filter((c) => c.before !== c.after);
  return {
    leaks: changes.filter((c) => !allowed.has(c.table)),
    allowed: changes.filter((c) => allowed.has(c.table)),
  };
}

/** Problems with the allow-list itself against the schema's tables: unknown tables, duplicates, no reason. */
export function allowListProblems(allowList: readonly AllowEntry[], tables: readonly string[]): string[] {
  const known = new Set(tables);
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const entry of allowList) {
    if (!known.has(entry.table)) problems.push(`"${entry.table}" is not a table in the schema — remove the entry`);
    if (seen.has(entry.table)) problems.push(`"${entry.table}" is listed twice`);
    if (!entry.reason.trim()) problems.push(`"${entry.table}" has no reason`);
    seen.add(entry.table);
  }
  return problems;
}

/** Allow-list entries whose table no spec file changed during a full run: dead, so they must go. */
export function deadEntries(allowList: readonly AllowEntry[], changedTables: Iterable<string>): AllowEntry[] {
  const changed = new Set(changedTables);
  return allowList.filter((e) => !changed.has(e.table));
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** The failure message for a spec file that left rows behind. */
export function formatLeaks(file: string, leaks: readonly TableChange[]): string {
  const lines = leaks.map((c) => `  ${c.table}: ${c.before} → ${c.after} (${signed(c.after - c.before)})`);
  return [
    `Row guard: ${file} changed the row count of ${leaks.length} table(s) and didn't restore it:`,
    ...lines,
    'A spec file deletes what it created (FK-safe order; employees through test/helpers/employees.ts) and',
    'restores what it changed. Only a table that cannot be cleaned goes on test/row-guard/allow-list.ts, with its reason.',
  ].join('\n');
}
