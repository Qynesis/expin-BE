import { Injectable } from '@nestjs/common';
import type { Prisma, ScanMode } from '@prisma/client';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d, sumD, type Dec } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { canReceive, levelFor } from '../../roles/domain/permissions.js';
import { DOCUMENT_NO, parseScan } from '../domain/barcode.js';
import type { ScanDto, ScanLogQueryDto } from '../dto/scan.dto.js';

interface FoundProduct {
  id: string;
  name: string;
  code: string;
  unit: string;
  barcode: string | null;
  stock: Dec;
  archived: boolean;
}

export interface ScanResult {
  ok: boolean;
  message: string;
  product: { id: string; name: string; code: string; unit: string; barcode: string } | null;
  qty: number;
  carton: boolean;
  /** How many more of this product may still be counted against the document (after this scan). */
  left: number | null;
  /** When a bill, challan or order number was scanned instead of a product. */
  document?: { kind: 'invoice' | 'delivery' | 'factoryOrder'; id: string; no: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fmt = (x: Dec) => x.toDecimalPlaces(3).toString();
const notBelowZero = (x: Dec) => (x.isNegative() ? d(0) : x);

/**
 * Point 7 – scanning from factory to warehouse to dealer and back:
 *
 *   factory → warehouse   scan against FO-12: never more than the factory still owes
 *   supplier → warehouse  scan against the pending bill: never more than billed
 *   warehouse → dealer    scan against SB-1042: never more than is left on the bill, nor than in stock
 *   dealer → warehouse    scan the challan DL-58 (or the bill), then the goods: never more than went out
 *
 * A carton label "CODE*24" counts 24 in one scan. This service only CHECKS; the delivery, return or
 * receipt itself is saved by its own command with the counted lines. Every scan goes to ScanLog.
 */
@Injectable()
export class ScanService {
  constructor(private readonly prisma: PrismaService) {}

  private assertDesk(who: AuthUser, mode: ScanMode): void {
    const role = roleOf(who);
    const lvl = (p: Parameters<typeof levelFor>[2]) => levelFor(role, who.employeeId, p);
    const ok =
      mode === 'lookup' ? true
      : mode === 'stock_count' ? lvl('products') !== 'none' || lvl('warehouse') !== 'none'
      : mode === 'delivery' || mode === 'return_in' ? lvl('deliveries') === 'edit'
      : canReceive(role); // factory_receive, purchase_receive (docs 04 §4.24)
    if (!ok) throw DomainError.forbidden('Your role cannot scan at this desk.');
  }

  async scan(who: AuthUser, dto: ScanDto): Promise<ScanResult> {
    this.assertDesk(who, dto.mode);
    return this.prisma.tx(async (tx) => {
      const result = await this.evaluate(tx, dto);
      await tx.scanLog.create({
        data: {
          userId: who.userId, mode: dto.mode, ref: dto.ref, text: dto.text, productId: result.product?.id ?? null,
          qty: d(result.qty), carton: result.carton, ok: result.ok, message: result.message.slice(0, 300), siteId: dto.siteId ?? null,
        },
      });
      return result;
    });
  }

  async log(who: AuthUser, q: ScanLogQueryDto) {
    const role = roleOf(who);
    if (levelFor(role, who.employeeId, 'warehouse') === 'none' && levelFor(role, who.employeeId, 'deliveries') === 'none') {
      throw DomainError.forbidden('You do not have access to this screen.');
    }
    const where: Prisma.ScanLogWhereInput = { ...(q.mode ? { mode: q.mode } : {}), ...(q.ref ? { ref: q.ref } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.scanLog.findMany({ where, orderBy: { at: 'desc' }, ...skipTake(q) }),
      this.prisma.scanLog.count({ where }),
    ]);
    return toPage(items, total, q);
  }

  // ---------------------------------------------------------------- lookups

  /** Barcode first, then code – ignoring case and spaces; archived products too (for returns). */
  private async findProduct(tx: Tx, key: string): Promise<FoundProduct | null> {
    const rows = await tx.$queryRaw<FoundProduct[]>`
      SELECT id, name, code, unit, barcode, stock, archived FROM "Product"
      WHERE lower(replace(coalesce(barcode, ''), ' ', '')) = ${key} OR lower(replace(code, ' ', '')) = ${key}
      ORDER BY (lower(replace(coalesce(barcode, ''), ' ', '')) = ${key}) DESC, archived ASC
      LIMIT 1`;
    return rows[0] ? { ...rows[0], stock: d(rows[0].stock) } : null;
  }

  private findInvoice(tx: Tx, ref: string) {
    return tx.invoice.findFirst({ where: UUID.test(ref) ? { id: ref } : { no: ref.toUpperCase() }, include: { lines: true } });
  }

  /** A scanned bill, challan or order number. */
  private async findDocument(tx: Tx, text: string): Promise<ScanResult['document'] | null> {
    if (!DOCUMENT_NO.test(text)) return null;
    const no = text.toUpperCase();
    const inv = await tx.invoice.findFirst({ where: { no }, select: { id: true, no: true } });
    if (inv?.no) return { kind: 'invoice', id: inv.id, no: inv.no };
    const del = await tx.delivery.findFirst({ where: { no }, select: { id: true, no: true } });
    if (del) return { kind: 'delivery', id: del.id, no: del.no };
    const fo = await tx.factoryOrder.findFirst({ where: { no }, select: { id: true, no: true } });
    if (fo) return { kind: 'factoryOrder', id: fo.id, no: fo.no };
    return null;
  }

  /** Delivered on a bill for one product. `includeClosed`: closed remainders count as gone. */
  private async deliveredQty(tx: Tx, invoiceId: string, productId: string, includeClosed: boolean): Promise<Dec> {
    const r = await tx.deliveryLine.aggregate({ where: { productId, delivery: { invoiceId, ...(includeClosed ? {} : { cancelled: false }) } }, _sum: { qty: true } });
    return d(r._sum.qty);
  }

  private async returnedQty(tx: Tx, invoiceId: string, productId: string): Promise<Dec> {
    const r = await tx.returnLine.aggregate({ where: { productId, return: { invoiceId } }, _sum: { qty: true } });
    return d(r._sum.qty);
  }

  // ---------------------------------------------------------------- the check for each desk

  private async evaluate(tx: Tx, dto: ScanDto): Promise<ScanResult> {
    const parsed = parseScan(dto.text);
    if (!parsed) return { ok: false, message: 'That label could not be read. Scan again.', product: null, qty: 0, carton: false, left: null };

    const product = await this.findProduct(tx, parsed.key);
    if (!product) {
      const document = await this.findDocument(tx, parsed.code);
      if (document) return { ok: true, message: `${document.no} found.`, product: null, qty: 0, carton: false, left: null, document };
      return { ok: false, message: `Nothing has the code "${parsed.code}".`, product: null, qty: 0, carton: false, left: null };
    }

    const qty = d(parsed.qty); // "CODE*24" counts 24; a plain unit label counts 1
    const already = d(dto.counted[product.id] ?? 0);
    const base = {
      product: { id: product.id, name: product.name, code: product.code, unit: product.unit, barcode: product.barcode || product.code },
      qty: qty.toNumber(),
      carton: parsed.carton,
    };
    const ok = (left: Dec | null, message = `${fmt(qty)} ${product.unit} of ${product.name}`): ScanResult => ({ ok: true, message, left: left?.toNumber() ?? null, ...base });
    const refuse = (message: string, left: Dec | null = null): ScanResult => ({ ok: false, message, left: left?.toNumber() ?? null, ...base });

    switch (dto.mode) {
      case 'lookup':
      case 'stock_count':
        return ok(null, `${product.name}: ${fmt(product.stock)} ${product.unit} in stock`);

      case 'delivery': {
        if (product.archived) return refuse(`${product.name} is archived.`);
        const inv = dto.ref ? await this.findInvoice(tx, dto.ref) : null;
        if (!inv) return refuse('Scan or choose the bill first.');
        if (inv.status !== 'final' || !inv.stockOnDelivery) return refuse(`${inv.no ?? 'This bill'} does not wait for delivery.`);
        const billed = sumD(inv.lines.filter((l) => l.productId === product.id), (l) => l.qty);
        if (billed.isZero()) return refuse(`${product.name} is not on bill ${inv.no}.`);
        const left = billed.minus(await this.deliveredQty(tx, inv.id, product.id, true)).minus(already);
        if (qty.greaterThan(left)) return refuse(`Only ${fmt(notBelowZero(left))} ${product.unit} of ${product.name} is left on ${inv.no}.`, left);
        if (!inv.sample && qty.plus(already).greaterThan(product.stock)) return refuse(`Only ${fmt(product.stock)} ${product.unit} of ${product.name} in the warehouse.`, left);
        return ok(left.minus(qty));
      }

      case 'return_in': {
        let inv = dto.ref ? await this.findInvoice(tx, dto.ref) : null;
        if (!inv && dto.ref) {
          const del = await tx.delivery.findFirst({ where: { no: dto.ref.toUpperCase() }, select: { invoiceId: true } });
          if (del) inv = await this.findInvoice(tx, del.invoiceId);
        }
        if (!inv) return refuse('Scan the delivery challan or the bill first.');
        const billed = sumD(inv.lines.filter((l) => l.productId === product.id), (l) => l.qty);
        if (billed.isZero()) return refuse(`${product.name} is not on bill ${inv.no}.`);
        const out = inv.stockOnDelivery ? await this.deliveredQty(tx, inv.id, product.id, false) : billed;
        const left = out.minus(await this.returnedQty(tx, inv.id, product.id)).minus(already);
        if (qty.greaterThan(left)) return refuse(`Only ${fmt(notBelowZero(left))} of ${product.name} can come back on ${inv.no}.`, left);
        return ok(left.minus(qty));
      }

      case 'factory_receive': {
        const fo = dto.ref
          ? await tx.factoryOrder.findFirst({ where: UUID.test(dto.ref) ? { id: dto.ref } : { no: dto.ref.toUpperCase() }, include: { receipts: { select: { qty: true } } } })
          : null;
        if (!fo) return refuse('Scan or choose the factory order first.');
        if (fo.productId !== product.id) return refuse(`${product.name} is not what ${fo.no} makes.`);
        const left = fo.qty.minus(sumD(fo.receipts, (r) => r.qty)).minus(already);
        if (qty.greaterThan(left)) return refuse(`Only ${fmt(notBelowZero(left))} ${product.unit} is still due on ${fo.no}.`, left);
        return ok(left.minus(qty));
      }

      case 'purchase_receive': {
        const p = UUID.test(dto.ref) ? await tx.purchase.findUnique({ where: { id: dto.ref } }) : null;
        if (!p) return refuse('Choose the supplier bill first.');
        if (!p.pending) return refuse('This bill was already received.');
        if (p.productId !== product.id) return refuse(`${product.name} is not on this bill.`);
        const left = p.qty.minus(already);
        if (qty.greaterThan(left)) return refuse(`Only ${fmt(notBelowZero(left))} ${product.unit} is on this bill.`, left);
        return ok(left.minus(qty));
      }
    }
  }
}
