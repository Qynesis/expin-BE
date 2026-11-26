import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../common/errors/domain.error.js';
import { isRetryable, retryAfterFor } from '../../common/errors/error-codes.js';
import { isRetryableTxError } from '../../infra/prisma/prisma.service.js';
import { mapException } from './all-exceptions.filter.js';

const known = (code: string, meta?: Record<string, unknown>, message = 'db error') =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test', meta });

describe('mapException', () => {
  it('keeps DomainError status, message and code (defaulted from the status)', () => {
    expect(mapException(new DomainError(400, 'Only 3 left'))).toMatchObject({ status: 400, code: 'BAD_REQUEST', message: 'Only 3 left' });
    expect(mapException(DomainError.notFound('That bill'))).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'That bill was not found.' });
    expect(mapException(DomainError.conflict('busy', undefined, 'IN_PROGRESS'))).toMatchObject({ status: 409, code: 'IN_PROGRESS' });
  });

  it('names duplicates by column, and by raw-SQL index name', () => {
    expect(mapException(known('P2002', { target: ['email'] }))).toMatchObject({ status: 409, code: 'DUPLICATE', message: 'That email is already used.' });
    expect(mapException(known('P2002', { target: 'product_code_unique' }))).toMatchObject({ code: 'DUPLICATE', message: 'Another product already uses that code.' });
  });

  it('turns an expired transaction into a retryable TX_TIMEOUT, not a 500', () => {
    const m = mapException(known('P2028', undefined, 'Transaction already closed'));
    expect(m).toMatchObject({ status: 503, code: 'TX_TIMEOUT' });
    expect(isRetryable(m.code)).toBe(true);
  });

  it('maps raw SQL errors by SQLSTATE', () => {
    const check = known('P2010', { code: '23514', message: 'new row for relation "Expense" violates check constraint "expense_amount_pos"' });
    expect(mapException(check)).toMatchObject({ status: 400, message: 'The amount must be more than 0.', details: { constraint: 'expense_amount_pos' } });
    expect(mapException(known('P2010', { code: '40P01', message: 'deadlock detected' }))).toMatchObject({ status: 409, code: 'CONCURRENT_UPDATE' });
    expect(mapException(known('P2010', { code: '22P02', message: 'invalid input syntax for type uuid' }))).toMatchObject({ status: 400 });
    expect(mapException(known('P2010', { code: '57014', message: 'canceling statement due to statement timeout' }))).toMatchObject({ status: 503, code: 'DB_UNAVAILABLE' });
    expect(mapException(known('P2010', { code: '23505', message: 'duplicate key value violates unique constraint "one_main_site"' }))).toMatchObject({ code: 'DUPLICATE', message: 'There can be only one main warehouse.' });
  });

  it('a bad id in a query is a 400, the database being down a 503', () => {
    expect(mapException(known('P2023'))).toMatchObject({ status: 400 });
    expect(mapException(known('P1001'))).toMatchObject({ status: 503, code: 'DB_UNAVAILABLE' });
    expect(mapException(new Prisma.PrismaClientInitializationError('no db', 'test'))).toMatchObject({ status: 503, code: 'DB_UNAVAILABLE' });
  });

  it('reads the body-parser error Nest wraps as `cause`, never leaking its text', () => {
    const parse = Object.assign(new SyntaxError("Expected property name or '}' in JSON at position 1"), { type: 'entity.parse.failed', status: 400 });
    expect(mapException(new BadRequestException(parse.message, { cause: parse }))).toEqual({ status: 400, code: 'INVALID_JSON', message: 'The request body is not valid JSON.' });
    expect(mapException(new PayloadTooLargeException())).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('separates an unknown route from a missing record', () => {
    expect(mapException(new NotFoundException('Cannot GET /api/v1/nope'))).toMatchObject({ code: 'ROUTE_NOT_FOUND', message: 'There is no such API route: GET /api/v1/nope.' });
    expect(mapException(new NotFoundException())).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rate limits and unknown errors', () => {
    expect(mapException(new ThrottlerException())).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    const bug = mapException(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(bug).toMatchObject({ status: 500, code: 'INTERNAL' });
    expect(bug.message).not.toContain('undefined');
    expect(mapException(new Prisma.PrismaClientValidationError('Unknown argument', { clientVersion: 'test' }))).toMatchObject({ status: 500, code: 'INTERNAL' });
  });

  it('says how long to wait only where waiting helps', () => {
    expect(retryAfterFor('DB_UNAVAILABLE')).toBe(10);
    expect(retryAfterFor('IN_PROGRESS')).toBe(2);
    expect(retryAfterFor('BAD_REQUEST')).toBeUndefined();
    expect(isRetryable('VALIDATION_FAILED')).toBe(false);
  });
});

describe('transaction retry', () => {
  it('retries write conflicts and deadlocks, including inside raw SQL', () => {
    expect(isRetryableTxError(known('P2034'))).toBe(true);
    expect(isRetryableTxError(known('P2010', { code: '40P01' }))).toBe(true);
    expect(isRetryableTxError(known('P2010', { code: '40001' }))).toBe(true);
    expect(isRetryableTxError(known('P2010', { code: '23505' }))).toBe(false);
    expect(isRetryableTxError(new DomainError(400, 'no'))).toBe(false);
  });
});
