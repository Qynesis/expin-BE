import { type ErrorCode, codeForStatus } from './error-codes.js';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 423 | 429 | 500 | 502 | 503 | 504;

/**
 * The one error type services throw. `message` is written for people: the app shows it as it is
 * (docs 03: every error is `{ "error": "Human readable message", "code": "…" }`).
 *
 *   throw new DomainError(400, 'Only 30 cartons of Soap is left on SB-1042')
 *   throw DomainError.notFound('Product')
 *   throw DomainError.conflict('The same change is still being saved.', undefined, 'IN_PROGRESS')
 *
 * `code` is the stable, machine-readable reason (error-codes.ts). It defaults from the status, so
 * most call sites never pass it; give one only when the app should react differently.
 */
export class DomainError extends Error {
  readonly code: ErrorCode;

  constructor(
    readonly status: ErrorStatus,
    message: string,
    /** Extra fields for the response, e.g. { field: 'email' }. Never put secrets here. */
    readonly details?: Record<string, unknown>,
    code?: ErrorCode,
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code ?? codeForStatus(status);
  }

  static badRequest(message: string, details?: Record<string, unknown>, code?: ErrorCode) {
    return new DomainError(400, message, details, code);
  }
  static unauthorized(message = 'Please sign in again.') {
    return new DomainError(401, message);
  }
  static forbidden(message = 'You do not have access to this.') {
    return new DomainError(403, message);
  }
  static notFound(what = 'That record') {
    return new DomainError(404, `${what} was not found.`);
  }
  static conflict(message: string, details?: Record<string, unknown>, code?: ErrorCode) {
    return new DomainError(409, message, details, code);
  }
  static unavailable(message = 'The server is busy. Please try again in a minute.', code: ErrorCode = 'UNAVAILABLE') {
    return new DomainError(503, message, undefined, code);
  }
}
