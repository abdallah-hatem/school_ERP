import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode, type AuthUser } from '@school-erp/shared';
import { DEBUG_ERROR_KINDS, debugErrorMethod, type DebugErrorKind } from '@school-erp/shared/error-tracking';
import { CodedException } from '../../common/errors/coded.exception';
import { JobRunner, type JobRunOutcome } from '../jobs';
import { PermissionsService } from '../permissions';
import { DebugErrorsRepository } from './repositories/debug-errors.repository';

/** The jobs the job kinds run: registered on first use, never on a clock. */
const DEBUG_JOBS: Record<'job-error' | 'job-constraint', string> = {
  'job-error': 'diagnostics.debug-error',
  'job-constraint': 'diagnostics.debug-constraint',
};

/**
 * Text the `masked-message` kind throws: fake personal values the scrubber must mask before the
 * event leaves (docs/ERROR_TRACKING.md → The debug routes). Never real data.
 */
export const FAKE_PERSONAL_MESSAGE =
  'Debug: masked-message for national ID 29001011234567, email someone@example.com, phone 01012345678';

/**
 * Throws on purpose so error tracking can be checked end to end (docs/ERROR_TRACKING.md). Exists
 * only when ERROR_TEST_ROUTES=1 on local or dev, and only for the System admin.
 */
@Injectable()
export class DebugErrorsService {
  private readonly registered = new Set<string>();

  constructor(
    private readonly permissions: PermissionsService,
    private readonly jobs: JobRunner,
    private readonly repository: DebugErrorsRepository,
  ) {}

  /** `kind` checked: known, asked with its own method, by a System admin. */
  private async allowed(user: AuthUser, kind: string, method: 'GET' | 'POST'): Promise<DebugErrorKind> {
    if (!(await this.permissions.heldGrants(user)).isSystemAdmin) {
      throw new CodedException(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN);
    }
    const known = (DEBUG_ERROR_KINDS as readonly string[]).includes(kind) ? (kind as DebugErrorKind) : null;
    if (!known || debugErrorMethod(known) !== method) throw new NotFoundException();
    return known;
  }

  /** `GET /__debug/errors/:kind`: the kinds that only throw (nothing is written). */
  async throwKind(user: AuthUser, kind: string): Promise<never> {
    switch (await this.allowed(user, kind, 'GET')) {
      case 'db-error':
        return this.repository.invalidQuery();
      case 'coded-4xx':
        // An expected refusal: answered 409, never sent to error tracking.
        throw new CodedException(HttpStatus.CONFLICT, ErrorCode.CONFLICT);
      case 'masked-message':
        throw new Error(FAKE_PERSONAL_MESSAGE);
      default:
        throw new Error('Debug: a plain thrown error (server-error)');
    }
  }

  /**
   * `POST /__debug/errors/:kind`: runs a scheduled job that fails — the runner records the run as
   * failed (one `job_runs` row) and reports it. `job-constraint`'s job fails on a CHECK violation,
   * so its Prisma error carries a refused row the scrubber must cut.
   */
  async runJob(user: AuthUser, kind: string): Promise<{ kind: DebugErrorKind; outcome: JobRunOutcome }> {
    const known = (await this.allowed(user, kind, 'POST')) as keyof typeof DEBUG_JOBS;
    const name = DEBUG_JOBS[known];
    if (!this.registered.has(name)) {
      this.jobs.register(
        { name, cron: '0 0 1 1 *', lock: false },
        {
          run: () =>
            known === 'job-constraint'
              ? this.repository.checkViolation()
              : Promise.reject(new Error('Debug: a scheduled job that throws (job-error)')),
        },
      );
      this.registered.add(name);
    }
    return { kind: known, outcome: await this.jobs.run(name) };
  }
}
