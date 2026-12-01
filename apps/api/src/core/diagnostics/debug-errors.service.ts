import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { DEBUG_ERROR_KINDS, ErrorCode, type AuthUser, type DebugErrorKind } from '@school-erp/shared';
import { CodedException } from '../../common/errors/coded.exception';
import { JobRunner, type JobRunOutcome } from '../jobs';
import { PermissionsService } from '../permissions';
import { DebugErrorsRepository } from './repositories/debug-errors.repository';

/** The job the `job-error` kind runs: registered on first use, never on a clock. */
export const DEBUG_JOB_NAME = 'diagnostics.debug-error';

/**
 * Text the `masked-message` kind throws: fake personal values the scrubber must mask before the
 * event leaves (docs/ERROR_TRACKING.md → Prove it). Never real data.
 */
export const FAKE_PERSONAL_MESSAGE =
  'Debug: masked-message for national ID 29001011234567, email someone@example.com, phone 01012345678';

/**
 * Throws on purpose so error tracking can be checked end to end (docs/ERROR_TRACKING.md). Exists
 * only when ERROR_TEST_ROUTES=1 on local or dev, and only for the System admin.
 */
@Injectable()
export class DebugErrorsService {
  private jobRegistered = false;

  constructor(
    private readonly permissions: PermissionsService,
    private readonly jobs: JobRunner,
    private readonly repository: DebugErrorsRepository,
  ) {}

  async trigger(user: AuthUser, kind: string): Promise<{ kind: DebugErrorKind; outcome: JobRunOutcome }> {
    if (!(await this.permissions.heldGrants(user)).isSystemAdmin) {
      throw new CodedException(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN);
    }
    if (!(DEBUG_ERROR_KINDS as readonly string[]).includes(kind)) throw new NotFoundException();
    switch (kind as DebugErrorKind) {
      case 'server-error':
        throw new Error('Debug: a plain thrown error (server-error)');
      case 'db-error':
        return this.repository.invalidQuery();
      case 'coded-4xx':
        // An expected refusal: answered 409, never sent to error tracking.
        throw new CodedException(HttpStatus.CONFLICT, ErrorCode.CONFLICT);
      case 'masked-message':
        throw new Error(FAKE_PERSONAL_MESSAGE);
      case 'job-error':
        return { kind: 'job-error', outcome: await this.runFailingJob() };
    }
  }

  /** Runs a scheduled job that throws; the runner records it as failed and reports it. */
  private runFailingJob(): Promise<JobRunOutcome> {
    if (!this.jobRegistered) {
      this.jobs.register(
        { name: DEBUG_JOB_NAME, cron: '0 0 1 1 *', lock: false },
        {
          run: () => Promise.reject(new Error('Debug: a scheduled job that throws (job-error)')),
        },
      );
      this.jobRegistered = true;
    }
    return this.jobs.run(DEBUG_JOB_NAME);
  }
}
