/**
 * Restore a backup (docs/backend 03 `replaceAll`, 08 §8.2–8.3): the books in a JSON file replace
 * every business record, in ONE transaction.
 *
 *   1. check the file is the app's books (isDb) and turn it into rows (books-import.ts)
 *   2. lock (one restore at a time), delete the business tables children-first, insert parents-first
 *      – one INSERT per table via jsonb_populate_recordset, so Postgres does the type work
 *   3. rebuild the books from the new rows inside the same transaction (books-sql + projection)
 *   4. reconcile against the file: counts, stock, dealer and supplier dues, receivables, payables,
 *      cash in and out, P&L for every month – money to the paisa, quantities to 0.001
 *   5. any difference, or a dry run → roll back and return the report; otherwise commit
 *
 * Kept as they are: sign-ins (users, sessions, roles), files, the audit log and integration keys.
 * Logins linked to an employee stay linked when that employee is in the backup.
 */
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import * as calc from '../../shared/domain/calc/index.js';
import { isDb, type Db } from '../../shared/domain/types.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { completeDb, fromDb, type ImportRows } from './books-import.js';
import { toDb } from './books-projection.js';
import { BOOK_TABLES, booksSql, type BookRows } from './books-sql.js';

/** Tables a restore replaces: every books table except the company row, sign-ins and counters, plus the stock ledger. */
const REPLACED = [...Object.keys(BOOK_TABLES).filter((t) => !['Company', 'User', 'Role', 'Counter'].includes(t)), 'StockMove'];
const CHUNK = 2000;

interface Column {
  name: string;
  /** what to use when a row leaves it out: the column default, now() for @updatedAt, else NULL */
  fallback: string | null;
}
export interface RestoreReport {
  ok: boolean;
  dryRun: boolean;
  rows: Record<string, number>;
  checks: number;
  differences: { check: string; backup: number; restored: number }[];
  ms: number;
}

class Rollback extends Error {
  constructor(readonly report: RestoreReport) {
    super('rollback');
  }
}

@Injectable()
export class BooksRestoreService {
  private readonly logger = new Logger('Restore');
  private plan?: Promise<{ order: string[]; columns: Map<string, Column[]> }>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async restore(who: AuthUser, input: unknown, dryRun: boolean, confirm = false): Promise<RestoreReport> {
    if (!isDb(input)) throw DomainError.badRequest('This file is not a backup of the books. Choose the .json file made by Backup.');
    const started = Date.now();
    const backup = completeDb(input);
    let prepared: ReturnType<typeof fromDb>;
    try {
      prepared = fromDb(backup);
    } catch (e) {
      throw DomainError.badRequest(`The backup could not be read: ${(e as Error).message}`);
    }
    const { rows, counters, company } = prepared;
    const { order, columns } = await this.tables();
    const counts = Object.fromEntries(REPLACED.map((t) => [t, rows[t]?.length ?? 0]));

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('books:restore'))`;
          const links = await tx.user.findMany({ where: { employeeId: { not: null } }, select: { id: true, employeeId: true } });

          // what the books hold now: for the shrink guard, and kept so this restore can be undone
          const [cur] = await tx.$queryRawUnsafe<{ books: BookRows }[]>(booksSql());
          const current = toDb(cur.books);
          const have = recordCount(current);
          const want = recordCount(backup);
          if (!dryRun && !confirm && have > 0 && (want === 0 || want < have / 2)) {
            throw new DomainError(
              409,
              want === 0
                ? `This backup has no records, so restoring it would empty the books (${have} records now). Nothing was changed.`
                : `This backup has ${want} records; the books have ${have}. Restoring it would remove more than half. Nothing was changed.`,
              { books: have, backup: want, confirmWith: 'confirm=replace' },
              'CONFIRM_REQUIRED',
            );
          }
          if (!dryRun) {
            const version = (await tx.company.findUnique({ where: { id: 1 }, select: { booksVersion: true } }))?.booksVersion ?? 0;
            const saved = JSON.parse(JSON.stringify(current)) as Prisma.InputJsonValue;
            await tx.booksDoc.upsert({ where: { id: 1 }, create: { id: 1, version, db: saved }, update: { version, db: saved } });
          }

          // one round trip: children first (table names come from the database's own catalogue, never a request)
          await tx.$executeRawUnsafe(`DO $$ BEGIN ${[...order].reverse().map((t) => `DELETE FROM "${t}";`).join(' ')} END $$`);
          for (const t of order) await this.insert(tx, t, columns.get(t)!, rows[t] ?? []);

          await tx.company.update({ where: { id: 1 }, data: { ...company, businessTypes: company.businessTypes as never, booksVersion: { increment: 1 } } });
          // numbers never go back: a restored counter only moves forward
          await tx.$executeRaw`
            INSERT INTO "Counter" (key, next) SELECT * FROM unnest(${Object.keys(counters)}::text[], ${Object.values(counters)}::int[])
            ON CONFLICT (key) DO UPDATE SET next = GREATEST("Counter".next, EXCLUDED.next)`;
          const kept = new Set((rows.Employee ?? []).map((e) => e.id as string));
          for (const l of links) if (kept.has(l.employeeId!)) await tx.user.update({ where: { id: l.id }, data: { employeeId: l.employeeId } });

          const [row] = await tx.$queryRawUnsafe<{ books: BookRows }[]>(booksSql());
          const report = reconcile(backup, toDb(row.books), prepared, counts, dryRun, started);
          if (dryRun || !report.ok) throw new Rollback(report);
          await this.audit.inTx(tx, who, { action: 'books.restored', target: 'books', detail: { rows: Object.values(counts).reduce((a, b) => a + b, 0), checks: report.checks } });
          report.ms = Date.now() - started;
          return report;
        },
        { timeout: 180_000, maxWait: 15_000 },
      );
    } catch (e) {
      if (e instanceof DomainError) throw e;
      if (e instanceof Rollback) {
        e.report.ms = Date.now() - started;
        if (!dryRun) throw new DomainError(422, 'The restore was stopped: the restored books did not match the backup. Nothing was changed.', { report: e.report });
        return e.report;
      }
      if (e instanceof Prisma.PrismaClientKnownRequestError || e instanceof Prisma.PrismaClientUnknownRequestError) {
        this.logger.warn({ err: e }, 'Restore refused by the database');
        throw new DomainError(422, `The backup does not fit the books: ${dbReason(e.message)}. Nothing was changed.`);
      }
      throw e;
    }
  }

  /** The copy of the books saved just before the last real restore. */
  async lastCopy() {
    const doc = await this.prisma.booksDoc.findUnique({ where: { id: 1 }, select: { version: true, updatedAt: true, db: true } });
    if (!doc) return { saved: false as const };
    return { saved: true as const, savedAt: doc.updatedAt, version: doc.version, records: recordCount(doc.db as unknown as Db) };
  }

  /** Put back the books as they were before the last restore. Undo is itself undoable: it saves the current books first. */
  async undo(who: AuthUser) {
    const doc = await this.prisma.booksDoc.findUnique({ where: { id: 1 }, select: { db: true } });
    if (!doc) throw DomainError.notFound('A copy from before a restore');
    return this.restore(who, doc.db, false, true);
  }

  /** INSERT … SELECT FROM jsonb_populate_recordset, in chunks; Postgres converts dates, numbers, enums and arrays. */
  private async insert(tx: Prisma.TransactionClient, table: string, cols: Column[], rows: Record<string, unknown>[]) {
    if (!rows.length) return;
    const names = cols.map((c) => `"${c.name}"`).join(', ');
    const values = cols.map((c) => (c.fallback ? `COALESCE(x."${c.name}", ${c.fallback})` : `x."${c.name}"`)).join(', ');
    const sql = `INSERT INTO "${table}" (${names}) SELECT ${values} FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb) x`;
    for (let i = 0; i < rows.length; i += CHUNK) await tx.$executeRawUnsafe(sql, JSON.stringify(rows.slice(i, i + CHUNK)));
  }

  /** Insert order (parents before children, from the database's own foreign keys) and each table's columns. Read once. */
  private tables() {
    this.plan ??= (async () => {
      const [fks, cols] = await Promise.all([
        this.prisma.$queryRaw<{ child: string; parent: string }[]>`
          SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c WHERE c.contype = 'f'`,
        this.prisma.$queryRaw<{ t: string; c: string; nullable: string; def: string | null }[]>`
          SELECT table_name AS t, column_name AS c, is_nullable AS nullable, column_default AS def
          FROM information_schema.columns WHERE table_schema = 'public' ORDER BY ordinal_position`,
      ]);
      const unq = (s: string) => s.replace(/^"|"$/g, '');
      const set = new Set(REPLACED);
      const deps = new Map(REPLACED.map((t) => [t, new Set<string>()]));
      for (const f of fks) if (set.has(unq(f.child)) && set.has(unq(f.parent)) && unq(f.child) !== unq(f.parent)) deps.get(unq(f.child))!.add(unq(f.parent));
      const order: string[] = [];
      const seen = new Set<string>();
      const visit = (t: string) => {
        if (seen.has(t)) return;
        seen.add(t);
        for (const p of deps.get(t)!) visit(p);
        order.push(t);
      };
      REPLACED.forEach(visit);
      const columns = new Map<string, Column[]>();
      for (const r of cols) {
        if (!set.has(r.t)) continue;
        const fallback = r.def ?? (r.nullable === 'NO' && r.c === 'updatedAt' ? 'now()' : null);
        (columns.get(r.t) ?? columns.set(r.t, []).get(r.t)!).push({ name: r.c, fallback });
      }
      return { order, columns };
    })().catch((e: unknown) => {
      this.plan = undefined;
      throw e;
    });
    return this.plan;
  }
}

/** Business records in a books object (master data and documents; not users, roles or settings). */
export function recordCount(db: Db): number {
  const keys = ['products', 'dealers', 'suppliers', 'factories', 'employees', 'invoices', 'deliveries', 'returns', 'collections', 'purchases', 'supplierPayments', 'factoryOrders', 'imports', 'expenses', 'advances', 'payroll', 'trips', 'vehicles', 'parcels', 'quotes', 'estimates', 'assets', 'investors', 'investorTxns', 'transfers', 'attendance'] as const;
  return keys.reduce((n, k) => n + (((db as unknown as Record<string, unknown[] | undefined>)[k])?.length ?? 0), 0);
}

/** The database's reason, without SQL text or values. */
function dbReason(msg: string): string {
  const m = /(violates [a-z -]+constraint "[^"]+"|invalid input value for enum [^:]+: "[^"]{0,40}"|null value in column "[^"]+"[^.\n]*)/.exec(msg);
  return m ? m[1] : 'a record has a value the database refuses';
}

/** 08 §8.3: compare the backup with the books rebuilt from the new rows. Must be all zeros. */
export function reconcile(before: Db, after: Db, prepared: ReturnType<typeof fromDb>, rows: Record<string, number>, dryRun: boolean, started: number): RestoreReport {
  const diffs: RestoreReport['differences'] = [];
  let checks = 0;
  const same = (check: string, a: number, b: number, tol = 0.01) => {
    checks++;
    if (Math.abs((a || 0) - (b || 0)) > tol) diffs.push({ check, backup: a, restored: b });
  };
  const map = idMapOf(prepared.rows);

  for (const k of ['products', 'dealers', 'suppliers', 'factories', 'invoices', 'deliveries', 'returns', 'collections', 'purchases', 'supplierPayments', 'factoryOrders', 'imports', 'expenses', 'employees', 'advances', 'payroll', 'trips', 'vehicles', 'parcels', 'quotes', 'estimates', 'assets', 'investors', 'investorTxns', 'transfers', 'attendance', 'leaveRequests', 'workReports'] as const) {
    same(`count of ${k}`, (before[k] as unknown[] | undefined)?.length ?? 0, (after[k] as unknown[] | undefined)?.length ?? 0, 0);
  }
  const find = <T extends { id: string }>(list: T[], id: string) => list.find((x) => x.id === (map.get(id) ?? id));
  for (const p of before.products) same(`stock of ${p.name}`, p.stock, find(after.products, p.id)?.stock ?? NaN, 0.001);
  for (const d of before.dealers) same(`due of dealer ${d.name}`, calc.dealerLedger(before, d.id).due, after.dealers.some((x) => x.id === (map.get(d.id) ?? d.id)) ? calc.dealerLedger(after, map.get(d.id) ?? d.id).due : NaN);
  for (const s of before.suppliers) same(`due of supplier ${s.name}`, calc.supplierLedger(before, s.id).due, after.suppliers.some((x) => x.id === (map.get(s.id) ?? s.id)) ? calc.supplierLedger(after, map.get(s.id) ?? s.id).due : NaN);
  same('receivables', calc.receivables(before).total, calc.receivables(after).total);
  same('payables', calc.payables(before).total, calc.payables(after).total);
  const cb = calc.cashEntries(before);
  const ca = calc.cashEntries(after);
  same('cash in', cb.reduce((s, e) => s + e.in, 0), ca.reduce((s, e) => s + e.in, 0));
  same('cash out', cb.reduce((s, e) => s + e.out, 0), ca.reduce((s, e) => s + e.out, 0));
  const months = new Set(before.invoices.map((i) => i.date.slice(0, 7)));
  for (const m of [...months].sort()) same(`net profit ${m}`, calc.profitAndLoss(before, m).net, calc.profitAndLoss(after, m).net);
  return { ok: diffs.length === 0, dryRun, rows, checks, differences: diffs.slice(0, 50), ms: Date.now() - started };
}

/** backup id → restored id, from the rows' legacyId (master data whose ids were not uuids). */
function idMapOf(rows: ImportRows): Map<string, string> {
  const m = new Map<string, string>();
  for (const list of Object.values(rows)) for (const r of list) if (typeof r.legacyId === 'string') m.set(r.legacyId, r.id as string);
  return m;
}
