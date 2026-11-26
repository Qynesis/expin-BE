import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger, NotFoundException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ThrottlerException } from '@nestjs/throttler';
import { DomainError } from '../../common/errors/domain.error.js';
import { type ErrorCode, codeForStatus, isRetryable, retryAfterFor } from '../../common/errors/error-codes.js';
import { mapPrismaError } from '../../infra/prisma/prisma-errors.js';

export interface Mapped {
  status: number;
  message: string;
  code: ErrorCode;
  details?: Record<string, unknown>;
}

const SERVER_FAULT = 'Something went wrong on the server. If it keeps happening, send the request id to support.';

/** Express/body-parser errors carry `type` and `status` (e.g. entity.too.large). Nest wraps them as `cause`. */
function bodyParserError(e: unknown): Mapped | null {
  for (let cur = e, depth = 0; cur && typeof cur === 'object' && depth < 3; cur = (cur as { cause?: unknown }).cause, depth++) {
    if (!('type' in cur)) continue;
    const type = String((cur as { type: unknown }).type);
    if (type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The request is too big.' };
    if (type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON', message: 'The request body is not valid JSON.' };
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') return { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the request as UTF-8 JSON.' };
    if (type === 'request.aborted') return { status: 400, code: 'BAD_REQUEST', message: 'The request was cut off before it finished. Please try again.' };
  }
  // a bad %-escape in the URL (Express throws URIError, Nest wraps it)
  if (e instanceof HttpException && e.cause instanceof URIError) return { status: 400, code: 'BAD_REQUEST', message: 'The address has a broken %-escape.' };
  return null;
}

/** Everything thrown anywhere → a status, a stable code and a message written for people. */
export function mapException(exception: unknown): Mapped {
  if (exception instanceof DomainError) return { status: exception.status, code: exception.code, message: exception.message, details: exception.details };

  const prisma = mapPrismaError(exception);
  if (prisma) return { status: prisma.status, code: prisma.code, message: prisma.message, details: prisma.details };

  const parser = bodyParserError(exception);
  if (parser) return parser;

  if (exception instanceof ThrottlerException) return { status: 429, code: 'RATE_LIMITED', message: 'Too many requests. Wait a moment and try again.' };

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    // Nest's router answers unknown paths with "Cannot GET /x"; our own code throws DomainError
    if (exception instanceof NotFoundException && /^Cannot [A-Z]+ /.test(exception.message)) {
      return { status, code: 'ROUTE_NOT_FOUND', message: `There is no such API route: ${exception.message.slice(7)}.` };
    }
    if (status === 404) return { status, code: 'NOT_FOUND', message: 'Not found.' };
    if (status === 413) return { status, code: 'PAYLOAD_TOO_LARGE', message: 'The request is too big.' };
    if (status === 408 || status === 504) {
      return { status: 504, code: 'TIMEOUT', message: 'This is taking longer than expected. It may still finish – check before trying again.' };
    }
    if (status >= 500) return { status, code: codeForStatus(status), message: SERVER_FAULT };
    const body = exception.getResponse();
    const raw = typeof body === 'string' ? body : (body as { message?: unknown }).message;
    const message = Array.isArray(raw) ? String(raw[0]) : typeof raw === 'string' ? raw : exception.message;
    return { status, code: codeForStatus(status), message };
  }

  return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: 'INTERNAL', message: SERVER_FAULT };
}

/**
 * The only place errors become responses (docs 03):
 *
 *   { "error": "…for people…", "code": "DUPLICATE", "requestId": "…", "retryable": false, …details }
 *
 * - 5xx are logged with the full stack and never show internals; the requestId finds the log line.
 * - 401/403/429 are logged as warnings (security signal); other 4xx at debug.
 * - Retry-After is set when waiting helps (database down, still saving, write conflict).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      this.logger.error({ err: exception }, 'Unhandled error outside HTTP');
      return;
    }
    const { httpAdapter } = this.adapterHost;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<{ id?: string; method: string; originalUrl?: string; url: string; user?: { userId: string; roleKey: string } }>();
    const res = ctx.getResponse<{ setHeader?: (k: string, v: string) => void; getHeader?: (k: string) => unknown }>();

    const { status, code, message, details } = mapException(exception);
    const path = (req.originalUrl ?? req.url).split('?')[0];
    const who = req.user ? { userId: req.user.userId, role: req.user.roleKey } : {};
    const log = { requestId: req.id, method: req.method, path, status, code, ...who };
    const line = `${req.method} ${path} ${status} ${code}: ${message}`;

    if (status >= 500 && (code === 'INTERNAL' || code === 'PROVIDER_FAILED')) {
      this.logger.error({ ...log, err: exception }, `${req.method} ${path} ${status}: ${exception instanceof Error ? exception.message : 'Unknown error'}`);
    } else if (status >= 500) {
      // database down / timeouts: expected under load, no stack needed but must be visible
      this.logger.warn({ ...log, cause: exception instanceof Error ? exception.message.slice(0, 500) : undefined }, line);
    } else if (status === 401 || status === 403 || status === 429) {
      this.logger.warn(log, line);
    } else {
      this.logger.debug(log, line);
    }

    if (httpAdapter.isHeadersSent(res)) return;
    const retryable = isRetryable(code);
    const wait = retryAfterFor(code);
    if (wait !== undefined && res.setHeader && !res.getHeader?.('retry-after')) res.setHeader('Retry-After', String(wait));
    // details first, so they can never overwrite the standard fields
    httpAdapter.reply(res, { ...details, error: message, code, requestId: req.id, retryable }, status);
  }
}
