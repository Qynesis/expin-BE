/**
 * Correcting and removing records that are already saved and posted: payments, expenses, advances,
 * transfers, tax payments, payroll runs, returns, stock adjustments and workshop runs.
 *
 * Who: the Superadmin, or an admin the Superadmin gave 'records.edit' / 'records.delete'
 * (requireCorrection, PUT /admins/:id/grants). Nobody else, whatever their screens.
 *
 * Every change:
 *   - runs in one transaction and bumps the books version, so every screen recomputes dues, the
 *     cashbook, P&L and stock from the corrected rows;
 *   - needs a reason, written to the audit log with the values before (and after);
 *   - stock: a removal puts back each of the record's own stock moves with the opposite sign
 *     (same item, kind, warehouse and date), so SUM(StockMove) = Product.stock still holds and the
 *     stock history shows the correction. It is refused when stock would go below zero.
 *   - attached receipts are kept (the stored files stay for the audit trail).
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireCorrection } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { pastDay } from '../../../common/ledger.js';
import { d, round2 } from '../../../common/money.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, lockProducts } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { moveStockMany } from '../../../infra/prisma/stock.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type {
  AdvanceEditDto, CollectionEditDto, ExpenseEditDto, FactoryBillEditDto, FactoryPaymentEditDto,
  PayrollRunEditDto, SupplierPaymentEditDto, TaxPaymentEditDto, TransferEditDto,
} from '../dto/corrections.dto.js';

/** JSON-safe copy of a row for the audit log (Decimal → string, Date → ISO). */
const snap = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.map((k) => [k, row[k] instanceof Date ? (row[k] as Date).toISOString().slice(0, 10) : row[k] == null ? null : String(row[k])]));

/** Only the fields the person sent, with dates and money in database form. */
function changes(dto: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dto)) {
    if (k === 'reason' || v === undefined) continue;
    out[k] = k === 'date' ? pastDay(v as string) : k === 'amount' ? round2(v as number) : v;
  }
  return out;
}

// oxlint-disable-next-line typescript/no-explicit-any -- a saved row of any of the tables below
type Row = Record<string, any>;

type Kind = 'collection' | 'supplierPayment' | 'factoryPayment' | 'factoryBill' | 'expense' | 'advance' | 'taxPayment' | 'transfer' | 'payrollRun';
const LABEL: Record<Kind, string> = {
  collection: 'That payment', supplierPayment: 'That supplier payment', factoryPayment: 'That factory payment', factoryBill: 'That factory bill',
  expense: 'That expense', advance: 'That advance', taxPayment: 'That tax payment', transfer: 'That transfer', payrollRun: 'That payroll payment',
};

@Injectable()
export class CorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ================================================================ edits

  editCollection(who: AuthUser, id: string, dto: CollectionEditDto) {
    return this.edit(who, 'collection', id, dto, async (tx, cur) => {
      if (dto.invoiceId) {
        const inv = await tx.invoice.findUnique({ where: { id: dto.invoiceId }, select: { dealerId: true, status: true } });
        if (!inv || inv.dealerId !== cur.dealerId || inv.status !== 'final') throw DomainError.badRequest('That bill is not a final bill of this dealer.', { field: 'invoiceId' });
      }
      if (dto.collectedById && !(await tx.employee.findUnique({ where: { id: dto.collectedById }, select: { id: true } }))) throw DomainError.badRequest('That person does not exist.', { field: 'collectedById' });
    });
  }

  editSupplierPayment(who: AuthUser, id: string, dto: SupplierPaymentEditDto) {
    return this.edit(who, 'supplierPayment', id, dto, async (tx, cur) => {
      if (dto.purchaseId) {
        const p = await tx.purchase.findUnique({ where: { id: dto.purchaseId }, select: { supplierId: true } });
        if (!p || p.supplierId !== cur.supplierId) throw DomainError.badRequest('That bill is not from this supplier.', { field: 'purchaseId' });
      }
    });
  }

  editFactoryPayment(who: AuthUser, id: string, dto: FactoryPaymentEditDto) {
    return this.edit(who, 'factoryPayment', id, dto);
  }

  editFactoryBill(who: AuthUser, id: string, dto: FactoryBillEditDto) {
    return this.edit(who, 'factoryBill', id, dto, async (tx, cur) => {
      if (dto.receiptId) {
        const r = await tx.factoryReceipt.findUnique({ where: { id: dto.receiptId }, select: { orderId: true } });
        if (!r || r.orderId !== cur.orderId) throw DomainError.badRequest('That lot is not from this order.', { field: 'receiptId' });
      }
    });
  }

  editExpense(who: AuthUser, id: string, dto: ExpenseEditDto) {
    return this.edit(who, 'expense', id, dto, async (_tx, cur) => {
      this.refuseReceiptFreight(cur);
      if (dto.head !== undefined && cur.transportKind && dto.head !== cur.head) throw DomainError.badRequest('A transport cost stays under its head. Remove it and enter a new expense instead.', { field: 'head' });
    });
  }

  editAdvance(who: AuthUser, id: string, dto: AdvanceEditDto) {
    return this.edit(who, 'advance', id, dto);
  }

  editTaxPayment(who: AuthUser, id: string, dto: TaxPaymentEditDto) {
    return this.edit(who, 'taxPayment', id, dto);
  }

  editTransfer(who: AuthUser, id: string, dto: TransferEditDto) {
    return this.edit(who, 'transfer', id, dto, async (_tx, cur) => {
      if ((dto.from ?? cur.from) === (dto.to ?? cur.to)) throw DomainError.badRequest('Choose two different accounts.', { field: 'to' });
    });
  }

  editPayrollRun(who: AuthUser, id: string, dto: PayrollRunEditDto) {
    return this.edit(who, 'payrollRun', id, dto);
  }

  // ================================================================ removals (no stock)

  removeCollection = (who: AuthUser, id: string, reason: string) => this.remove(who, 'collection', id, reason);
  removeSupplierPayment = (who: AuthUser, id: string, reason: string) => this.remove(who, 'supplierPayment', id, reason);
  removeFactoryPayment = (who: AuthUser, id: string, reason: string) => this.remove(who, 'factoryPayment', id, reason);
  removeFactoryBill = (who: AuthUser, id: string, reason: string) => this.remove(who, 'factoryBill', id, reason);
  removeAdvance = (who: AuthUser, id: string, reason: string) => this.remove(who, 'advance', id, reason);
  removePayrollRun = (who: AuthUser, id: string, reason: string) => this.remove(who, 'payrollRun', id, reason);
  removeExpense = (who: AuthUser, id: string, reason: string) => this.remove(who, 'expense', id, reason, (cur) => this.refuseReceiptFreight(cur));

  // ================================================================ removals that move stock back

  /** A dealer return: goods taken back into stock leave again, the credit comes off the dealer's account. */
  removeReturn(who: AuthUser, id: string, reason: string) {
    requireCorrection(who, 'records.delete');
    return this.prisma.tx(async (tx) => {
      const r = await tx.salesReturn.findUnique({ where: { id }, include: { lines: true } });
      if (!r) throw DomainError.notFound('That return');
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${r.invoiceId}::uuid FOR UPDATE`;
      const moved = await this.reverseMoves(tx, who, 'SalesReturn', r.id, r.no);
      // replacements given against it keep their goods; only the link to the return goes (docs 14 §5)
      await tx.invoiceLine.updateMany({ where: { returnId: id }, data: { returnId: null } });
      await tx.quoteLine.updateMany({ where: { returnId: id }, data: { returnId: null } });
      await tx.salesReturn.delete({ where: { id } });
      await this.done(tx, who, 'return.removed', `return:${id}`, reason, {
        no: r.no, invoiceId: r.invoiceId, condition: r.condition, credit: r.credit.toString(),
        lines: r.lines.map((l) => ({ productId: l.productId, qty: l.qty.toString(), price: l.price.toString() })),
      });
      return { ok: true as const, no: r.no, stockMoves: moved };
    });
  }

  removeStockAdjustment(who: AuthUser, id: string, reason: string) {
    requireCorrection(who, 'records.delete');
    return this.prisma.tx(async (tx) => {
      const a = await tx.stockAdjustment.findUnique({ where: { id } });
      if (!a) throw DomainError.notFound('That stock adjustment');
      const moved = await this.reverseMoves(tx, who, 'StockAdjustment', a.id, a.reason);
      await tx.stockAdjustment.delete({ where: { id } });
      await this.done(tx, who, 'stock.adjustment.removed', `adjustment:${id}`, reason, { productId: a.productId, qty: a.qty.toString(), date: a.date.toISOString().slice(0, 10), was: a.reason });
      return { ok: true as const, stockMoves: moved };
    });
  }

  /**
   * A workshop run: the goods made leave stock and the materials come back. The item's cost per unit
   * is left as it is (the run changed it; later costs built on it) – correct it with a cost change.
   */
  removeProduction(who: AuthUser, id: string, reason: string) {
    requireCorrection(who, 'records.delete');
    return this.prisma.tx(async (tx) => {
      const p = await tx.production.findUnique({ where: { id }, include: { materials: true } });
      if (!p) throw DomainError.notFound('That production');
      const moved = await this.reverseMoves(tx, who, 'Production', p.id, 'production');
      await tx.production.delete({ where: { id } });
      await this.done(tx, who, 'production.removed', `production:${id}`, reason, {
        productId: p.productId, qty: p.qty.toString(), extraCost: p.extraCost.toString(), date: p.date.toISOString().slice(0, 10),
        materials: p.materials.map((m) => ({ productId: m.productId, qty: m.qty.toString() })),
      });
      return { ok: true as const, stockMoves: moved, note: 'The item\'s cost per unit was not changed. Use a cost change if it needs correcting.' };
    });
  }

  // ================================================================ shared

  /** Freight entered with a factory lot also sits in that lot (and maybe in the item's cost). */
  private refuseReceiptFreight(cur: { factoryOrderId?: string | null; transportKind?: string | null }) {
    if (cur.factoryOrderId && cur.transportKind === 'freight_warehouse') {
      throw DomainError.badRequest('This freight was entered with a factory receipt. It cannot be changed on its own.');
    }
  }

  private delegate(tx: Tx, kind: Kind) {
    const map = {
      collection: tx.collection, supplierPayment: tx.supplierPayment, factoryPayment: tx.factoryPayment, factoryBill: tx.factoryBill,
      expense: tx.expense, advance: tx.advance, taxPayment: tx.taxPayment, transfer: tx.accountTransfer, payrollRun: tx.payrollRun,
    } as const;
    return map[kind] as unknown as {
      findUnique(a: { where: { id: string } }): Promise<Row | null>;
      update(a: { where: { id: string }; data: Record<string, unknown> }): Promise<Row>;
      delete(a: { where: { id: string } }): Promise<unknown>;
    };
  }

  private edit<D extends { reason: string }>(
    who: AuthUser, kind: Kind, id: string, dto: D,
    check?: (tx: Tx, cur: Row) => Promise<void>,
  ) {
    requireCorrection(who, 'records.edit');
    const data = changes(dto as Record<string, unknown>);
    return this.prisma.tx(async (tx) => {
      const db = this.delegate(tx, kind);
      const cur = await db.findUnique({ where: { id } });
      if (!cur) throw DomainError.notFound(LABEL[kind]);
      if (check) await check(tx, cur);
      const next = await db.update({ where: { id }, data });
      const keys = Object.keys(data);
      await this.done(tx, who, `${kind}.corrected`, `${kind}:${id}`, dto.reason, { before: snap(cur, keys), after: snap(next, keys) });
      return next;
    });
  }

  private remove(who: AuthUser, kind: Kind, id: string, reason: string, check?: (cur: Row) => void) {
    requireCorrection(who, 'records.delete');
    return this.prisma.tx(async (tx) => {
      const db = this.delegate(tx, kind);
      const cur = await db.findUnique({ where: { id } });
      if (!cur) throw DomainError.notFound(LABEL[kind]);
      check?.(cur);
      await db.delete({ where: { id } });
      const keys = Object.keys(cur).filter((k) => !['attachments', 'createdAt'].includes(k));
      await this.done(tx, who, `${kind}.removed`, `${kind}:${id}`, reason, { was: snap(cur, keys) });
      return { ok: true as const };
    });
  }

  /**
   * Put back every stock move of one record with the opposite sign. Locks the items first and
   * refuses when an item would go below zero (the goods were used meanwhile).
   */
  private async reverseMoves(tx: Tx, who: AuthUser, refType: string, refId: string, label: string): Promise<number> {
    const moves = await tx.stockMove.findMany({ where: { refType, refId }, orderBy: { createdAt: 'asc' } });
    if (moves.length === 0) return 0;
    const ids = [...new Set(moves.map((m) => m.productId))];
    await lockProducts(tx, ids);
    const net = new Map<string, Prisma.Decimal>();
    for (const m of moves) net.set(m.productId, (net.get(m.productId) ?? d(0)).minus(m.qty));
    const items = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true, stock: true } });
    for (const p of items) {
      const change = net.get(p.id) ?? d(0);
      if (change.isNegative() && p.stock.plus(change).isNegative()) {
        throw DomainError.badRequest(`Only ${p.stock.toNumber()} ${p.unit} of ${p.name} is in stock; removing this would take it below zero.`);
      }
    }
    return moveStockMany(tx, moves.map((m) => ({
      productId: m.productId, qty: m.qty.neg(), kind: m.kind, date: m.date, refType, refId,
      refNo: `removed ${label}`.slice(0, 60), unitCost: m.unitCost, siteId: m.siteId, by: who.userId,
    })));
  }

  private async done(tx: Tx, who: AuthUser, action: string, target: string, reason: string, detail: Record<string, unknown>) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target, detail: { reason, ...detail } });
  }
}
