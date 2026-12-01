/**
 * Fixed assets (docs 04 §4.11) and investors with profit sharing (§4.12).
 *
 *   asset         FA-<year>-00001; once depreciation is booked, date/cost/scrap/method/life/rate are
 *                 locked and it cannot be deleted (dispose instead)
 *   run month     books every active asset bought by then, with value left, not booked yet that month
 *   dispose       not before purchase, not with depreciation booked after the month; gain = price − book value
 *   investors     capital = invest + reinvest − withdraw; ownership = capital ÷ total of active investors;
 *                 pool = Σ monthly net profit − already distributed; PD-n split by ownership (rounding to
 *                 the biggest share); waiting = shares − payouts − reinvested
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireLevel, seesProfit } from '../../../common/access.js';
import { addMonths, fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { docNo, pastDay } from '../../../common/ledger.js';
import { d, round2 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { monthlyDepreciation, splitShares } from '../domain/finance-calc.js';
import type { AssetDto, DepreciationDto, DisposeDto, DistributeDto, InvestorDto, InvestorMoneyDto } from '../dto/finance.dto.js';
import { BooksService } from '../../books/books.service.js';
import { ReportsService } from './reports.service.js';

const n = (x: Prisma.Decimal | number | null | undefined) => Number(x ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

@Injectable()
export class CapitalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly reports: ReportsService,
    private readonly books: BooksService,
  ) {}

  private async done(tx: Tx, who: AuthUser, action: string, target: string, detail?: Record<string, unknown>) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target, detail });
  }

  // ================================================================ fixed assets
  private calc<T extends { cost: Prisma.Decimal; salvage: Prisma.Decimal; method: 'straight' | 'declining' | 'none'; lifeMonths: number; rate: Prisma.Decimal; status: string; disposalAmount: Prisma.Decimal | null; depreciation: { month: string; amount: Prisma.Decimal }[] }>(a: T) {
    const accumulated = r2(a.depreciation.reduce((s, x) => s + n(x.amount), 0));
    const nbv = r2(n(a.cost) - accumulated);
    const terms = { cost: n(a.cost), salvage: n(a.salvage), method: a.method, lifeMonths: a.lifeMonths, rate: n(a.rate) };
    const monthly = a.status === 'active' ? monthlyDepreciation(terms, nbv) : 0;
    const months = [...a.depreciation].map((x) => x.month).sort();
    return {
      accumulated, nbv, monthly, months: a.depreciation.length, lastMonth: months[months.length - 1] ?? null,
      fullyDepreciated: a.method !== 'none' && nbv <= n(a.salvage) + 0.005,
      gain: a.status === 'disposed' ? r2(n(a.disposalAmount) - nbv) : null,
    };
  }

  async assets(who: AuthUser, q: { page: number; size: number; q?: string; status?: 'active' | 'disposed'; category?: string }) {
    requireLevel(who, ['fixed-assets', 'accounts'], 'view');
    const where: Prisma.FixedAssetWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { no: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total, all] = await Promise.all([
      this.prisma.fixedAsset.findMany({ where, orderBy: [{ date: 'desc' }, { no: 'desc' }], ...skipTake(q), include: { depreciation: { orderBy: { month: 'asc' } } } }),
      this.prisma.fixedAsset.count({ where }),
      this.prisma.fixedAsset.findMany({ include: { depreciation: { select: { month: true, amount: true } } } }),
    ]);
    const sums = all.map((a) => ({ a, c: this.calc(a) }));
    return {
      ...toPage(rows.map((a) => ({ ...a, calc: this.calc(a) })), total, q),
      summary: {
        count: all.length, active: all.filter((a) => a.status === 'active').length,
        cost: r2(sums.reduce((s, x) => s + n(x.a.cost), 0)), accumulated: r2(sums.reduce((s, x) => s + x.c.accumulated, 0)),
        nbv: r2(sums.filter((x) => x.a.status === 'active').reduce((s, x) => s + x.c.nbv, 0)), monthly: r2(sums.reduce((s, x) => s + x.c.monthly, 0)),
      },
    };
  }

  saveAsset(who: AuthUser, dto: AssetDto, id?: string) {
    requireLevel(who, 'fixed-assets', 'edit');
    const date = pastDay(dto.date, 'The purchase date');
    return this.prisma.tx(async (tx) => {
      const data = { ...dto, date, cost: round2(dto.cost), salvage: round2(dto.salvage), rate: d(dto.rate) };
      if (id) {
        const cur = await tx.fixedAsset.findUnique({ where: { id }, include: { depreciation: { select: { id: true } } } });
        if (!cur) throw DomainError.notFound('That asset');
        if (cur.status === 'disposed') throw DomainError.badRequest('A disposed asset cannot change.');
        // once depreciation is booked the figures it was worked out from are locked
        const locked = cur.depreciation.length > 0 && (fromDbDate(cur.date) !== dto.date || !cur.cost.equals(dto.cost) || !cur.salvage.equals(dto.salvage) || cur.method !== dto.method || cur.lifeMonths !== dto.lifeMonths || !cur.rate.equals(dto.rate));
        if (locked) throw DomainError.badRequest('Depreciation is booked for this asset; its date, cost, scrap value, method, life and rate can no longer change. Undo the depreciation first.');
        const a = await tx.fixedAsset.update({ where: { id }, data });
        await this.done(tx, who, 'asset.updated', `asset:${id}`);
        return a;
      }
      const no = `FA-${dto.date.slice(0, 4)}-${String(await nextNo(tx, 'fa')).padStart(5, '0')}`;
      const a = await tx.fixedAsset.create({ data: { ...data, no } });
      await this.done(tx, who, 'asset.created', `asset:${a.id}`, { no });
      return a;
    });
  }

  removeAsset(who: AuthUser, id: string) {
    requireLevel(who, 'fixed-assets', 'edit');
    return this.prisma.tx(async (tx) => {
      const a = await tx.fixedAsset.findUnique({ where: { id }, include: { _count: { select: { depreciation: true } } } });
      if (!a) throw DomainError.notFound('That asset');
      if (a._count.depreciation) throw DomainError.badRequest('Depreciation is booked for this asset; dispose of it instead of deleting it.');
      await tx.fixedAsset.delete({ where: { id } });
      await this.done(tx, who, 'asset.removed', `asset:${id}`);
      return { ok: true as const };
    });
  }

  /** Book a month for every asset due (or one asset). */
  runDepreciation(who: AuthUser, dto: DepreciationDto) {
    requireLevel(who, 'fixed-assets', 'edit');
    if (dto.month > todayISO().slice(0, 7)) throw DomainError.badRequest('That month has not come yet.');
    return this.prisma.tx(async (tx) => {
      const list = await tx.fixedAsset.findMany({
        where: { status: 'active', method: { not: 'none' }, date: { lte: toDbDate(`${addMonths(dto.month, 1)}-01`) }, ...(dto.assetId ? { id: dto.assetId } : {}) },
        include: { depreciation: { select: { month: true, amount: true } } },
      });
      const due = list
        .filter((a) => fromDbDate(a.date).slice(0, 7) <= dto.month && !a.depreciation.some((x) => x.month === dto.month))
        .map((a) => ({ a, amount: this.calc(a).monthly }))
        .filter((x) => x.amount > 0);
      if (!due.length) throw DomainError.badRequest('Nothing to depreciate for that month.');
      const day = toDbDate(`${dto.month}-01`);
      await tx.assetDepreciation.createMany({ data: due.map((x) => ({ assetId: x.a.id, month: dto.month, date: day, amount: d(x.amount) })) });
      const total = r2(due.reduce((s, x) => s + x.amount, 0));
      await this.done(tx, who, 'asset.depreciation_run', `month:${dto.month}`, { assets: due.length, total });
      return { month: dto.month, assets: due.length, total };
    });
  }

  undoDepreciation(who: AuthUser, dto: DepreciationDto) {
    requireLevel(who, 'fixed-assets', 'edit');
    return this.prisma.tx(async (tx) => {
      // not a month that a later booked month depends on
      const later = await tx.assetDepreciation.count({ where: { month: { gt: dto.month }, ...(dto.assetId ? { assetId: dto.assetId } : {}) } });
      if (later) throw DomainError.badRequest('A later month is booked; undo that first.');
      const n2 = await tx.assetDepreciation.deleteMany({ where: { month: dto.month, ...(dto.assetId ? { assetId: dto.assetId } : {}), asset: { status: 'active' } } });
      if (!n2.count) throw DomainError.badRequest('Nothing is booked for that month.');
      await this.done(tx, who, 'asset.depreciation_undone', `month:${dto.month}`);
      return { removed: n2.count };
    });
  }

  dispose(who: AuthUser, id: string, dto: DisposeDto) {
    requireLevel(who, 'fixed-assets', 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const a = await tx.fixedAsset.findUnique({ where: { id }, include: { depreciation: { select: { month: true, amount: true } } } });
      if (!a) throw DomainError.notFound('That asset');
      if (a.status === 'disposed') throw DomainError.conflict('Already disposed.');
      if (dto.date < fromDbDate(a.date)) throw DomainError.badRequest('It cannot be disposed of before it was bought.');
      if (a.depreciation.some((x) => x.month > dto.date.slice(0, 7))) throw DomainError.badRequest('Depreciation is booked after that month; undo it first.');
      const updated = await tx.fixedAsset.update({ where: { id }, data: { status: 'disposed', disposedOn: date, disposalAmount: round2(dto.amount), disposalMethod: dto.method, disposalNote: dto.note || null }, include: { depreciation: true } });
      await this.done(tx, who, 'asset.disposed', `asset:${id}`);
      return { ...updated, calc: this.calc(updated) };
    });
  }

  undoDisposal(who: AuthUser, id: string) {
    requireLevel(who, 'fixed-assets', 'edit');
    return this.prisma.tx(async (tx) => {
      const a = await tx.fixedAsset.findUnique({ where: { id } });
      if (!a || a.status !== 'disposed') throw DomainError.badRequest('That asset is not disposed.');
      const updated = await tx.fixedAsset.update({ where: { id }, data: { status: 'active', disposedOn: null, disposalAmount: null, disposalMethod: null, disposalNote: null } });
      await this.done(tx, who, 'asset.disposal_undone', `asset:${id}`);
      return updated;
    });
  }

  // ================================================================ investors
  /** Every investor with capital, ownership and profit still waiting. */
  private async rows(db: Tx | PrismaService) {
    const [investors, sums] = await Promise.all([
      db.investor.findMany({ orderBy: { name: 'asc' }, omit: { legacyId: true } }),
      db.investorTxn.groupBy({ by: ['investorId', 'kind'], _sum: { amount: true }, _max: { date: true } }),
    ]);
    const of = (id: string, kind: string) => n(sums.find((s) => s.investorId === id && s.kind === kind)?._sum.amount);
    const rows = investors.map((investor) => {
      const capital = r2(of(investor.id, 'invest') + of(investor.id, 'reinvest') - of(investor.id, 'withdraw'));
      const shared = r2(of(investor.id, 'share'));
      const taken = r2(of(investor.id, 'payout') + of(investor.id, 'reinvest'));
      const last = sums.filter((s) => s.investorId === investor.id).map((s) => s._max.date).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime()).pop();
      return { investor, capital, ownership: 0, shared, taken, available: r2(shared - taken), lastDate: last ?? null };
    });
    const total = rows.filter((r) => r.investor.status === 'active' && r.capital > 0).reduce((s, r) => s + r.capital, 0);
    for (const r of rows) r.ownership = total > 0 && r.investor.status === 'active' && r.capital > 0 ? r.capital / total : 0;
    return rows;
  }

  /**
   * Σ monthly net profit from the first month with records to this month, minus everything distributed.
   * Profit comes from the cached books (the app's own P&L); the distributed total from `db`, so inside
   * a distribution's transaction it counts what that transaction sees.
   */
  private async pool(db: Tx | PrismaService) {
    const [books, dist] = await Promise.all([this.books.get(), db.profitDistribution.aggregate({ _sum: { amount: true } })]);
    const now = todayISO().slice(0, 7);
    const months = [
      ...books.invoices.filter((i) => i.status === 'final' && !i.sample).map((i) => i.date.slice(0, 7)),
      ...books.expenses.map((e) => e.date.slice(0, 7)),
      ...books.payroll.map((r) => r.month),
    ].sort();
    const profit = await this.reports.netProfitBetween(months[0] ?? now, now, books);
    const distributed = n(dist._sum.amount);
    return { profit: r2(profit), distributed: r2(distributed), pool: r2(profit - distributed) };
  }

  async investors(who: AuthUser) {
    requireLevel(who, 'investors', 'view');
    const [rows, pool] = await Promise.all([this.rows(this.prisma), seesProfit(who) ? this.pool(this.prisma) : null]);
    return { rows, totalCapital: r2(rows.reduce((s, r) => s + r.capital, 0)), ...pool };
  }

  async investor(who: AuthUser, id: string) {
    requireLevel(who, 'investors', 'view');
    const row = (await this.rows(this.prisma)).find((r) => r.investor.id === id);
    if (!row) throw DomainError.notFound('That investor');
    const txns = await this.prisma.investorTxn.findMany({ where: { investorId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], include: { distribution: { select: { no: true } } } });
    return { ...row, txns };
  }

  saveInvestor(who: AuthUser, dto: InvestorDto, id?: string) {
    requireLevel(who, 'investors', 'edit');
    return this.prisma.tx(async (tx) => {
      const { capital, method, date, ...rest } = dto;
      if (id && capital) throw DomainError.badRequest('Add capital to an existing investor with investor money.');
      const data = { ...rest, joined: toDbDate(rest.joined) };
      const i = id
        ? await tx.investor.update({ where: { id }, data, omit: { legacyId: true } }).catch(() => {
            throw DomainError.notFound('That investor');
          })
        : await tx.investor.create({ data, omit: { legacyId: true } });
      if (!id && capital) {
        const day = pastDay(date ?? rest.joined);
        await tx.investorTxn.create({ data: { investorId: i.id, kind: 'invest', date: day, amount: round2(capital), method, note: 'First capital' } });
      }
      await this.done(tx, who, id ? 'investor.updated' : 'investor.created', `investor:${i.id}`);
      return i;
    });
  }

  /** Marking as left is refused while capital or profit is still with them. */
  setInvestorStatus(who: AuthUser, id: string, status: 'active' | 'exited') {
    requireLevel(who, 'investors', 'edit');
    return this.prisma.tx(async (tx) => {
      const row = (await this.rows(tx)).find((r) => r.investor.id === id);
      if (!row) throw DomainError.notFound('That investor');
      if (status === 'exited' && (row.capital > 0.005 || row.available > 0.005)) throw DomainError.badRequest('Capital or profit is still with this investor; settle it first.');
      const i = await tx.investor.update({ where: { id }, data: { status }, omit: { legacyId: true } });
      await this.done(tx, who, `investor.${status}`, `investor:${id}`);
      return i;
    });
  }

  money(who: AuthUser, dto: InvestorMoneyDto) {
    requireLevel(who, 'investors', 'edit');
    const date = pastDay(dto.date);
    if ((dto.kind === 'invest' || dto.kind === 'withdraw' || dto.kind === 'payout') && !dto.method) throw DomainError.badRequest('Choose how the money moved.');
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Investor" WHERE id = ${dto.investorId}::uuid FOR UPDATE`;
      const row = (await this.rows(tx)).find((r) => r.investor.id === dto.investorId);
      if (!row) throw DomainError.badRequest('That investor does not exist.');
      if (dto.kind === 'withdraw' && dto.amount > row.capital + 0.005) throw DomainError.badRequest(`Only ${row.capital} of capital is in the business.`);
      if ((dto.kind === 'payout' || dto.kind === 'reinvest') && dto.amount > row.available + 0.005) throw DomainError.badRequest(`Only ${row.available} of profit is waiting for this investor.`);
      const t = await tx.investorTxn.create({ data: { ...dto, date, amount: round2(dto.amount), attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined } });
      await this.done(tx, who, `investor.${dto.kind}`, `investorTxn:${t.id}`, { amount: dto.amount });
      return t;
    });
  }

  /** Remove an entry, unless later entries depend on it (capital or profit would go below zero). */
  removeTxn(who: AuthUser, id: string) {
    requireLevel(who, 'investors', 'edit');
    return this.prisma.tx(async (tx) => {
      const t = await tx.investorTxn.findUnique({ where: { id } });
      if (!t) throw DomainError.notFound('That entry');
      if (t.kind === 'share') throw DomainError.badRequest('A profit share is removed by undoing its distribution.');
      await tx.investorTxn.delete({ where: { id } });
      const row = (await this.rows(tx)).find((r) => r.investor.id === t.investorId)!;
      if (row.capital < -0.005 || row.available < -0.005) throw DomainError.badRequest('Later entries depend on this one; remove those first.');
      await this.done(tx, who, 'investor.txn_removed', `investorTxn:${id}`);
      return { ok: true as const };
    });
  }

  /** PD-n: the amount (at most the pool) split by ownership on the day. No cash moves. */
  distribute(who: AuthUser, dto: DistributeDto) {
    requireLevel(who, 'investors', 'edit');
    if (!seesProfit(who)) throw DomainError.forbidden('Your role cannot see profit.');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const { pool } = await this.pool(tx);
      if (dto.amount > pool + 0.005) throw DomainError.badRequest(`Only ${pool} of profit is available to share.`);
      const rows = (await this.rows(tx)).filter((r) => r.investor.status === 'active');
      const shares = splitShares(dto.amount, rows.map((r) => ({ id: r.investor.id, capital: r.capital })));
      if (!shares.length) throw DomainError.badRequest('No active investor has capital to share profit with.');
      const no = docNo('PD', await nextNo(tx, 'pd'));
      const pd = await tx.profitDistribution.create({
        data: { no, date, amount: round2(dto.amount), period: dto.period, note: dto.note, shares: { create: shares.map((s) => ({ investorId: s.id, date, kind: 'share', amount: d(s.amount), note: `${no} · ${dto.period}` })) } },
        include: { shares: true },
      });
      await this.done(tx, who, 'investor.distributed', `distribution:${pd.id}`, { no, amount: dto.amount });
      return pd;
    }, { timeout: 60_000 });
  }

  /** Refused once part of it is paid out or reinvested. */
  undoDistribution(who: AuthUser, id: string) {
    requireLevel(who, 'investors', 'edit');
    return this.prisma.tx(async (tx) => {
      const pd = await tx.profitDistribution.findUnique({ where: { id }, include: { shares: true } });
      if (!pd) throw DomainError.notFound('That distribution');
      await tx.profitDistribution.delete({ where: { id } });
      const rows = await this.rows(tx);
      if (pd.shares.some((s) => (rows.find((r) => r.investor.id === s.investorId)?.available ?? 0) < -0.005)) throw DomainError.badRequest('Part of this distribution is already paid or reinvested; undo those first.');
      await this.done(tx, who, 'investor.distribution_undone', `distribution:${id}`);
      return { ok: true as const };
    });
  }

  async distributions(who: AuthUser) {
    requireLevel(who, 'investors', 'view');
    return this.prisma.profitDistribution.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], include: { shares: { include: { investor: { select: { name: true } } } } }, take: 100 });
  }
}
