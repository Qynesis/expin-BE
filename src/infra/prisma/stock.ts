/**
 * The one way to change stock (docs 04 §4.2): every change to Product.stock writes one StockMove in
 * the same transaction, so SUM(StockMove.qty) = Product.stock always holds. Lock the products first
 * (lockProducts, in id order) – this helper does not lock.
 */
import { Prisma, type StockMoveKind } from '@prisma/client';
import { d, round3, type DecInput } from '../../common/money.js';
import type { Tx } from './prisma.service.js';

export interface StockChange {
  productId: string;
  /** + in, − out. */
  qty: DecInput;
  kind: StockMoveKind;
  date: Date;
  refType: string;
  refId: string;
  refNo?: string;
  unitCost?: DecInput | null;
  /** The warehouse; null/undefined = the main one. */
  siteId?: string | null;
  by?: string | null;
}

export async function moveStock(tx: Tx, c: StockChange) {
  const q = round3(c.qty);
  if (q.isZero()) return null;
  await tx.stockMove.create({
    data: {
      productId: c.productId, date: c.date, qty: q, kind: c.kind,
      unitCost: c.unitCost == null ? null : d(c.unitCost),
      refType: c.refType, refId: c.refId, refNo: (c.refNo ?? '').slice(0, 60),
      siteId: c.siteId ?? null, createdBy: c.by ?? null,
    },
  });
  return tx.product.update({ where: { id: c.productId }, data: { stock: { increment: q } }, select: { id: true, name: true, unit: true, stock: true, cost: true } });
}

/**
 * Many stock changes in exactly two queries, whatever the number of lines: one INSERT of every
 * StockMove and one UPDATE of every product's stock (summed per product). Inside a transaction each
 * query is a round trip to the database, so a 20-line delivery costs 2 round trips instead of 40.
 * Same rule as moveStock: lock the products first.
 */
export async function moveStockMany(tx: Tx, changes: readonly StockChange[]): Promise<number> {
  const moves = changes.map((c) => ({ ...c, q: round3(c.qty) })).filter((c) => !c.q.isZero());
  if (moves.length === 0) return 0;
  await tx.stockMove.createMany({
    data: moves.map((c) => ({
      productId: c.productId, date: c.date, qty: c.q, kind: c.kind,
      unitCost: c.unitCost == null ? null : d(c.unitCost),
      refType: c.refType, refId: c.refId, refNo: (c.refNo ?? '').slice(0, 60),
      siteId: c.siteId ?? null, createdBy: c.by ?? null,
    })),
  });
  const net = new Map<string, Prisma.Decimal>();
  for (const c of moves) net.set(c.productId, (net.get(c.productId) ?? d(0)).plus(c.q));
  const rows = [...net].filter(([, q]) => !q.isZero());
  if (rows.length > 0) {
    // ids and amounts as two parallel arrays: one statement, values never spliced into the SQL
    const ids = rows.map(([id]) => id);
    const qtys = rows.map(([, q]) => q.toFixed(3));
    await tx.$executeRaw`
      UPDATE "Product" p SET stock = p.stock + v.q, "updatedAt" = now()
      FROM (SELECT unnest(${ids}::uuid[]) AS id, unnest(${qtys}::numeric[]) AS q) v
      WHERE p.id = v.id`;
  }
  return moves.length;
}

/** Undo every stock move a document made (e.g. undo a delivery): writes the opposite moves. */
export async function reverseMoves(tx: Tx, refType: string, refId: string, kind: StockMoveKind, date: Date, by?: string | null) {
  const moves = await tx.stockMove.findMany({ where: { refType, refId } });
  await moveStockMany(
    tx,
    moves.map((m) => ({ productId: m.productId, qty: m.qty.negated(), kind, date, refType, refId, refNo: m.refNo, unitCost: m.unitCost, siteId: m.siteId, by })),
  );
  return moves.length;
}
