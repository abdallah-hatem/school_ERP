import { Controller, Get, Param } from '@nestjs/common';
import type { AuthUser } from '@school-erp/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SignedIn } from '../permissions';
import { DebugErrorsService } from './debug-errors.service';

/**
 * `GET /__debug/errors/:kind` — throws on purpose to check error tracking (docs/ERROR_TRACKING.md).
 * Registered only when ERROR_TEST_ROUTES=1 (local or dev); otherwise the route doesn't exist (404).
 * Signed in, and the service refuses anyone but the System admin. A GET that writes nothing (the
 * `job-error` kind adds a failed row to `job_runs`, as any failing job does).
 */
@Controller('__debug/errors')
export class DebugErrorsController {
  constructor(private readonly service: DebugErrorsService) {}

  @Get(':kind')
  @SignedIn()
  trigger(@CurrentUser() user: AuthUser, @Param('kind') kind: string) {
    return this.service.trigger(user, kind);
  }
}
