import { Global, Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DomainError } from '../common/errors/domain.error.js';
import '../common/zod-messages.js'; // plain-language validation messages, process-wide
import { AuditModule } from '../infra/audit/audit.module.js';
import { PrismaModule } from '../infra/prisma/prisma.module.js';
import { StorageModule } from '../infra/storage/storage.module.js';
import { AppConfigModule } from './config/config.module.js';
import { loadEnv } from './config/env.js';
import { AllExceptionsFilter } from './filters/all-exceptions.filter.js';
import { IdempotencyInterceptor } from './interceptors/idempotency.interceptor.js';
import { SerializeInterceptor } from './interceptors/serialize.interceptor.js';
import { TimeoutInterceptor } from './interceptors/timeout.interceptor.js';
import { LoggerModule } from './logger/logger.module.js';

/** "email: Enter a valid email" – the first problem, with the field it is about. */
const validationError = (issues: readonly { message: string; path?: readonly (PropertyKey | { key: PropertyKey })[] }[]) => {
  const first = issues[0];
  const field = (first?.path ?? []).map((p) => String(typeof p === 'object' ? p.key : p)).join('.');
  return DomainError.badRequest(
    field ? `${field}: ${first.message}` : (first?.message ?? 'Invalid request'),
    { field: field || undefined, issues: issues.slice(0, 20).map((i) => ({ path: (i.path ?? []).map((p) => String(typeof p === 'object' ? p.key : p)).join('.'), message: i.message })) },
    'VALIDATION_FAILED',
  );
};

/**
 * Cross-cutting infrastructure, imported once by AppModule:
 * config, logs, database, file storage, audit, rate limits, validation, errors, response shape.
 * Feature modules never import any of this themselves.
 */
@Global()
@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    PrismaModule,
    StorageModule,
    AuditModule,
    ThrottlerModule.forRootAsync({
      useFactory: () => {
        const env = loadEnv();
        // In-memory counters are per worker. Behind several servers, plug in a shared store (Redis)
        // via `storage`. Sign-in is also protected per account in the database (AuthService).
        return { throttlers: [{ ttl: env.THROTTLE_TTL_MS, limit: env.THROTTLE_LIMIT }] };
      },
    }),
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useValue: new StandardSchemaValidationPipe({ transform: true, exceptionFactory: validationError }) },
    // order matters: outermost first. Idempotency stores (and replays) the already-serialised answer.
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SerializeInterceptor },
  ],
})
export class CoreModule {}
