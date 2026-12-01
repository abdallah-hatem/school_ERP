import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';

/** The `db-error` debug kind: a query Prisma refuses to build (docs/ERROR_TRACKING.md). */
@Injectable()
export class DebugErrorsRepository {
  constructor(private readonly db: DatabaseService) {}

  /** Throws `PrismaClientValidationError` (an unknown field) — reads and writes nothing. */
  async invalidQuery(): Promise<never> {
    await this.db.user.findFirst({ where: { noSuchField: 'debug' } as never });
    throw new Error('The invalid query was accepted');
  }
}
