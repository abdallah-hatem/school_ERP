import { Prisma } from '@prisma/client';
import type { DbClient } from '../../database/transactions';

/**
 * The next value of a named counter (`counters`, e.g. `EMPLOYEE_CODE_COUNTER`): bumped with one
 * atomic upsert on `client` — the caller's transaction — so concurrent callers serialise on the
 * counter's row and never share a value, and a rolled-back one hands its value to nobody.
 *
 * `counters` is a technical table, like a database sequence: each module bumps only its own named
 * counter, and only through this helper — the one place that writes the table (the module-writes
 * scan in `src/module-rules.spec.ts` checks no module writes it directly).
 */
export async function nextCounterValue(client: Pick<DbClient, '$queryRaw'>, name: string): Promise<number> {
  const [counter] = await client.$queryRaw<{ value: number }[]>(Prisma.sql`
    INSERT INTO counters (name, value, updated_at)
    VALUES (${name}, 1, now())
    ON CONFLICT (name) DO UPDATE SET value = counters.value + 1, updated_at = now()
    RETURNING value`);
  if (!counter) throw new Error(`counter ${name} returned no row`);
  return Number(counter.value);
}
