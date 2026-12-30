import { DomainError } from '../../../common/errors/domain.error.js';
import { nextNo } from '../../../infra/prisma/counters.js';
import type { Tx } from '../../../infra/prisma/prisma.service.js';

export async function ensureNumberAvailable(tx: Tx, number: string, except?: string) {
  const [used] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Invoice" WHERE COALESCE(no, "requestedNo") = ${number}
    AND id IS DISTINCT FROM ${except ?? null}::uuid LIMIT 1`;
  if (used) throw DomainError.conflict('This invoice number is already used. Choose another or use automatic numbering.', { field: 'invoiceNo' }, 'DUPLICATE');
}

export async function automaticInvoiceNo(tx: Tx): Promise<string> {
  // nextNo holds the counter row until commit. Skip runs of reserved numbers
  // with indexed lookups in one query, even after a large import.
  const start = await nextNo(tx, 'inv');
  const [free] = await tx.$queryRaw<{ n: number; no: string }[]>`
    WITH RECURSIVE candidates(n, prefix) AS (
      SELECT ${start}::int, COALESCE((SELECT "invoicePrefix" FROM "Company" WHERE id = 1), '')
      UNION ALL
      SELECT c.n + 1, c.prefix FROM candidates c
      JOIN "Invoice" i ON COALESCE(i.no, i."requestedNo") = c.prefix || c.n::text
    )
    SELECT n, prefix || n::text AS no FROM candidates ORDER BY n DESC LIMIT 1`;
  if (free.n !== start) await tx.counter.update({ where: { key: 'inv' }, data: { next: free.n + 1 } });
  return free.no;
}
