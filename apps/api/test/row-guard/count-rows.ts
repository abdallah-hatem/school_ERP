import type { DatabaseService } from '../../src/database/database.service';
import type { RowCounts } from './guard';

/**
 * The exact row count of every table in the client's schema, read from the database's own catalogue
 * (information_schema), so a new table is guarded the day its migration lands — no hand-kept list.
 * One static query: `query_to_xml` runs each count, with the table name quoted by format('%I').
 */
export async function countRows(db: DatabaseService): Promise<RowCounts> {
  const rows = await db.$queryRaw<{ table_name: string; n: number }[]>`
    SELECT t.table_name::text AS table_name,
           (xpath('/row/n/text()',
                  query_to_xml(format('SELECT count(*) AS n FROM %I.%I', t.table_schema, t.table_name), false, true, ''))
           )[1]::text::int AS n
    FROM information_schema.tables t
    WHERE t.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
    ORDER BY 1`;
  return Object.fromEntries(rows.map((r) => [r.table_name, r.n]));
}

/** Where a run's per-file results go (one JSON line per spec file), so the teardown can find dead entries. */
export function runLogPath(databaseUrl: string, tmp: string): string {
  const dbName = new URL(databaseUrl).pathname.replace(/^\//, '');
  return `${tmp}/${dbName}-row-guard.jsonl`;
}

/** One spec file's line in the run log. */
export interface RunLogLine {
  readonly file: string;
  /** Allow-listed tables this file changed. */
  readonly allowedChanged: string[];
}
