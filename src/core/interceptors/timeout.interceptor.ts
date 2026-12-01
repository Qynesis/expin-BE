import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, TimeoutError, catchError, throwError, timeout } from 'rxjs';
import { DomainError } from '../../common/errors/domain.error.js';
import { loadEnv } from '../config/env.js';

const LONG_RUNNING = 'timeout:ms';
/** A route that may take longer than REQUEST_TIMEOUT_MS (e.g. restoring a backup), up to `ms`. */
export const LongRunning = (ms: number) => SetMetadata(LONG_RUNNING, ms);

/**
 * Answers slow handlers with 504 TIMEOUT so one stuck request can't hold a client forever.
 * (408 would tell browsers and proxies the *client* was slow, and some resend it on their own.)
 * The handler may still finish: a save sent with an Idempotency-Key can be retried safely – the
 * retry waits (IN_PROGRESS) or gets the stored answer.
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  private readonly ms = loadEnv().REQUEST_TIMEOUT_MS;

  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const ms = this.reflector.get<number | undefined>(LONG_RUNNING, ctx.getHandler()) ?? this.ms;
    return next.handle().pipe(
      timeout(ms),
      catchError((err: unknown) =>
        throwError(() => (err instanceof TimeoutError ? new DomainError(504, 'This is taking longer than expected. It may still finish – check before trying again.', undefined, 'TIMEOUT') : err)),
      ),
    );
  }
}
