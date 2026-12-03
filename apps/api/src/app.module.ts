import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RateLimitGuard, RateLimitModule } from './common/rate-limit';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AppConfigModule, errorTrackingConfig } from './config';
import { CoreModule } from './core';
import { PublicServiceKeyGuard, ServiceKeyGuard } from './core/auth';
import { DiagnosticsModule } from './core/diagnostics';
import { PermissionGuard } from './core/permissions';
import { DatabaseModule } from './database/database.module';
import { TransactionsModule } from './database/transactions';
import { HealthModule } from './health/health.module';
import { HrModule } from './modules/hr';
import { RecruitmentModule } from './modules/recruitment';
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
    RecruitmentModule,
    AccountingModule,
    // The debug routes that throw on purpose: only with ERROR_TEST_ROUTES=1 on local or dev
    // (docs/ERROR_TRACKING.md); otherwise nothing is registered.
    DiagnosticsModule.register(errorTrackingConfig().testRoutes),
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Global guards run in this order:
    // 1. the internal listener only (INTERNAL_PORT): only `@ServiceKey` routes exist there, and
    //    they need the key (401) — before the rate limits, which trust the website's
    //    `X-Applicant-Ip` only once its key passed (T9);
    // 2. who you are (401; skips `@ServiceKey` routes);
    // 3. how often you may ask (429, counted by user once known — which is why it follows 2);
    // 4. the public listener's service-key rules, after the count: a `@ServiceKey` route doesn't
    //    exist there (404), a `Service` key elsewhere is a bad credential (401);
    // 5. what you may do (403).
    { provide: APP_GUARD, useClass: ServiceKeyGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PublicServiceKeyGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {}
