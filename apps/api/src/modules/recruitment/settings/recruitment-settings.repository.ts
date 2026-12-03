import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { DbAdapter } from '../../../database/transactions';

/** Settings → Recruitment's own database step: saves take turns (the values go through core's `SettingsService`). */
@Injectable()
export class RecruitmentSettingsRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  /** Holds recruitment's settings lock until the transaction ends: two saves never take one notice version. */
  async lockForSave(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('settings:recruitment', 0))`;
  }
}
