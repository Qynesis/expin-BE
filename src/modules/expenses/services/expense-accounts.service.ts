import { Injectable } from '@nestjs/common';
import type { ExpenseAccount, ExpenseEntry, Prisma } from '@prisma/client';
import { fromDbDate, todayISO, toDbDate, type ISODate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AttachmentsService } from '../../files/services/attachments.service.js';
import { accountCalc, type AccountCalc, type EntryInput, type ExpenseFrequency } from '../domain/expense-calc.js';
import type { ExpenseAccountDto, ExpenseEntryDto } from '../dto/expenses.dto.js';

/** The entry columns the calculation and the one-click views read (no receipts list). */
export const ENTRY_FOR_CALC = {
  id: true, accountId: true, date: true, kind: true, period: true, amount: true, method: true, note: true, createdAt: true,
} satisfies Prisma.ExpenseEntrySelect;
export type CalcEntry = Pick<ExpenseEntry, keyof typeof ENTRY_FOR_CALC>;

const toEntryInput = (e: CalcEntry): EntryInput => ({
  id: e.id, date: fromDbDate(e.date), kind: e.kind, period: e.period, amount: e.amount.toNumber(), note: e.note, at: e.createdAt.getTime(),
});

/** Regular charges only count once their day has come (docs 04 §4.16). */
export const capToToday = (to: ISODate | undefined): ISODate => {
  const today = todayISO();
  return to && to < today ? to : today;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Regular expenses – a separate account ("আলাদা হিসাব") for rent, electricity, a guard's wage:
 * charges build up every day/week/month/year (or by bills), and payments go against the account
 * in any number of parts, early or late. Balance > 0 is due (বকেয়া), < 0 is paid ahead (অগ্রিম).
 */
@Injectable()
export class ExpenseAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
  ) {}

  /** The calculation for one account from database rows (also used by the one-click views). */
  calc(a: ExpenseAccount, allEntries: CalcEntry[], upTo: ISODate): AccountCalc {
    return accountCalc(
      { start: fromDbDate(a.start), end: a.end ? fromDbDate(a.end) : null, frequency: a.frequency as ExpenseFrequency, amount: a.amount.toNumber() },
      allEntries.filter((e) => e.accountId === a.id).map(toEntryInput),
      upTo,
    );
  }

  /**
   * Every account and the entries the calculation needs, up to `upTo`. Only the columns the
   * calculation reads are loaded – not receipts lists or notes – so big histories stay light.
   */
  async loadAll(where: Prisma.ExpenseAccountWhereInput = {}, upTo?: ISODate) {
    const accounts = await this.prisma.expenseAccount.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    const entries = accounts.length
      ? await this.prisma.expenseEntry.findMany({
          where: { accountId: { in: accounts.map((a) => a.id) }, ...(upTo ? { date: { lte: toDbDate(upTo) } } : {}) },
          select: ENTRY_FOR_CALC,
          orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        })
      : [];
    return { accounts, entries };
  }

  private async find(id: string) {
    const a = await this.prisma.expenseAccount.findUnique({ where: { id } });
    if (!a) throw DomainError.notFound('That expense account');
    return a;
  }

  /** Every account with its balance today, plus total due and total paid ahead. */
  async list() {
    const today = todayISO();
    const { accounts, entries } = await this.loadAll({}, today);
    const rows = accounts.map((a) => {
      const c = this.calc(a, entries, today);
      return { ...a, charged: c.charged, paid: c.paid, adjusted: c.adjusted, balance: c.balance, status: c.status, current: c.current };
    });
    return {
      accounts: rows,
      totals: {
        due: round2(rows.filter((r) => r.balance > 0).reduce((s, r) => s + r.balance, 0)),
        advance: round2(rows.filter((r) => r.balance < 0).reduce((s, r) => s - r.balance, 0)),
      },
    };
  }

  /** One account's statement: every charge, payment and correction, and the balance. */
  async statement(id: string, upTo?: ISODate) {
    const account = await this.find(id);
    const entries = await this.prisma.expenseEntry.findMany({ where: { accountId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    return { account, ...this.calc(account, entries, capToToday(upTo)), entries };
  }

  create(who: AuthUser, dto: ExpenseAccountDto) {
    return this.prisma.tx(async (tx) => {
      const a = await tx.expenseAccount.create({
        data: {
          name: dto.name, head: dto.head, party: dto.party, phone: dto.phone, frequency: dto.frequency, amount: d(dto.amount),
          start: toDbDate(dto.start), end: dto.end ? toDbDate(dto.end) : null, note: dto.note, active: dto.active,
        },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'expenseAccount.created', target: `expenseAccount:${a.id}` });
      return a;
    });
  }

  update(who: AuthUser, id: string, dto: ExpenseAccountDto) {
    return this.prisma.tx(async (tx) => {
      const cur = await tx.expenseAccount.findUnique({ where: { id } });
      if (!cur) throw DomainError.notFound('That expense account');
      const a = await tx.expenseAccount.update({
        where: { id },
        data: {
          name: dto.name, head: dto.head, party: dto.party, phone: dto.phone, frequency: dto.frequency, amount: d(dto.amount),
          start: toDbDate(dto.start), end: dto.end ? toDbDate(dto.end) : null, note: dto.note, active: dto.active,
        },
      });
      if (!cur.amount.equals(a.amount) || cur.frequency !== a.frequency) {
        // docs 04 §4.15: a change of the regular amount always leaves an update note
        await tx.changeNote.create({
          data: {
            date: toDbDate(todayISO()), area: 'expense', subject: `${a.name}: regular amount`,
            from: `${cur.amount.toString()} ${cur.frequency}`, to: `${a.amount.toString()} ${a.frequency}`, note: 'Changed on the expense account', by: who.name,
          },
        });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'expenseAccount.updated', target: `expenseAccount:${id}` });
      return a;
    });
  }

  /** A bill for a period, a payment (whole or in parts), or a correction – with receipts. */
  addEntry(who: AuthUser, dto: ExpenseEntryDto) {
    if (dto.date > todayISO()) throw DomainError.badRequest('The date cannot be in the future.');
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ExpenseAccount" WHERE id = ${dto.accountId}::uuid FOR UPDATE`;
      if (!(await tx.expenseAccount.findUnique({ where: { id: dto.accountId }, select: { id: true } }))) throw DomainError.notFound('That expense account');
      if (dto.kind === 'bill' && (await tx.expenseEntry.findFirst({ where: { accountId: dto.accountId, kind: 'bill', period: dto.period } }))) {
        throw DomainError.conflict('There is already a bill for that period. Remove it first to enter a new one.');
      }
      const files = await this.attachments.refsFor(tx, dto.attachments);
      const e = await tx.expenseEntry.create({
        data: {
          accountId: dto.accountId, date: toDbDate(dto.date), kind: dto.kind, period: dto.kind === 'bill' ? (dto.period ?? null) : null,
          amount: d(dto.amount), method: dto.method, note: dto.note, attachments: files as unknown as Prisma.InputJsonValue,
        },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: `expenseEntry.${dto.kind}`, target: `expenseAccount:${dto.accountId}`, detail: { entry: e.id, amount: dto.amount } });
      return e;
    });
  }

  removeEntry(who: AuthUser, id: string) {
    return this.prisma.tx(async (tx) => {
      const e = await tx.expenseEntry.findUnique({ where: { id } });
      if (!e) throw DomainError.notFound('That entry');
      await tx.expenseEntry.delete({ where: { id } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'expenseEntry.removed', target: `expenseAccount:${e.accountId}`, detail: { entry: id, kind: e.kind, amount: e.amount.toString() } });
      return { ok: true };
    });
  }
}
