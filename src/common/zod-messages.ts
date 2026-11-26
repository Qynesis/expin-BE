/**
 * Plain-language validation messages for every schema field that has no message of its own.
 * Zod's defaults are for developers ("Invalid input: expected string, received undefined");
 * the app shows `error` to people as it is, so they get "Required" or "Must be a number" instead.
 *
 * A message written on the schema (`z.string().min(1, 'Name the asset')`) always wins over these.
 * Loaded once for the whole process by validation.ts, which every DTO imports.
 */
import { z } from 'zod';

const TYPE_NAMES: Record<string, string> = {
  string: 'text',
  number: 'a number',
  int: 'a whole number',
  boolean: 'true or false',
  bigint: 'a whole number',
  date: 'a date',
  array: 'a list',
  object: 'an object',
  record: 'an object',
  tuple: 'a list',
  null: 'empty',
};

const plural = (n: number | bigint, one: string, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;

function sizeMessage(kind: 'small' | 'big', origin: string, limit: number | bigint, inclusive = true, exact = false): string {
  const n = Number(limit);
  switch (origin) {
    case 'string':
      if (kind === 'small' && n <= 1 && inclusive) return 'Required';
      if (exact) return `Must be exactly ${plural(limit, 'character')}`;
      return kind === 'small' ? `Use at least ${plural(limit, 'character')}` : `Use at most ${plural(limit, 'character')}`;
    case 'array':
    case 'set':
      if (exact) return `Must have exactly ${plural(limit, 'item')}`;
      if (kind === 'small' && n <= 1 && inclusive) return 'Add at least one';
      return kind === 'small' ? `Add at least ${plural(limit, 'item')}` : `At most ${plural(limit, 'item')}`;
    case 'date':
      return kind === 'small' ? 'The date is too early' : 'The date is too late';
    case 'file':
      return kind === 'small' ? 'The file is empty' : 'The file is too big';
    default: // number, int, bigint
      if (kind === 'small') return inclusive ? `Must be ${n} or more` : `Must be more than ${n}`;
      return inclusive ? `Must be ${n} or less` : `Must be less than ${n}`;
  }
}

const FORMAT_NAMES: Record<string, string> = {
  email: 'a valid email',
  uuid: 'a valid id',
  guid: 'a valid id',
  url: 'a valid web address',
  datetime: 'a date and time like 2026-11-24T10:30:00Z',
  date: 'a date like 2026-11-24',
  time: 'a time like 10:30',
  e164: 'a phone number like +8801711223344',
};

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export const friendlyError: z.core.$ZodErrorMap = (iss) => {
  switch (iss.code) {
    case 'invalid_type': {
      if (iss.input === undefined) return 'Required';
      if (iss.expected === 'number' && typeof iss.input === 'number' && Number.isNaN(iss.input)) return 'Must be a number';
      if (iss.expected === 'nonoptional') return 'Required';
      return `Must be ${TYPE_NAMES[iss.expected] ?? iss.expected}`;
    }
    case 'too_small':
      return sizeMessage('small', iss.origin, iss.minimum, iss.inclusive, iss.exact);
    case 'too_big':
      return sizeMessage('big', iss.origin, iss.maximum, iss.inclusive, iss.exact);
    case 'invalid_format':
      if (iss.format === 'regex') return 'Not in the right format';
      return `Enter ${FORMAT_NAMES[iss.format] ?? `a valid ${iss.format}`}`;
    case 'invalid_value': {
      const values = iss.values;
      if (values.length === 1) return `Must be ${show(values[0])}`;
      return values.length <= 12 ? `Choose one of: ${values.map(show).join(', ')}` : 'Not one of the allowed choices';
    }
    case 'not_multiple_of':
      return `Must be a multiple of ${String(iss.divisor)}`;
    case 'unrecognized_keys':
      return `Unknown field${iss.keys.length > 1 ? 's' : ''}: ${iss.keys.join(', ')}`;
    case 'invalid_union':
      return 'Not a valid choice';
    case 'invalid_key':
      return 'Has a key that is not allowed';
    case 'invalid_element':
      return 'Has a value that is not allowed';
    default:
      return undefined; // keep Zod's own text (custom refinements bring their own message)
  }
};

z.config({ customError: friendlyError });
