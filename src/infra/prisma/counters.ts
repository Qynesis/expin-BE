import type { Tx } from './prisma.service.js';
import { deferBump } from './tx-finish.js';

/**
 * Next business number: invoices, FO-12, IMP-007, DL-58, RT-3… (docs 04 §4.1).
 * Taken inside the command's transaction, so a rolled-back command gives its number back and
 * committed numbers have no gaps.
 */
export async function nextNo(tx: Tx, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    INSERT INTO "Counter" (key, next) VALUES (${key}, 2)
    ON CONFLICT (key) DO UPDATE SET next = "Counter".next + 1
    RETURNING next - 1 AS n`;
  return Number(rows[0].n);
}

/**
 * Bump the books version: the app polls it to know something changed. Inside PrismaService.tx()
 * the bump is held and sent with the audit rows just before COMMIT (tx-finish.ts).
 */
export async function bumpBooksVersion(tx: Tx): Promise<void> {
  if (deferBump(tx)) return;
  await tx.company.update({ where: { id: 1 }, data: { booksVersion: { increment: 1 } }, select: { id: true } });
}

/** Lock rows before changing them, always in id order so two commands queue instead of deadlocking. */
export async function lockProducts(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const sorted = [...new Set(ids)].sort();
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
}
