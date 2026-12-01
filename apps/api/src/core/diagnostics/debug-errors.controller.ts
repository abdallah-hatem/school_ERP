import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthUser } from '@school-erp/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { NotAudited } from '../audit';
import { Permission } from '../permissions';
import { DebugErrorsService } from './debug-errors.service';

/**
 * The routes that break on purpose to check error tracking (docs/ERROR_TRACKING.md). Registered
 * only when ERROR_TEST_ROUTES=1 (local or dev); otherwise they don't exist (404). The guard needs
 * `core.roles.manage` (an administrator's key, held by the System admin), and the service then
 * refuses anyone but the System admin.
 */
@Controller('__debug/errors')
export class DebugErrorsController {
  constructor(private readonly service: DebugErrorsService) {}

  /** The kinds that only throw: `server-error`, `db-error`, `coded-4xx`, `masked-message`. */
  @Get(':kind')
  @Permission('core.roles.manage')
  throwKind(@CurrentUser() user: AuthUser, @Param('kind') kind: string) {
    return this.service.throwKind(user, kind);
  }

  /** The kinds that run a failing job (`job-error`, `job-constraint`): one `job_runs` row each. */
  @Post(':kind')
  @HttpCode(200)
  @Permission('core.roles.manage')
  @NotAudited('debug: one job_runs row, local/dev only')
  runJob(@CurrentUser() user: AuthUser, @Param('kind') kind: string) {
    return this.service.runJob(user, kind);
  }
}
