import { Module, type DynamicModule } from '@nestjs/common';
import { JobsModule } from '../jobs';
import { PermissionsModule } from '../permissions';
import { DebugErrorsController } from './debug-errors.controller';
import { DebugErrorsService } from './debug-errors.service';
import { DebugErrorsRepository } from './repositories/debug-errors.repository';

/**
 * core/diagnostics — the debug routes that throw on purpose (docs/ERROR_TRACKING.md). Without
 * ERROR_TEST_ROUTES=1 the module is empty: no controller, so `/__debug/errors/*` is never
 * registered and answers 404 like any unknown address.
 */
@Module({})
export class DiagnosticsModule {
  static register(testRoutes: boolean): DynamicModule {
    if (!testRoutes) return { module: DiagnosticsModule };
    return {
      module: DiagnosticsModule,
      imports: [JobsModule, PermissionsModule],
      controllers: [DebugErrorsController],
      providers: [DebugErrorsService, DebugErrorsRepository],
    };
  }
}
