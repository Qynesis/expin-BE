import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, TimeoutError, catchError, throwError, timeout } from 'rxjs';
import { DomainError } from '../../common/errors/domain.error.js';
import { loadEnv } from '../config/env.js';

/**
 * Answers slow handlers with 504 TIMEOUT so one stuck request can't hold a client forever.
 * (408 would tell browsers and proxies the *client* was slow, and some resend it on their own.)
 * The handler may still finish: a save sent with an Idempotency-Key can be retried safely – the
 * retry waits (IN_PROGRESS) or gets the stored answer.
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  private readonly ms = loadEnv().REQUEST_TIMEOUT_MS;

  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      timeout(this.ms),
      catchError((err: unknown) =>
        throwError(() => (err instanceof TimeoutError ? new DomainError(504, 'This is taking longer than expected. It may still finish – check before trying again.', undefined, 'TIMEOUT') : err)),
      ),
    );
  }
}
