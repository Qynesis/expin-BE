import { expect, it, vi } from 'vitest';
import type { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { BooksService } from './books.service.js';

vi.mock('./books-mask.js', () => ({ maskForRole: (db: unknown) => db }));
vi.mock('./books-projection.js', () => ({ toDb: (books: unknown) => books }));

const who = { userId: 'user', roleKey: 'admin' } as AuthUser;
const version = { v: 3, u: new Date(100) };

function setup() {
  const $queryRaw = vi.fn().mockResolvedValue([version]);
  const $queryRawUnsafe = vi.fn().mockResolvedValue([{ books: { products: [], invoices: [] } }]);
  const books = new BooksService({ $queryRaw, $queryRawUnsafe } as unknown as PrismaService);
  return { books, $queryRaw, $queryRawUnsafe };
}

it('checks the version once per snapshot and skips unchanged loads', async () => {
  const { books, $queryRaw, $queryRawUnsafe } = setup();
  expect(await books.forUser(who, '3:100')).toEqual({ same: true, version: '3:100' });
  expect($queryRawUnsafe).not.toHaveBeenCalled();
  expect(await books.forUser(who, '2:100')).toHaveProperty('db');
  expect($queryRaw).toHaveBeenCalledTimes(2);
  expect($queryRawUnsafe).toHaveBeenCalledTimes(1);
});

it('shares the books across polls but reads marks separately for each user', async () => {
  const { books, $queryRaw, $queryRawUnsafe } = setup();
  $queryRaw.mockResolvedValueOnce([{ ...version, ids: ['a'] }]).mockResolvedValueOnce([{ ...version, ids: [] }]);
  const first = await books.withReadMarks('one');
  const second = await books.withReadMarks('two');
  expect(first.db).toBe(second.db);
  expect(first.seen).toEqual(new Set(['a']));
  expect(second.seen.size).toBe(0);
  expect($queryRaw.mock.calls.map(call => call[1])).toEqual(['one', 'two']);
  expect($queryRawUnsafe).toHaveBeenCalledTimes(1);
});
