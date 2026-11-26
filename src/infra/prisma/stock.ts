/**
 * The one way to change stock (docs 04 §4.2): every change to Product.stock writes one StockMove in
 * the same transaction, so SUM(StockMove.qty) = Product.stock always holds. Lock the products first
 * (lockProducts, in id order) – this helper does not lock.
 */
import type { StockMoveKind } from '@prisma/client';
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

/** Undo every stock move a document made (e.g. undo a delivery): writes the opposite moves. */
export async function reverseMoves(tx: Tx, refType: string, refId: string, kind: StockMoveKind, date: Date, by?: string | null) {
  const moves = await tx.stockMove.findMany({ where: { refType, refId } });
  for (const m of moves) {
    await moveStock(tx, { productId: m.productId, qty: m.qty.negated(), kind, date, refType, refId, refNo: m.refNo, unitCost: m.unitCost, siteId: m.siteId, by });
  }
  return moves.length;
}
