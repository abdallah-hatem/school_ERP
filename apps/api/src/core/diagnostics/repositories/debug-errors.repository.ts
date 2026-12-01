import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';

/**
 * Fake values the `job-constraint` kind puts in the row Postgres refuses (never real data): the
 * scrubber must keep them out of the event (docs/ERROR_TRACKING.md).
 */
export const FAKE_ROW = { name: 'Mona Adel', nationalId: '29001011234567' } as const;

/** The database-side debug kinds (docs/ERROR_TRACKING.md). Nothing here leaves a row behind. */
@Injectable()
export class DebugErrorsRepository {
  constructor(private readonly db: DatabaseService) {}

  /** `db-error`: throws `PrismaClientValidationError` (an unknown field) — reads and writes nothing. */
  async invalidQuery(): Promise<never> {
    await this.db.user.findFirst({ where: { noSuchField: 'debug' } as never });
    throw new Error('The invalid query was accepted');
  }

  /**
   * `job-constraint`: a CHECK violation, whose Postgres detail quotes the whole refused row
   * ("Failing row contains (…)"). The row goes into a temporary table inside a transaction that
   * fails, so nothing stays.
   */
  async checkViolation(): Promise<never> {
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`CREATE TEMP TABLE debug_check (name text, national_id text CHECK (national_id = '')) ON COMMIT DROP`;
      await tx.$executeRaw`INSERT INTO debug_check VALUES (${FAKE_ROW.name}, ${FAKE_ROW.nationalId})`;
    });
    throw new Error('The CHECK violation was accepted');
  }
}
