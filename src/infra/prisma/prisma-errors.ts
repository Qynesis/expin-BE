import { Prisma } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.error.js';

/** Friendly names for unique columns, used in "That … is already used." */
const FIELD_LABELS: Record<string, string> = {
  email: 'email',
  phone: 'phone number',
  no: 'number',
  code: 'code',
  barcode: 'barcode',
  name: 'name',
  key: 'key',
  billNo: 'bill number',
  regNo: 'registration number',
  month: 'month',
  period: 'period',
};

/** Unique indexes written in raw SQL (prisma/sql/01) have no column list – name them here. */
const UNIQUE_INDEX_MESSAGES: Record<string, string> = {
  invoice_reserved_number: 'This invoice number is already used. Choose another or use automatic numbering.',
  collection_transaction_ref_unique: 'This dealer already has a payment with that method and reference.',
  product_code_unique: 'Another product already uses that code.',
  product_barcode_unique: 'Another product already uses that barcode.',
  one_main_site: 'There can be only one main warehouse.',
  expense_bill_per_period: 'A bill for that period is already recorded on this account.',
  one_superadmin: 'There can be only one Superadmin.',
};

/** CHECK constraints from prisma/sql/01_constraints.sql, said for people. */
const CHECK_MESSAGES: Record<string, string> = {
  invoice_line_qty_pos: 'Each bill line needs a quantity above 0 and a price that is not negative.',
  quote_line_qty_pos: 'Each estimate line needs a quantity above 0 and a price that is not negative.',
  delivery_line_qty_pos: 'Each delivered quantity must be more than 0.',
  return_line_qty_pos: 'Each returned quantity must be more than 0 and its price not negative.',
  invoice_money_ok: 'Discount and money received cannot be negative.',
  return_credit_ok: 'Return credit cannot be negative.',
  delivery_credit_ok: 'Credit is only allowed when closing the rest of a bill, and cannot be negative.',
  collection_amount_pos: 'The amount collected must be more than 0.',
  factory_payment_pos: 'The payment must be more than 0.',
  supplier_payment_pos: 'The payment must be more than 0.',
  receipt_qty_ok: 'Received and damaged quantities cannot be negative.',
  expense_amount_pos: 'The amount must be more than 0.',
  expense_account_amount: 'The regular amount cannot be negative.',
  expense_entry_amount: 'The amount must be more than 0 (an adjustment cannot be 0).',
  invoice_no_when_final: 'A final bill needs a number and a draft cannot have one.',
  user_has_login: 'A person needs an email or a phone number to sign in.',
  user_email_lower: 'The email must be in lower case.',
  user_phone_digits: 'The phone number must be 8 to 15 digits.',
  user_hold_has_reason: 'Give a reason for putting the account on hold.',
  superadmin_never_held: 'The Superadmin account cannot be put on hold.',
};

const DB_DOWN = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
const DB_DOWN_MESSAGE = 'The database is busy or not reachable. Please try again in a minute.';

const constraintOf = (text: string): string | undefined => /constraint "([^"]+)"/i.exec(text)?.[1] ?? /index "([^"]+)"/i.exec(text)?.[1];

function duplicate(fields: string[], indexName?: string): DomainError {
  const known = indexName ? UNIQUE_INDEX_MESSAGES[indexName] : undefined;
  if (known) return DomainError.conflict(known, { fields }, 'DUPLICATE');
  const label = fields.map((f) => FIELD_LABELS[f] ?? f).join(' and ') || 'value';
  return DomainError.conflict(`That ${label} is already used.`, { fields }, 'DUPLICATE');
}

function checkFailed(text: string): DomainError {
  const name = constraintOf(text);
  return DomainError.badRequest((name && CHECK_MESSAGES[name]) || 'That value is not allowed.', name ? { constraint: name } : undefined);
}

/** Raw SQL ($queryRaw / $executeRaw) fails with P2010 and the Postgres SQLSTATE in meta.code. */
function fromSqlState(state: string, text: string): DomainError | null {
  switch (state) {
    case '23505': {
      const index = constraintOf(text);
      const cols = /Key \(([^)]+)\)/.exec(text)?.[1]?.split(',').map((s) => s.trim().replace(/^lower\(|\)$|"/g, '')) ?? [];
      return duplicate(cols, index);
    }
    case '23503':
      return DomainError.badRequest('This is linked to other records, so it cannot be changed this way.');
    case '23514':
      return checkFailed(text);
    case '23502':
      return DomainError.badRequest('A required value is missing.');
    case '22P02':
    case '22007':
    case '22008':
      return DomainError.badRequest('One of the ids or dates is not valid.');
    case '22003':
      return DomainError.badRequest('A number is too large.');
    case '22001':
      return DomainError.badRequest('One of the values is too long.');
    case '40001':
    case '40P01':
      return DomainError.conflict('Someone else changed this at the same moment. Please try again.', undefined, 'CONCURRENT_UPDATE');
    case '55P03':
      return DomainError.conflict('These records are busy with another change. Please try again.', undefined, 'CONCURRENT_UPDATE');
    case '57014':
      return DomainError.unavailable('The database took too long to answer. Please try again.', 'DB_UNAVAILABLE');
    case '53300':
    case '53400':
    case '57P01':
    case '57P03':
      return DomainError.unavailable(DB_DOWN_MESSAGE, 'DB_UNAVAILABLE');
    default:
      return state.startsWith('08') ? DomainError.unavailable(DB_DOWN_MESSAGE, 'DB_UNAVAILABLE') : null;
  }
}

/** SQLSTATE of a raw query error, if Prisma passed one on. */
export function sqlStateOf(err: unknown): string | undefined {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2010') return undefined;
  const meta = err.meta as { code?: unknown } | undefined;
  return typeof meta?.code === 'string' ? meta.code : undefined;
}

/**
 * Turns a Prisma error into a DomainError people can read, or returns null when it is a bug
 * (validation error, unknown code) that must stay a logged 500.
 */
export function mapPrismaError(err: unknown): DomainError | null {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (DB_DOWN.has(err.code)) return DomainError.unavailable(DB_DOWN_MESSAGE, 'DB_UNAVAILABLE');
    switch (err.code) {
      case 'P2002': {
        const target = err.meta?.target;
        const list = (Array.isArray(target) ? target : typeof target === 'string' ? [target] : []).map(String);
        // a raw-SQL unique index reports its name instead of its columns
        const index = list.length === 1 && UNIQUE_INDEX_MESSAGES[list[0]] ? list[0] : undefined;
        return duplicate(index ? [] : list, index);
      }
      case 'P2001':
      case 'P2015':
      case 'P2018':
      case 'P2025':
        return DomainError.notFound();
      case 'P2003':
      case 'P2014':
        return DomainError.badRequest('This is linked to other records, so it cannot be changed this way.');
      case 'P2034':
        return DomainError.conflict('Someone else changed this at the same moment. Please try again.', undefined, 'CONCURRENT_UPDATE');
      case 'P2028':
        // interactive transaction expired or was closed: Postgres rolled everything back
        return DomainError.unavailable('Saving took too long, so nothing was saved. Please try again.', 'TX_TIMEOUT');
      case 'P2000':
        return DomainError.badRequest('One of the values is too long.');
      case 'P2011':
      case 'P2012':
        return DomainError.badRequest('A required value is missing.');
      case 'P2023':
      case 'P2006':
      case 'P2007':
        return DomainError.badRequest('One of the ids or values is not valid.');
      case 'P2020':
      case 'P2033':
        return DomainError.badRequest('A number is too large.');
      case 'P2004':
        return checkFailed(err.message);
      case 'P2010': {
        const meta = err.meta as { code?: unknown; message?: unknown } | undefined;
        const state = typeof meta?.code === 'string' ? meta.code : '';
        return fromSqlState(state, `${typeof meta?.message === 'string' ? meta.message : ''} ${err.message}`);
      }
      default:
        return null;
    }
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return DomainError.unavailable('The database is not reachable. Please try again in a minute.', 'DB_UNAVAILABLE');
  }
  if (err instanceof Prisma.PrismaClientRustPanicError || err instanceof Prisma.PrismaClientUnknownRequestError) {
    // a check-constraint violation from a normal query lands here
    if (/violates check constraint/i.test(err.message)) return checkFailed(err.message);
    if (/canceling statement due to statement timeout/i.test(err.message)) return DomainError.unavailable('The database took too long to answer. Please try again.', 'DB_UNAVAILABLE');
    return null;
  }
  return null;
}
