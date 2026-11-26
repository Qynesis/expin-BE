import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { isDecimal } from '../../common/money.js';

/**
 * One response shape for the whole API (docs 03 §3.4):
 *   Prisma Decimal → number      (money and quantities)
 *   @db.Date (00:00 UTC) → 'YYYY-MM-DD'; other dates → ISO timestamp
 *   BigInt → string              (AuditLog ids)
 * Done once here so no controller can forget it.
 */
export function toApi(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 32) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value;
  if (isDecimal(value)) return value.toNumber();
  if (Array.isArray(value)) return value.map((v) => toApi(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = toApi(v, depth + 1);
  return out;
}

@Injectable()
export class SerializeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((body) => toApi(body)));
  }
}
