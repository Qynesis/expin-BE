import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { levelFor } from '../../roles/domain/permissions.js';
import type { LabelsDto } from '../dto/barcode.dto.js';
import { cartonLabel, internalBarcode } from '../domain/barcode.js';

/** New in-house barcodes and what to print on labels. */
@Injectable()
export class BarcodeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Next free in-house EAN-13 (20…). The counter row is locked, so two people never get the same one. */
  async newBarcode(who: AuthUser): Promise<{ barcode: string }> {
    const role = roleOf(who);
    if (levelFor(role, who.employeeId, 'products') !== 'edit' && levelFor(role, who.employeeId, 'raw-materials') !== 'edit') {
      throw DomainError.forbidden('Your role cannot change products.');
    }
    // a typed-in barcode may already use a number: skip those (a few tries at most)
    for (let i = 0; i < 20; i++) {
      const barcode = internalBarcode(await this.nextSequence());
      if (!(await this.prisma.product.findFirst({ where: { barcode }, select: { id: true } }))) return { barcode };
    }
    throw new DomainError(409, 'Could not find a free barcode. Try again.');
  }

  /**
   * Fast path: one UPDATE on the counter row (row-locked, so two people never get the same number).
   * Only the very first time does it look at existing products, to start after the highest one.
   */
  private async nextSequence(): Promise<number> {
    const next = await this.prisma.$queryRaw<{ n: number }[]>`
      UPDATE "Counter" SET next = next + 1 WHERE key = 'barcode' RETURNING next - 1 AS n`;
    if (next.length) return Number(next[0].n);
    const first = await this.prisma.$queryRaw<{ n: number }[]>`
      INSERT INTO "Counter" (key, next)
      VALUES ('barcode', COALESCE((SELECT MAX(substring(barcode from 3 for 10)::bigint) FROM "Product" WHERE barcode ~ '^20[0-9]{11}$'), 0) + 2)
      ON CONFLICT (key) DO UPDATE SET next = "Counter".next + 1
      RETURNING next - 1 AS n`;
    return Number(first[0].n);
  }

  /** Unit labels show the product's barcode; carton labels encode "CODE*units per carton". */
  async labels(who: AuthUser, dto: LabelsDto) {
    const role = roleOf(who);
    if (levelFor(role, who.employeeId, 'products') === 'none' && levelFor(role, who.employeeId, 'warehouse') === 'none') {
      throw DomainError.forbidden('You do not have access to this screen.');
    }
    const rows = await this.prisma.product.findMany({
      where: { id: { in: dto.productIds } },
      select: { id: true, name: true, code: true, barcode: true, unit: true, perCarton: true, price: true },
    });
    return rows.map((p) => {
      const code = (p.barcode || p.code || p.id).trim();
      if (dto.kind === 'carton') {
        if (!p.perCarton) return { productId: p.id, name: p.name, ok: false, message: 'Set "units per carton" on the product first.' };
        const n = p.perCarton.toNumber();
        return { productId: p.id, name: p.name, ok: true, text: cartonLabel(code, n), caption: `${p.name} · ${n} ${p.unit}` };
      }
      return { productId: p.id, name: p.name, ok: true, text: code, caption: `${p.name} · ${p.unit}`, price: p.price };
    });
  }
}
