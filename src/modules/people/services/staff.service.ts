/**
 * Employees and workers, job history, advances, payroll, workplaces and transfers
 * (docs 04 §4.10 payroll, §4.20 employees, workplaces and transfers).
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type Employee, type JobEventKind } from '@prisma/client';
import { hasLevel, requireAdmin, requireLevel } from '../../../common/access.js';
import { addMonths, fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2, type Dec } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type {
  AdvanceDto, AdvanceListQueryDto, EmployeeDto, EmployeeListQueryDto, JobEventDto, PayDto, PlaceDto, StatusDto, TargetsDto, TransferDto, TransferListQueryDto,
} from '../dto/people.dto.js';

const fmt = (n: number | Dec) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const payText = (e: { payType: string; salary: number | Dec; rate: number | Dec; dailyRate?: number | Dec | null; contractAmount?: number | Dec | null }) =>
  e.payType === 'sales' ? `${Number(e.rate)}% commission` : e.payType === 'daily' ? `${fmt(e.dailyRate ?? 0)} a day` : e.payType === 'contract' ? `contract ${fmt(e.contractAmount ?? 0)}` : `${fmt(e.salary)} a month`;
const monthEnd = (m: string) => toDbDate(`${addMonths(m, 1)}-01`).getTime() - 864e5;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async done(tx: Tx, who: AuthUser, action: string, target: string, detail?: Record<string, unknown>) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target, detail });
  }

  /** Where someone works on a day: the latest live transfer on or before it, else their first place. */
  async postingOf(db: Tx | PrismaService, e: Pick<Employee, 'id' | 'placeId'>, day = todayISO()) {
    const [now, coming] = await Promise.all([
      db.staffTransfer.findFirst({ where: { employeeId: e.id, cancelled: false, date: { lte: toDbDate(day) } }, orderBy: [{ date: 'desc' }, { at: 'desc' }] }),
      db.staffTransfer.findFirst({ where: { employeeId: e.id, cancelled: false, date: { gt: toDbDate(day) } }, orderBy: { date: 'asc' } }),
    ]);
    const placeId = now?.toId ?? e.placeId;
    const place = placeId ? await db.workPlace.findUnique({ where: { id: placeId } }) : null;
    return { place, coming };
  }

  // ================================================================ employees
  async list(who: AuthUser, q: EmployeeListQueryDto) {
    requireLevel(who, ['employees', 'attendance', 'staff-reports', 'dealers', 'transport', 'sell'], 'view');
    const where: Prisma.EmployeeWhereInput = {
      ...(q.active !== undefined ? { active: q.active } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.payType ? { payType: q.payType } : {}),
      ...(q.placeId ? { placeId: q.placeId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { jobTitle: { contains: q.q, mode: 'insensitive' } }, { department: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.employee.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), omit: { legacyId: true } }),
      this.prisma.employee.count({ where }),
    ]);
    // pay is private: only people with the Employees screen see it
    const pay = this.canSeePay(who);
    return toPage(rows.map((e) => (pay ? e : this.withoutPay(e))), total, q);
  }

  private canSeePay(who: AuthUser): boolean {
    return hasLevel(who, 'employees', 'view');
  }

  private withoutPay(e: Omit<Employee, 'legacyId'>) {
    const { salary: _s, rate: _r, dailyRate: _d, contractAmount: _c, salesTarget: _t, nid: _n, address: _a, emergency: _em, ...rest } = e;
    return rest;
  }

  async get(who: AuthUser, id: string) {
    requireLevel(who, 'employees', 'view');
    const e = await this.prisma.employee.findUnique({ where: { id }, omit: { legacyId: true }, include: { history: { orderBy: { date: 'desc' } }, users: { select: { id: true, name: true, email: true, phone: true } } } });
    if (!e) throw DomainError.notFound('That person');
    const posting = await this.postingOf(this.prisma, e);
    // employeeProfile: six months of sales, collections, salary paid and advances
    const since = toDbDate(`${addMonths(todayISO().slice(0, 7), -5)}-01`);
    const [sales, collected, advances, paid] = await Promise.all([
      this.prisma.$queryRaw<{ m: string; total: Prisma.Decimal; bills: bigint }[]>`
        SELECT to_char(date, 'YYYY-MM') AS m, SUM(total) AS total, COUNT(*) AS bills FROM "Invoice"
        WHERE "soldById" = ${id}::uuid AND status = 'final' AND NOT sample AND date >= ${since} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ m: string; total: Prisma.Decimal }[]>`
        SELECT to_char(date, 'YYYY-MM') AS m, SUM(amount) AS total FROM "Collection" WHERE "collectedById" = ${id}::uuid AND date >= ${since} GROUP BY 1 ORDER BY 1`,
      this.prisma.advance.findMany({ where: { employeeId: id }, orderBy: { date: 'desc' }, take: 50 }),
      this.prisma.payrollLine.findMany({ where: { employeeId: id }, include: { run: { select: { month: true, date: true, method: true } } }, orderBy: { run: { date: 'desc' } }, take: 50 }),
    ]);
    return { ...e, posting, months: { sales: sales.map((s) => ({ ...s, bills: Number(s.bills) })), collected }, advances, payments: paid };
  }

  save(who: AuthUser, dto: EmployeeDto, id?: string) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const cur = id ? await tx.employee.findUnique({ where: { id } }) : null;
      if (id && !cur) throw DomainError.notFound('That person');
      // a manager chain must not loop back to the person
      for (let m = dto.managerId ?? null, hops = 0; m; hops++) {
        if ((cur && m === cur.id) || hops > 50) throw DomainError.badRequest('That manager reports to this person; pick someone else.');
        m = (await tx.employee.findUnique({ where: { id: m }, select: { managerId: true } }))?.managerId ?? null;
      }
      if (dto.placeId && !(await tx.workPlace.findUnique({ where: { id: dto.placeId }, select: { id: true } }))) throw DomainError.badRequest('That workplace does not exist.');
      const data = {
        name: dto.name, phone: dto.phone, jobTitle: dto.jobTitle, department: dto.department, kind: dto.kind, payType: dto.payType,
        salary: round2(dto.salary), rate: d(dto.rate), commissionOn: dto.commissionOn, dailyRate: dto.dailyRate == null ? null : round2(dto.dailyRate),
        contractAmount: dto.contract ? round2(dto.contract.amount) : null, contractStart: dto.contract ? toDbDate(dto.contract.start) : null,
        contractEnd: dto.contract ? toDbDate(dto.contract.end) : null, contractWork: dto.contract?.work ?? null,
        joined: toDbDate(dto.joined), salesTarget: dto.salesTarget == null ? null : round2(dto.salesTarget),
        address: dto.address, nid: dto.nid, emergency: dto.emergency, note: dto.note, placeId: dto.placeId ?? null, managerId: dto.managerId ?? null,
        extra: dto.extra as Prisma.InputJsonValue, custom: dto.custom as Prisma.InputJsonValue,
      };
      const today = toDbDate(todayISO());
      const events: { kind: JobEventKind; text: string; date: Date }[] = [];
      let e;
      if (cur) {
        // changes of job, department or pay go into the history by themselves
        if (cur.jobTitle !== dto.jobTitle) events.push({ kind: 'role', text: `Job changed: ${cur.jobTitle || '—'} → ${dto.jobTitle || '—'}`, date: today });
        if (cur.department !== dto.department) events.push({ kind: 'department', text: `Moved: ${cur.department || '—'} → ${dto.department || '—'}`, date: today });
        const before = payText(cur);
        const after = payText({ ...data, contractAmount: data.contractAmount });
        if (before !== after) events.push({ kind: 'pay', text: `Pay changed: ${before} → ${after}`, date: today });
        e = await tx.employee.update({ where: { id: cur.id }, data, omit: { legacyId: true } });
      } else {
        e = await tx.employee.create({ data, omit: { legacyId: true } });
        events.push({ kind: 'joined', text: `Joined as ${dto.jobTitle || dto.kind}${dto.department ? `, ${dto.department}` : ''} · ${payText({ ...data, contractAmount: data.contractAmount })}`, date: toDbDate(dto.joined) });
        if (dto.contract) events.push({ kind: 'contract', text: `Contract: ${dto.contract.work || 'work'}, ${dto.contract.start} to ${dto.contract.end}`, date: toDbDate(dto.contract.start) });
      }
      if (events.length) await tx.jobEvent.createMany({ data: events.map((x) => ({ ...x, employeeId: e.id })) });
      await this.done(tx, who, cur ? 'employee.updated' : 'employee.created', `employee:${e.id}`);
      return e;
    });
  }

  addJobEvent(who: AuthUser, id: string, dto: JobEventDto) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      if (!(await tx.employee.findUnique({ where: { id }, select: { id: true } }))) throw DomainError.notFound('That person');
      const ev = await tx.jobEvent.create({ data: { employeeId: id, date: toDbDate(dto.date), kind: dto.kind, text: dto.text } });
      await this.done(tx, who, 'employee.history_added', `employee:${id}`);
      return ev;
    });
  }

  removeJobEvent(who: AuthUser, id: string, eventId: string) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const n = await tx.jobEvent.deleteMany({ where: { id: eventId, employeeId: id } });
      if (!n.count) throw DomainError.notFound('That history entry');
      await this.done(tx, who, 'employee.history_removed', `employee:${id}`);
      return { ok: true as const };
    });
  }

  /** Leaves (off payroll from the month after) or comes back. History, pay and attendance stay. */
  setStatus(who: AuthUser, id: string, dto: StatusDto) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const e = await tx.employee.findUnique({ where: { id }, select: { active: true, joined: true } });
      if (!e) throw DomainError.notFound('That person');
      if (dto.left && dto.date < fromDbDate(e.joined)) throw DomainError.badRequest('That is before they joined.');
      const date = toDbDate(dto.date);
      await tx.employee.update({ where: { id }, data: dto.left ? { active: false, leftOn: date } : { active: true, leftOn: null } });
      await tx.jobEvent.create({ data: { employeeId: id, date, kind: dto.left ? 'left' : 'rejoined', text: dto.left ? `Left${dto.reason ? `: ${dto.reason}` : ''}` : 'Back at work' } });
      await this.done(tx, who, dto.left ? 'employee.left' : 'employee.rejoined', `employee:${id}`);
      return tx.employee.findUnique({ where: { id }, omit: { legacyId: true } });
    });
  }

  setTargets(who: AuthUser, dto: TargetsDto) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      await tx.company.update({ where: { id: 1 }, data: { salesTarget: dto.company > 0 ? round2(dto.company) : null } });
      for (const [id, v] of Object.entries(dto.staff)) await tx.employee.updateMany({ where: { id }, data: { salesTarget: v > 0 ? round2(v) : null } });
      await this.done(tx, who, 'sales.targets_set', 'company:1');
      return { ok: true as const };
    });
  }

  // ================================================================ advances
  async advances(who: AuthUser, q: AdvanceListQueryDto) {
    requireLevel(who, ['employees', 'cashbook'], 'view');
    const where: Prisma.AdvanceWhereInput = { ...(q.employeeId ? { employeeId: q.employeeId } : {}), ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}) };
    const [rows, total, sum] = await Promise.all([
      this.prisma.advance.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { employee: { select: { name: true } } } }),
      this.prisma.advance.count({ where }),
      this.prisma.advance.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { ...toPage(rows, total, q), totalAmount: sum._sum.amount ?? d(0) };
  }

  addAdvance(who: AuthUser, dto: AdvanceDto) {
    requireLevel(who, ['employees', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      if (!(await tx.employee.findUnique({ where: { id: dto.employeeId }, select: { id: true } }))) throw DomainError.badRequest('That person does not exist.');
      const a = await tx.advance.create({ data: { employeeId: dto.employeeId, date, amount: round2(dto.amount), method: dto.method, attachments: (dto.attachments ?? undefined) as Prisma.InputJsonValue | undefined } });
      await this.done(tx, who, 'advance.given', `advance:${a.id}`, { amount: a.amount.toString() });
      return a;
    });
  }

  // ================================================================ payroll (payrollFor)
  async payroll(who: AuthUser, m: string) {
    requireLevel(who, ['employees', 'cashbook'], 'view');
    return this.payrollFor(m);
  }

  /** payrollFor without an access check – reports (P&L) use it. */
  async payrollFor(m: string) {
    const from = toDbDate(`${m}-01`);
    const to = new Date(monthEnd(m));
    // still on the books this month: active, or left during or after it
    const staff = await this.prisma.employee.findMany({ where: { OR: [{ active: true }, { leftOn: { gte: from } }] }, orderBy: { name: 'asc' } });
    const ids = staff.map((e) => e.id);
    const [adv, paidRows, contractPaid, sales, collected, days, dealers] = await Promise.all([
      this.prisma.advance.groupBy({ by: ['employeeId'], where: { employeeId: { in: ids }, date: { gte: from, lte: to } }, _sum: { amount: true } }),
      this.prisma.$queryRaw<{ employeeId: string; kind: string; amount: Prisma.Decimal }[]>`
        SELECT l."employeeId", l.kind::text AS kind, SUM(l.amount) AS amount FROM "PayrollLine" l JOIN "PayrollRun" r ON r.id = l."runId"
        WHERE r.month = ${m} GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ employeeId: string; all: Prisma.Decimal }[]>`
        SELECT l."employeeId", SUM(l.amount) AS all FROM "PayrollLine" l JOIN "PayrollRun" r ON r.id = l."runId"
        WHERE l.kind = 'contract' AND r.month <= ${m} GROUP BY 1`,
      // net sales (after discount, inclusive taxes taken out) on real final bills of the month
      this.prisma.$queryRaw<{ soldById: string; net: Prisma.Decimal; received: Prisma.Decimal }[]>`
        SELECT i."soldById",
          SUM((SELECT COALESCE(SUM(l.qty * l.price - l.discount), 0) FROM "InvoiceLine" l WHERE l."invoiceId" = i.id) - i.discount
              - (SELECT COALESCE(SUM(t.amount), 0) FROM "InvoiceTax" t WHERE t."invoiceId" = i.id AND t.inclusive)) AS net,
          SUM(i.received) AS received
        FROM "Invoice" i WHERE i.status = 'final' AND NOT i.sample AND i."soldById" IS NOT NULL AND i.date BETWEEN ${from} AND ${to}
        GROUP BY 1`,
      this.prisma.collection.groupBy({ by: ['collectedById'], where: { collectedById: { in: ids }, date: { gte: from, lte: to } }, _sum: { amount: true } }),
      this.prisma.workDay.findMany({ where: { employeeId: { in: ids }, date: { gte: from, lte: to } }, select: { employeeId: true, status: true, output: true } }),
      this.prisma.dealer.groupBy({ by: ['salesId'], where: { salesId: { in: ids } }, _count: { _all: true } }),
    ]);
    const advOf = new Map(adv.map((a) => [a.employeeId, a._sum.amount ?? d(0)]));
    const paidOf = (id: string, kind: string) => d(paidRows.find((p) => p.employeeId === id && p.kind === kind)?.amount ?? 0);
    const WEIGHT = { present: 1, half: 0.5, absent: 0, leave: 0 } as const;
    const max0 = (x: Dec) => (x.isNegative() ? d(0) : x);

    const salary = staff.filter((e) => e.payType === 'salary').map((e) => {
      const advance = advOf.get(e.id) ?? d(0);
      const paid = paidOf(e.id, 'salary');
      return { employee: { id: e.id, name: e.name }, salary: e.salary, advance, paid, toPay: max0(e.salary.minus(advance).minus(paid)) };
    });
    const commission = staff.filter((e) => e.payType === 'sales').map((e) => {
      const s = sales.find((x) => x.soldById === e.id);
      const sold = d(s?.net ?? 0);
      const coll = d(s?.received ?? 0).plus(collected.find((c) => c.collectedById === e.id)?._sum.amount ?? 0);
      const base = e.commissionOn === 'collection' ? coll : sold;
      const amount = base.times(e.rate).dividedBy(100).toDecimalPlaces(0, 4);
      const paid = paidOf(e.id, 'commission');
      return { employee: { id: e.id, name: e.name }, dealers: dealers.find((x) => x.salesId === e.id)?._count._all ?? 0, sold, collected: coll, commission: amount, paid, toPay: max0(amount.minus(paid)) };
    });
    const daily = staff.filter((e) => e.payType === 'daily').map((e) => {
      const ds = days.filter((x) => x.employeeId === e.id);
      const worked = ds.reduce((a, x) => a + WEIGHT[x.status], 0);
      const earned = d(worked).times(e.dailyRate ?? 0).toDecimalPlaces(0, 4);
      const advance = advOf.get(e.id) ?? d(0);
      const paid = paidOf(e.id, 'wage');
      return {
        employee: { id: e.id, name: e.name }, days: worked, absent: ds.filter((x) => x.status === 'absent').length, leave: ds.filter((x) => x.status === 'leave').length,
        output: ds.reduce((a, x) => a.plus(x.output ?? 0), d(0)), earned, advance, paid, toPay: max0(earned.minus(advance).minus(paid)),
      };
    });
    const contract = staff.filter((e) => e.payType === 'contract' && e.contractStart && fromDbDate(e.contractStart).slice(0, 7) <= m).map((e) => {
      const all = d(contractPaid.find((c) => c.employeeId === e.id)?.all ?? 0);
      return { employee: { id: e.id, name: e.name }, amount: e.contractAmount ?? d(0), paidMonth: paidOf(e.id, 'contract'), paidAll: all, toPay: max0((e.contractAmount ?? d(0)).minus(all)) };
    });
    const total = <T>(xs: T[], f: (x: T) => Dec) => xs.reduce((a, x) => a.plus(f(x)), d(0));
    return {
      month: m, salary, commission, daily, contract,
      totals: {
        salary: total(salary, (r) => r.salary), salaryToPay: total(salary, (r) => r.toPay), advances: total(salary, (r) => r.advance).plus(total(daily, (r) => r.advance)),
        commission: total(commission, (r) => r.commission), commissionToPay: total(commission, (r) => r.toPay),
        wages: total(daily, (r) => r.earned), wagesToPay: total(daily, (r) => r.toPay),
        contractPaid: total(contract, (r) => r.paidMonth), contractToPay: total(contract, (r) => r.toPay),
      },
    };
  }

  pay(who: AuthUser, dto: PayDto) {
    requireLevel(who, ['employees', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const ids = [...new Set(dto.lines.map((l) => l.employeeId))];
      if ((await tx.employee.count({ where: { id: { in: ids } } })) !== ids.length) throw DomainError.badRequest('One of the people does not exist.');
      const run = await tx.payrollRun.create({ data: { month: dto.month, date, method: dto.method, lines: { create: dto.lines.map((l) => ({ ...l, amount: round2(l.amount) })) } }, include: { lines: true } });
      await this.done(tx, who, 'payroll.paid', `payroll:${run.id}`, { month: dto.month, total: dto.lines.reduce((a, l) => a + l.amount, 0) });
      return run;
    });
  }

  async runs(who: AuthUser, m?: string) {
    requireLevel(who, ['employees', 'cashbook'], 'view');
    return this.prisma.payrollRun.findMany({ where: m ? { month: m } : {}, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 100, include: { lines: { include: { employee: { select: { name: true } } } } } });
  }

  // ================================================================ workplaces and transfers
  async places(who: AuthUser, archived = false) {
    requireLevel(who, ['employees', 'attendance', 'staff-reports'], 'view');
    const places = await this.prisma.workPlace.findMany({ where: { archived }, orderBy: { name: 'asc' } });
    const counts = await this.prisma.employee.groupBy({ by: ['placeId'], where: { active: true }, _count: { _all: true } });
    return places.map((p) => ({ ...p, people: counts.find((c) => c.placeId === p.id)?._count._all ?? 0 }));
  }

  savePlace(who: AuthUser, dto: PlaceDto, id?: string) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const clash = await tx.workPlace.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (clash) throw DomainError.conflict('There is already a place with that name.');
      const data = { ...dto, headId: dto.headId ?? null, headName: dto.headName ?? null, siteId: dto.siteId ?? null, lat: dto.lat ?? null, lng: dto.lng ?? null, radius: dto.radius ?? null, startTime: dto.startTime ?? null, graceMin: dto.graceMin ?? null };
      const p = id
        ? await tx.workPlace.update({ where: { id }, data }).catch(() => {
            throw DomainError.notFound('That workplace');
          })
        : await tx.workPlace.create({ data });
      await this.done(tx, who, id ? 'workplace.updated' : 'workplace.created', `workplace:${p.id}`);
      return p;
    });
  }

  /** Refused while anyone works there or is being moved there; a place with history is archived, not deleted. */
  removePlace(who: AuthUser, id: string) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const w = await tx.workPlace.findUnique({ where: { id } });
      if (!w) throw DomainError.notFound('That workplace');
      // where everyone works today, in one query: the latest live transfer on or before today, else placeId
      const [{ here }] = await tx.$queryRaw<{ here: number }[]>`
        SELECT COUNT(*)::int AS here FROM "Employee" e
        LEFT JOIN LATERAL (
          SELECT t."toId" FROM "StaffTransfer" t
          WHERE t."employeeId" = e.id AND NOT t.cancelled AND t.date <= ${toDbDate(todayISO())}
          ORDER BY t.date DESC, t.at DESC LIMIT 1) cur ON true
        WHERE e.active AND COALESCE(cur."toId", e."placeId") = ${id}::uuid`;
      if (here) throw DomainError.badRequest(`${here} ${here === 1 ? 'person works' : 'people work'} at ${w.name}. Transfer them first.`);
      if (await tx.staffTransfer.count({ where: { toId: id, cancelled: false, date: { gt: toDbDate(todayISO()) } } })) throw DomainError.badRequest(`Someone is being transferred to ${w.name}. Cancel that first.`);
      const used = (await tx.staffTransfer.count({ where: { OR: [{ toId: id }, { fromId: id }] } })) + (await tx.employee.count({ where: { placeId: id } }));
      if (used) await tx.workPlace.update({ where: { id }, data: { archived: true } });
      else await tx.workPlace.delete({ where: { id } });
      await this.done(tx, who, used ? 'workplace.archived' : 'workplace.removed', `workplace:${id}`);
      return { ok: true as const, archived: used > 0 };
    });
  }

  async transfers(who: AuthUser, q: TransferListQueryDto) {
    requireLevel(who, ['employees', 'attendance'], 'view');
    const where: Prisma.StaffTransferWhereInput = {
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.placeId ? { OR: [{ toId: q.placeId }, { fromId: q.placeId }] } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
    };
    const [rows, total] = await Promise.all([this.prisma.staffTransfer.findMany({ where, orderBy: [{ date: 'desc' }, { at: 'desc' }], ...skipTake(q) }), this.prisma.staffTransfer.count({ where })]);
    return toPage(rows, total, q);
  }

  transfer(who: AuthUser, dto: TransferDto) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const e = await tx.employee.findUnique({ where: { id: dto.employeeId } });
      if (!e) throw DomainError.badRequest('That person does not exist.');
      if (!e.active) throw DomainError.badRequest(`${e.name} has left.`);
      const to = await tx.workPlace.findUnique({ where: { id: dto.toId } });
      if (!to) throw DomainError.badRequest('That workplace does not exist.');
      if (dto.date < fromDbDate(e.joined)) throw DomainError.badRequest('That is before they joined.');
      const was = await this.postingOf(tx, e, dto.date);
      if (was.place?.id === to.id) throw DomainError.badRequest(`${e.name} already works at ${to.name} on that day.`);
      if (await tx.staffTransfer.count({ where: { employeeId: e.id, cancelled: false, date: toDbDate(dto.date) } })) throw DomainError.conflict('There is already a transfer for this person on that day.');
      const number = docNo('ST', await nextNo(tx, 'st'), 3);
      const t = await tx.staffTransfer.create({
        data: { number, employeeId: e.id, fromId: was.place?.id ?? null, toId: to.id, date: toDbDate(dto.date), orderNo: dto.orderNo, reason: dto.reason, newRole: dto.newRole || null, allowance: dto.allowance ? round2(dto.allowance) : null, note: dto.note, by: who.name, at: new Date() },
      });
      const date = toDbDate(dto.date);
      await tx.jobEvent.create({ data: { employeeId: e.id, date, kind: 'transfer', text: `Transferred ${was.place ? `from ${was.place.name} ` : ''}to ${to.name}${dto.orderNo ? ` (order ${dto.orderNo})` : ''}${dto.newRole ? ` as ${dto.newRole}` : ''}` } });
      if (dto.newRole && dto.newRole !== e.jobTitle) {
        await tx.jobEvent.create({ data: { employeeId: e.id, date, kind: 'role', text: `Job changed: ${e.jobTitle || '—'} → ${dto.newRole}` } });
        await tx.employee.update({ where: { id: e.id }, data: { jobTitle: dto.newRole } });
      }
      await this.done(tx, who, 'staff.transferred', `transfer:${t.id}`, { number });
      return t;
    });
  }

  cancelTransfer(who: AuthUser, id: string) {
    requireLevel(who, 'employees', 'edit');
    return this.prisma.tx(async (tx) => {
      const t = await tx.staffTransfer.findUnique({ where: { id } });
      if (!t) throw DomainError.notFound('That transfer');
      if (t.cancelled) throw DomainError.conflict('Already cancelled.');
      if (fromDbDate(t.date) <= todayISO()) throw DomainError.badRequest('This transfer has taken effect; order a new transfer back instead.');
      await tx.staffTransfer.update({ where: { id }, data: { cancelled: true } });
      await tx.jobEvent.create({ data: { employeeId: t.employeeId, date: toDbDate(todayISO()), kind: 'transfer', text: `Transfer ${t.number} cancelled` } });
      await this.done(tx, who, 'staff.transfer_cancelled', `transfer:${id}`);
      return { ok: true as const };
    });
  }

  /** Admin: paid leave days per kind per year. */
  setLeaveQuota(who: AuthUser, quota: Record<string, number>) {
    requireAdmin(who);
    return this.prisma.tx(async (tx) => {
      await tx.company.update({ where: { id: 1 }, data: { leaveQuota: quota } });
      await this.done(tx, who, 'leave.quota_set', 'company:1');
      return quota;
    });
  }
}
