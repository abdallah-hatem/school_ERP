import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { DbAdapter, DbClient } from '../../../database/transactions';

/**
 * Reads HR's `employees` table for one thing only: a linked employee's email and phone, to tell a
 * user's own application (G-3, G-6). Reading another module's table is allowed; writing never.
 */
@Injectable()
export class RecruitmentContactRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  employeeContact(employeeId: string): Promise<{ email: string | null; phone: string } | null> {
    return this.db.employee.findUnique({
      where: { id: employeeId },
      select: { email: true, phone: true },
    });
  }
}
