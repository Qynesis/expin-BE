/**
 * The two statements nearly every change ends with (bump the books version, write the audit row)
 * are held back and sent as ONE statement just before COMMIT. On a far-away database every
 * statement is a full round trip (~270 ms from Dhaka to us-east-2), so this saves at least one
 * trip per change, more when a change writes several audit rows. It also holds the hot Company
 * row lock for the shortest possible time.
 *
 * Same result as before: both still happen inside the change's transaction, so they commit or
 * roll back with it. A transaction not opened by PrismaService.tx() has no pending list and the
 * helpers fall back to writing at once.
 */
import { Prisma } from '@prisma/client';
import type { Tx } from './prisma.service.js';

export interface PendingAudit {
  actorType: string;
  actorId: string | null;
  action: string;
  target: string;
  detail: unknown;
  ip: string;
  requestId: string;
}

interface Pending {
  bump: boolean;
  audits: PendingAudit[];
}

const pending = new WeakMap<object, Pending>();

export function openFinish(tx: Tx): void {
  pending.set(tx, { bump: false, audits: [] });
}

/** true = held for the end of the transaction; false = the caller must write it now. */
export function deferBump(tx: Tx): boolean {
  const p = pending.get(tx);
  if (!p) return false;
  p.bump = true;
  return true;
}

export function deferAudit(tx: Tx, row: PendingAudit): boolean {
  const p = pending.get(tx);
  if (!p) return false;
  p.audits.push(row);
  return true;
}

const BUMP = Prisma.sql`UPDATE "Company" SET "booksVersion" = "booksVersion" + 1, "updatedAt" = now() WHERE id = 1`;

/** The held statements as one SQL statement, or null when there is nothing to write. */
export function finishSql(p: Pending): Prisma.Sql | null {
  if (!p.audits.length) return p.bump ? BUMP : null;
  const insert = Prisma.sql`
    INSERT INTO "AuditLog" ("at", "actorType", "actorId", "action", "target", "detail", "ip", "requestId")
    SELECT clock_timestamp(), r."actorType", r."actorId", r.action, r.target, COALESCE(r.detail, '{}'::jsonb), r.ip, r."requestId"
    FROM jsonb_to_recordset(${JSON.stringify(p.audits)}::jsonb)
      AS r("actorType" text, "actorId" text, action text, target text, detail jsonb, ip text, "requestId" text)`;
  return p.bump ? Prisma.sql`WITH bump AS (${BUMP} RETURNING 1) ${insert}` : insert;
}

/** Called by PrismaService.tx() after the command's own work, inside the same transaction. */
export async function flushFinish(tx: Tx): Promise<void> {
  const p = pending.get(tx);
  pending.delete(tx);
  const sql = p && finishSql(p);
  if (sql) await tx.$executeRaw(sql);
}
