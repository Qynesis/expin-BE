import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import './zod-messages.js';

const msg = (schema: z.ZodType, input: unknown) => {
  const r = schema.safeParse(input);
  return r.success ? null : r.error.issues[0].message;
};

describe('plain-language validation messages', () => {
  it('missing and wrong types', () => {
    expect(msg(z.object({ name: z.string() }), {})).toBe('Required');
    expect(msg(z.string(), 5)).toBe('Must be text');
    expect(msg(z.number(), 'abc')).toBe('Must be a number');
    expect(msg(z.coerce.number(), 'abc')).toBe('Must be a number');
    expect(msg(z.boolean(), 'yes')).toBe('Must be true or false');
  });
  it('sizes', () => {
    expect(msg(z.string().min(1), '')).toBe('Required');
    expect(msg(z.string().max(5), 'too long')).toBe('Use at most 5 characters');
    expect(msg(z.coerce.number().max(200), '9999')).toBe('Must be 200 or less');
    expect(msg(z.number().positive(), 0)).toBe('Must be more than 0');
    expect(msg(z.array(z.string()).min(1), [])).toBe('Add at least one');
  });
  it('choices and formats', () => {
    expect(msg(z.enum(['cash', 'bank']), 'card')).toBe('Choose one of: cash, bank');
    expect(msg(z.email(), 'x')).toBe('Enter a valid email');
    expect(msg(z.uuid(), 'x')).toBe('Enter a valid id');
  });
  it('a message written on the schema still wins', () => {
    expect(msg(z.string().min(1, 'Name the asset'), '')).toBe('Name the asset');
  });
});
