import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RateLimitGuard, RateLimitModule } from './common/rate-limit';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AppConfigModule, errorTrackingConfig } from './config';
import { CoreModule } from './core';
import { ServiceKeyGuard } from './core/auth';
import { DiagnosticsModule } from './core/diagnostics';
import { PermissionGuard } from './core/permissions';
import { DatabaseModule } from './database/database.module';
import { TransactionsModule } from './database/transactions';
import { HealthModule } from './health/health.module';
import { HrModule } from './modules/hr';
import { AccountingModule } from './modules/accounting';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    // Request context + request-scoped transactions (audit spec D3).
    TransactionsModule,
    RateLimitModule,
    HealthModule,
    CoreModule,
    HrModule,
    AccountingModule,
    // The debug routes that throw on purpose: only with ERROR_TEST_ROUTES=1 on local or dev
    // (docs/ERROR_TRACKING.md); otherwise nothing is registered.
    DiagnosticsModule.register(errorTrackingConfig().testRoutes),
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Global guards run in this order: which of our servers is calling with its key (401 on
    // `@ServiceKey` routes, and on a key sent anywhere else), who you are (401), how often you may
    // ask (429, counted by user once known), then what you may do (403).
    { provide: APP_GUARD, useClass: ServiceKeyGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {}
