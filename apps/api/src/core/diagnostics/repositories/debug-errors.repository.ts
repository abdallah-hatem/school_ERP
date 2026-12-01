import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { DbAdapter } from '../../../database/transactions';

/** The database-side debug kinds (docs/ERROR_TRACKING.md). Nothing here writes or leaves anything. */
@Injectable()
export class DebugErrorsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  /** `db-error`: throws `PrismaClientValidationError` (an unknown field) — reads and writes nothing. */
  async invalidQuery(): Promise<never> {
    await this.txHost.tx.user.findFirst({ where: { noSuchField: 'debug' } as never });
    throw new Error('The invalid query was accepted');
  }

  /**
   * `job-constraint`: a CHECK violation, whose Postgres detail quotes the whole refused row
   * ("Failing row contains (…)") — here fake values (never real data). One statement: a
   * temporary table and the refused row inside a DO block, which fails as a whole, so the table
   * never exists afterwards.
   */
  async checkViolation(): Promise<never> {
    await this.txHost.tx.$executeRaw`DO $$ BEGIN
      CREATE TEMP TABLE debug_check (name text, national_id text CHECK (national_id = '')) ON COMMIT DROP;
      INSERT INTO debug_check VALUES ('Debug Person', '29001011234567');
    END $$`;
    throw new Error('The CHECK violation was accepted');
  }
}
