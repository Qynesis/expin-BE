/**
 * Stable reasons sent as `code` next to every `error` message. The message is for people and may
 * change; the code is for the app and never changes meaning:
 *
 *   VALIDATION_FAILED   a field is missing or wrong – `issues[]` lists each one with its `path`
 *   INVALID_JSON        the body could not be read as JSON
 *   BAD_REQUEST         a business rule refused the change ("Only 30 cartons … left")
 *   UNAUTHENTICATED     no session or it ended – sign in again
 *   FORBIDDEN           signed in, but the role may not do this
 *   NOT_FOUND           the record does not exist (or belongs to nobody you can see)
 *   ROUTE_NOT_FOUND     no such API route – an app/server version mismatch
 *   CONFLICT            clashes with the current data (e.g. already confirmed)
 *   CONFIRM_REQUIRED    a big, destructive change (a restore that empties the books) – ask, then
 *                       repeat it with the confirmation named in `confirmWith`
 *   DUPLICATE           a unique value is taken – `fields[]` names it
 *   CONCURRENT_UPDATE   someone saved the same rows at the same moment – safe to retry
 *   IN_PROGRESS         the same Idempotency-Key is still being saved – retry the same request
 *   IDEMPOTENCY_MISMATCH the Idempotency-Key was used for a different body – make a new key
 *   PAYLOAD_TOO_LARGE, UNSUPPORTED_MEDIA_TYPE, UNPROCESSABLE, LOCKED
 *   RATE_LIMITED        too many requests – wait `Retry-After` seconds
 *   TIMEOUT             the request ran too long; it may still finish – check, then retry with the
 *                       same Idempotency-Key
 *   TX_TIMEOUT          saving took too long and was rolled back – nothing was saved, retry
 *   DB_UNAVAILABLE      the database is down or overloaded – retry later
 *   PROVIDER_FAILED     a courier / SMS / mail provider failed
 *   UNAVAILABLE         the server is busy
 *   INTERNAL            a bug – quote `requestId` to support
 */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'INVALID_JSON'
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'ROUTE_NOT_FOUND'
  | 'CONFLICT'
  | 'CONFIRM_REQUIRED'
  | 'DUPLICATE'
  | 'CONCURRENT_UPDATE'
  | 'IN_PROGRESS'
  | 'IDEMPOTENCY_MISMATCH'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UNPROCESSABLE'
  | 'LOCKED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'TX_TIMEOUT'
  | 'DB_UNAVAILABLE'
  | 'PROVIDER_FAILED'
  | 'UNAVAILABLE'
  | 'INTERNAL';

const BY_STATUS: Record<number, ErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  408: 'TIMEOUT',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE',
  423: 'LOCKED',
  429: 'RATE_LIMITED',
  502: 'PROVIDER_FAILED',
  503: 'UNAVAILABLE',
  504: 'TIMEOUT',
};

export function codeForStatus(status: number): ErrorCode {
  return BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL' : 'BAD_REQUEST');
}

/** Codes where sending the same request again (same Idempotency-Key) is safe and may succeed. */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['CONCURRENT_UPDATE', 'IN_PROGRESS', 'RATE_LIMITED', 'TIMEOUT', 'TX_TIMEOUT', 'DB_UNAVAILABLE', 'UNAVAILABLE']);
export const isRetryable = (code: ErrorCode): boolean => RETRYABLE.has(code);

/** Seconds the client should wait before retrying (sent as Retry-After), when it is worth saying. */
export function retryAfterFor(code: ErrorCode): number | undefined {
  if (code === 'DB_UNAVAILABLE' || code === 'UNAVAILABLE') return 10;
  if (code === 'IN_PROGRESS' || code === 'TX_TIMEOUT' || code === 'CONCURRENT_UPDATE') return 2;
  return undefined;
}
