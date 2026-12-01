/**
 * Cashbook, accounts and transfers (docs 04 §4.10, §4.13), tax and VAT, update notes (§4.15).
 * The cashbook reads v_cash_entries: every movement of money derived from the records, so it can
 * never disagree with the other screens.
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type ChangeArea } from '@prisma/client';
import { requireAdmin, requireLevel, seesCost } from '../../../common/access.js';
import { todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { accountOf, dayRange, pastDay, type Account } from '../../../common/ledger.js';
import { d, round2 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type { CashRangeQueryDto, ChangeNoteDto, CostChangeDto, CountryDto, OpeningDto, TaxPaymentDto, TaxRateDto, TaxSettingsDto, TransferDto } from '../dto/finance.dto.js';

interface CashRow { date: Date; at: Date; details: string; head: string; in: Prisma.Decimal; out: Prisma.Decimal; method: string; target: string | null; refId: string }
const ACCOUNTS: Account[] = ['Cash', 'Bank', 'bKash', 'Nagad', 'Rocket', 'Other'];

@Injectable()
export class MoneyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async done(tx: Tx, who: AuthUser, action: string, target: string, detail?: Record<string, unknown>) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target, detail });
  }

  // ================================================================ cashbook
  /** One day: opening (opening cash + everything before), each line with a running balance, closing. */
  async day(who: AuthUser, date = todayISO()) {
    requireLevel(who, 'cashbook', 'view');
    const t = toDbDate(date);
    const [co, [before], rows] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: 1 }, select: { openingCash: true } }),
      this.prisma.$queryRaw<{ net: Prisma.Decimal }[]>`SELECT COALESCE(SUM("in" - "out"), 0) AS net FROM v_cash_entries WHERE date < ${t}`,
      this.prisma.$queryRaw<CashRow[]>`SELECT * FROM v_cash_entries WHERE date = ${t} ORDER BY at, details`,
    ]);
    const opening = d(co?.openingCash ?? 0).plus(before.net);
    let bal = opening;
    const entries = rows.map((r) => ({ ...r, account: accountOf(r.method), balance: (bal = bal.plus(r.in).minus(r.out)) }));
    const cin = rows.reduce((a, r) => a.plus(r.in), d(0));
    const cout = rows.reduce((a, r) => a.plus(r.out), d(0));
    return { date, opening, in: cin, out: cout, closing: opening.plus(cin).minus(cout), entries };
  }

  /** Lines between two dates (paged, newest first) with totals per head. */
  async entries(who: AuthUser, q: CashRangeQueryDto) {
    requireLevel(who, 'cashbook', 'view');
    const from = toDbDate(q.from ?? `${todayISO().slice(0, 7)}-01`);
    const to = toDbDate(q.to ?? todayISO());
    if (from > to) throw DomainError.badRequest('"From" must be on or before "To".');
    const head = q.head ? Prisma.sql`AND head = ${q.head}` : Prisma.empty;
    const all = await this.prisma.$queryRaw<CashRow[]>`SELECT * FROM v_cash_entries WHERE date BETWEEN ${from} AND ${to} ${head} ORDER BY date DESC, at DESC`;
    const rows = q.account ? all.filter((r) => accountOf(r.method) === q.account) : all;
    const heads = new Map<string, { head: string; in: Prisma.Decimal; out: Prisma.Decimal }>();
    for (const r of rows) {
      const h = heads.get(r.head) ?? { head: r.head, in: d(0), out: d(0) };
      h.in = h.in.plus(r.in);
      h.out = h.out.plus(r.out);
      heads.set(r.head, h);
    }
    const start = (q.page - 1) * q.size;
    return {
      ...toPage(rows.slice(start, start + q.size).map((r) => ({ ...r, account: accountOf(r.method) })), rows.length, q),
      totals: { in: rows.reduce((a, r) => a.plus(r.in), d(0)), out: rows.reduce((a, r) => a.plus(r.out), d(0)) },
      byHead: [...heads.values()].sort((a, b) => b.out.plus(b.in).comparedTo(a.out.plus(a.in))),
    };
  }

  /** Balance of each account at the end of a day; opening money not given to an account is cash in hand. */
  async accounts(who: AuthUser, date = todayISO()) {
    requireLevel(who, 'cashbook', 'view');
    const t = toDbDate(date);
    const [co, byMethod, transfers] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: 1 }, select: { openingCash: true, openingAccounts: true } }),
      this.prisma.$queryRaw<{ method: string; in: Prisma.Decimal; out: Prisma.Decimal; dayIn: Prisma.Decimal; dayOut: Prisma.Decimal }[]>`
        SELECT method, SUM("in") AS in, SUM("out") AS out,
               COALESCE(SUM("in") FILTER (WHERE date = ${t}), 0) AS "dayIn", COALESCE(SUM("out") FILTER (WHERE date = ${t}), 0) AS "dayOut"
        FROM v_cash_entries WHERE date <= ${t} GROUP BY method`,
      this.prisma.accountTransfer.findMany({ where: { date: { lte: t } }, select: { from: true, to: true, amount: true, date: true } }),
    ]);
    // "In this day" / "Out this day" per account, next to the running balance
    const rows = new Map(ACCOUNTS.map((a) => [a, { account: a, opening: d(0), in: d(0), out: d(0), dayIn: d(0), dayOut: d(0), balance: d(0) }]));
    const opening = (co?.openingAccounts ?? {}) as Record<string, number>;
    let others = d(0);
    for (const [k, v] of Object.entries(opening)) {
      const r = rows.get(accountOf(k))!;
      r.opening = r.opening.plus(v);
      others = others.plus(v);
    }
    rows.get('Cash')!.opening = rows.get('Cash')!.opening.plus(d(co?.openingCash ?? 0).minus(others));
    for (const m of byMethod) {
      const r = rows.get(accountOf(m.method))!;
      r.in = r.in.plus(m.in);
      r.out = r.out.plus(m.out);
      r.dayIn = r.dayIn.plus(m.dayIn);
      r.dayOut = r.dayOut.plus(m.dayOut);
    }
    for (const t2 of transfers) {
      rows.get(accountOf(t2.from))!.out = rows.get(accountOf(t2.from))!.out.plus(t2.amount);
      rows.get(accountOf(t2.to))!.in = rows.get(accountOf(t2.to))!.in.plus(t2.amount);
      if (t2.date.getTime() === t.getTime()) {
        rows.get(accountOf(t2.from))!.dayOut = rows.get(accountOf(t2.from))!.dayOut.plus(t2.amount);
        rows.get(accountOf(t2.to))!.dayIn = rows.get(accountOf(t2.to))!.dayIn.plus(t2.amount);
      }
    }
    const list = [...rows.values()].map((r) => ({ ...r, balance: r.opening.plus(r.in).minus(r.out) })).filter((r) => r.account !== 'Other' || !r.balance.isZero());
    return { date, accounts: list, total: list.reduce((a, r) => a.plus(r.balance), d(0)) };
  }

  /** Money in each account on the day the books start; the total is the opening cash. */
  setOpening(who: AuthUser, dto: OpeningDto) {
    requireAdmin(who);
    const others = Object.fromEntries(Object.entries(dto).filter(([k, v]) => k !== 'Cash' && v !== 0).map(([k, v]) => [k, round2(v).toNumber()]));
    const total = round2(Object.values(others).reduce((a, b) => a + b, dto.Cash ?? 0));
    return this.prisma.tx(async (tx) => {
      await tx.company.update({ where: { id: 1 }, data: { openingCash: total, openingAccounts: others } });
      await this.done(tx, who, 'cashbook.opening_set', 'company:1', { total: total.toString() });
      return { openingCash: total, openingAccounts: others };
    });
  }

  async transfers(who: AuthUser, q: { page: number; size: number; from?: string; to?: string }) {
    requireLevel(who, 'cashbook', 'view');
    const where: Prisma.AccountTransferWhereInput = dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {};
    const [rows, total] = await Promise.all([this.prisma.accountTransfer.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q) }), this.prisma.accountTransfer.count({ where })]);
    return toPage(rows, total, q);
  }

  /** Between two of our accounts; never changes the total. */
  addTransfer(who: AuthUser, dto: TransferDto) {
    requireLevel(who, 'cashbook', 'edit');
    if (accountOf(dto.from) === accountOf(dto.to)) throw DomainError.badRequest('Choose two different accounts.');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const t = await tx.accountTransfer.create({ data: { date, from: dto.from, to: dto.to, amount: round2(dto.amount), note: dto.note, attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined } });
      await this.done(tx, who, 'cashbook.transfer', `transfer:${t.id}`);
      return t;
    });
  }

  removeTransfer(who: AuthUser, id: string) {
    requireLevel(who, 'cashbook', 'edit');
    return this.prisma.tx(async (tx) => {
      const n = await tx.accountTransfer.deleteMany({ where: { id } });
      if (!n.count) throw DomainError.notFound('That transfer');
      await this.done(tx, who, 'cashbook.transfer_removed', `transfer:${id}`);
      return { ok: true as const };
    });
  }

  // ================================================================ tax and VAT
  private async note(tx: Tx, who: AuthUser, n: { area: ChangeArea; subject: string; from?: string | null; to?: string | null; note: string; effective?: string | null; date?: string }) {
    return tx.changeNote.create({ data: { date: toDbDate(n.date ?? todayISO()), area: n.area, subject: n.subject, from: n.from ?? null, to: n.to ?? null, note: n.note, by: who.name, effective: n.effective ? toDbDate(n.effective) : null } });
  }

  async taxSetup(who: AuthUser) {
    requireLevel(who, ['accounts', 'sell'], 'view');
    const [co, rates] = await Promise.all([this.prisma.company.findUnique({ where: { id: 1 }, select: { taxSettings: true } }), this.prisma.taxRate.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] })]);
    return { settings: co?.taxSettings ?? null, rates };
  }

  /** A rate change needs a note; every change is kept, so old bills and reports can be explained. */
  saveRate(who: AuthUser, dto: TaxRateDto, id?: string) {
    requireLevel(who, 'accounts', 'edit');
    const r = dto.rate;
    const area: ChangeArea = r.kind === 'income' || r.kind === 'withholding' ? 'tax' : 'vat';
    return this.prisma.tx(async (tx) => {
      if (id) {
        const cur = await tx.taxRate.findUnique({ where: { id } });
        if (!cur) throw DomainError.notFound('That rate');
        const changed = !cur.rate.equals(r.rate) || cur.active !== r.active || cur.name !== r.name || cur.appliesTo !== r.appliesTo || cur.kind !== r.kind;
        if (changed && !dto.note) throw DomainError.badRequest('Write a short note on why the rate changed (for example the NBR order or budget).');
        if (changed) await this.note(tx, who, { area, subject: cur.name === r.name ? r.name : `${cur.name} → ${r.name}`, from: `${cur.rate.toNumber()}%${cur.active ? '' : ' (off)'}`, to: `${r.rate}%${r.active ? '' : ' (off)'}`, note: dto.note, effective: dto.effective });
        const rate = await tx.taxRate.update({ where: { id }, data: { ...r, rate: d(r.rate), note: dto.note || cur.note } });
        await this.done(tx, who, 'tax.rate_updated', `taxRate:${id}`);
        return rate;
      }
      const rate = await tx.taxRate.create({ data: { ...r, rate: d(r.rate), note: dto.note } });
      await this.note(tx, who, { area, subject: `New rate: ${r.name}`, to: `${r.rate}%`, note: dto.note || 'Added', effective: dto.effective });
      await this.done(tx, who, 'tax.rate_created', `taxRate:${rate.id}`);
      return rate;
    });
  }

  saveSettings(who: AuthUser, dto: TaxSettingsDto) {
    requireLevel(who, 'accounts', 'edit');
    return this.prisma.tx(async (tx) => {
      const co = await tx.company.findUnique({ where: { id: 1 }, select: { taxSettings: true } });
      const settings = { ...((co?.taxSettings ?? {}) as Record<string, unknown>), ...dto };
      await tx.company.update({ where: { id: 1 }, data: { taxSettings: settings as Prisma.InputJsonValue } });
      await this.done(tx, who, 'tax.settings_saved', 'company:1');
      return settings;
    });
  }

  /** Country and currency (admin): decides the customs regime and money format; always leaves a note. */
  setCountry(who: AuthUser, dto: CountryDto) {
    requireAdmin(who);
    return this.prisma.tx(async (tx) => {
      const co = await tx.company.findUnique({ where: { id: 1 }, select: { taxSettings: true } });
      const before = (co?.taxSettings ?? {}) as { country?: string; currency?: { code?: string } };
      const settings = { ...before, country: dto.country, currency: dto.currency };
      await tx.company.update({ where: { id: 1 }, data: { taxSettings: settings as Prisma.InputJsonValue } });
      if (before.country !== dto.country || before.currency?.code !== dto.currency.code) {
        await this.note(tx, who, { area: 'currency', subject: 'Country and currency', from: `${before.country ?? 'BD'}, ${before.currency?.code ?? 'BDT'}`, to: `${dto.country}, ${dto.currency.code}`, note: dto.note || 'Changed in Accounts → Tax and VAT' });
      }
      await this.done(tx, who, 'company.country_set', 'company:1');
      return settings;
    });
  }

  async taxPayments(who: AuthUser, q: { page: number; size: number; from?: string; to?: string; kind?: string }) {
    requireLevel(who, ['accounts', 'cashbook'], 'view');
    const where: Prisma.TaxPaymentWhereInput = { ...(q.kind ? { kind: q.kind as Prisma.EnumTaxKindFilter['equals'] } : {}), ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}) };
    const [rows, total] = await Promise.all([this.prisma.taxPayment.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q) }), this.prisma.taxPayment.count({ where })]);
    return toPage(rows, total, q);
  }

  payTax(who: AuthUser, dto: TaxPaymentDto) {
    requireLevel(who, ['accounts', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const p = await tx.taxPayment.create({ data: { ...dto, date, amount: round2(dto.amount), attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined } });
      await this.done(tx, who, 'tax.paid', `taxPayment:${p.id}`, { kind: dto.kind, period: dto.period });
      return p;
    });
  }

  removeTaxPayment(who: AuthUser, id: string) {
    requireLevel(who, 'accounts', 'edit');
    return this.prisma.tx(async (tx) => {
      const n = await tx.taxPayment.deleteMany({ where: { id } });
      if (!n.count) throw DomainError.notFound('That tax payment');
      await this.done(tx, who, 'tax.payment_removed', `taxPayment:${id}`);
      return { ok: true as const };
    });
  }

  /**
   * VAT report (taxReport): output on final real bills, input on purchases and at import (VAT/AT),
   * advance tax (AIT and withholding), paid; balance carried up to the end date.
   */
  async vatReport(who: AuthUser, from: string, to: string) {
    requireLevel(who, 'accounts', 'view');
    if (from > to) throw DomainError.badRequest('"From" must be on or before "To".');
    const [f, t] = [toDbDate(from), toDbDate(to)];
    const period = async (a: Date | null, b: Date) => {
      const range = a ? Prisma.sql`BETWEEN ${a} AND ${b}` : Prisma.sql`<= ${b}`;
      const [[out], [inPur], [inImp], [adv], [paid]] = await Promise.all([
        this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(x.amount), 0) AS v FROM "InvoiceTax" x JOIN "Invoice" i ON i.id = x."invoiceId" WHERE i.status = 'final' AND NOT i.sample AND x.kind NOT IN ('withholding', 'income') AND i.date ${range}`,
        this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(tax), 0) AS v FROM "Purchase" WHERE date ${range}`,
        this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(amount), 0) AS v FROM "ShipmentCost" WHERE recoverable AND (type ILIKE '%VAT%' OR type ILIKE '%(AT)%' OR type ILIKE 'Advance tax%') AND date ${range}`,
        this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(amount), 0) AS v FROM "ShipmentCost" WHERE recoverable AND (type ILIKE '%AIT%' OR type ILIKE 'Advance income tax%') AND date ${range}`,
        this.prisma.$queryRaw<{ v: Prisma.Decimal }[]>`SELECT COALESCE(SUM(amount), 0) AS v FROM "TaxPayment" WHERE date ${range}`,
      ]);
      return { output: out.v, input: d(inPur.v).plus(inImp.v), advanceTax: adv.v, paid: paid.v };
    };
    const [p, all] = await Promise.all([period(f, t), period(null, t)]);
    // positive = owed to the government; negative = carried forward
    return { from, to, ...p, balance: d(all.output).minus(all.input).minus(all.paid) };
  }

  // ================================================================ update notes and costs
  async notes(who: AuthUser, q: { page: number; size: number; from?: string; to?: string; area?: string }) {
    requireLevel(who, ['accounts', 'products'], 'view');
    const where: Prisma.ChangeNoteWhereInput = { ...(q.area ? { area: q.area as ChangeArea } : {}), ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}) };
    const [rows, total] = await Promise.all([this.prisma.changeNote.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q) }), this.prisma.changeNote.count({ where })]);
    // cost notes reveal buying prices
    return toPage(seesCost(who) ? rows : rows.map((r) => (r.area === 'costing' ? { ...r, from: null, to: null } : r)), total, q);
  }

  addNote(who: AuthUser, dto: ChangeNoteDto) {
    requireLevel(who, 'accounts', 'edit');
    return this.prisma.tx(async (tx) => {
      const row = await this.note(tx, who, dto);
      await this.done(tx, who, 'note.added', 'changeNote');
      return row; // the created note, with its id (like every create route)
    });
  }

  removeNote(who: AuthUser, id: string) {
    requireLevel(who, 'accounts', 'edit');
    return this.prisma.tx(async (tx) => {
      const n = await tx.changeNote.deleteMany({ where: { id } });
      if (!n.count) throw DomainError.notFound('That note');
      await this.done(tx, who, 'note.removed', `changeNote:${id}`);
      return { ok: true as const };
    });
  }

  /** A new cost per unit with the reason (updateCost). */
  updateCost(who: AuthUser, dto: CostChangeDto) {
    requireLevel(who, ['accounts', 'products'], 'edit');
    if (!seesCost(who)) throw DomainError.forbidden('Your role cannot change costs.');
    return this.prisma.tx(async (tx) => {
      const p = await tx.product.findUnique({ where: { id: dto.productId }, select: { name: true, unit: true, cost: true } });
      if (!p) throw DomainError.notFound('That product');
      if (p.cost.equals(dto.cost)) throw DomainError.badRequest('That is already the cost.');
      await tx.product.update({ where: { id: dto.productId }, data: { cost: round2(dto.cost) } });
      await this.note(tx, who, { area: 'costing', subject: `${p.name}: cost per ${p.unit}`, from: p.cost.toString(), to: String(dto.cost), note: dto.note, date: dto.date });
      await this.done(tx, who, 'product.cost_updated', `product:${dto.productId}`);
      return { ok: true as const };
    });
  }
}
