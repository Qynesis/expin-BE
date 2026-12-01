/**
 * Transport (docs 04 §4.9): vehicles with papers and service schedule, trips (TR-n) and transport
 * costs (Expense rows, head "Transport"). Courier parcels and the WhatsApp/SMS message log.
 *
 * Booking with a real courier and sending real messages need provider keys (docs 06); these routes
 * keep the records, so parcels booked on the courier's site and messages sent elsewhere are tracked.
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type TransportCostKind } from '@prisma/client';
import { requireLevel, seesCost } from '../../../common/access.js';
import { addDays, fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo, pastDay } from '../../../common/ledger.js';
import { d, round2 } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  COST_KINDS, type CostKindLabel, type CostListQueryDto, type MessageDto, type MessageListQueryDto, type ParcelDto, type ParcelListQueryDto, type ParcelStatusDto,
  type StatsQueryDto, type TransportCostDto, type TripDto, type TripListQueryDto, type TripStatusDto, type VehicleDto, type VehicleListQueryDto,
} from '../dto/logistics.dto.js';

const PAPERS = ['fitness', 'taxToken', 'insurance', 'routePermit', 'license'] as const;
const LABEL: Record<string, string> = Object.fromEntries(Object.entries(COST_KINDS).map(([label, key]) => [key, label]));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);


/** TransportCostKind.servicing as stored in the database (@map) – for raw SQL. */
const SERVICING = 'Servicing';
@Injectable()
export class LogisticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async done(tx: Tx, who: AuthUser, action: string, target: string) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target });
  }

  // ================================================================ vehicles
  async vehicles(who: AuthUser, q: VehicleListQueryDto) {
    requireLevel(who, ['transport', 'deliveries'], 'view');
    const where: Prisma.VehicleWhereInput = {
      archived: q.archived ?? false,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { regNo: { contains: q.q, mode: 'insensitive' } }, { driverName: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.vehicle.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q), omit: { legacyId: true }, include: { papers: true, driver: { select: { id: true, name: true, phone: true } } } }),
      this.prisma.vehicle.count({ where }),
    ]);
    const today = todayISO();
    // the trip each vehicle is on today: planned for today or still on the way
    const busy = await this.prisma.trip.findMany({ where: { vehicleId: { in: rows.map((r) => r.id) }, OR: [{ status: 'on_the_way' }, { status: 'planned', date: toDbDate(today) }] }, select: { vehicleId: true, no: true, status: true } });
    return toPage(rows.map((v) => ({ ...v, papers: this.papersOf(v.papers), busyWith: busy.find((b) => b.vehicleId === v.id) ?? null })), total, q);
  }

  private papersOf(papers: { key: string; expiresOn: Date }[]) {
    const today = todayISO();
    return Object.fromEntries(PAPERS.map((k) => {
      const p = papers.find((x) => x.key === k);
      if (!p) return [k, { date: null, state: 'missing', days: null }];
      const days = daysBetween(today, fromDbDate(p.expiresOn));
      return [k, { date: fromDbDate(p.expiresOn), state: days < 0 ? 'expired' : days <= 30 ? 'soon' : 'ok', days }];
    }));
  }

  saveVehicle(who: AuthUser, dto: VehicleDto, id?: string) {
    requireLevel(who, 'transport', 'edit');
    return this.prisma.tx(async (tx) => {
      if (dto.driverId && !(await tx.employee.findUnique({ where: { id: dto.driverId }, select: { id: true } }))) throw DomainError.badRequest('That driver is not on the staff list.');
      const { papers, ...rest } = dto;
      const data = { ...rest, driverId: dto.driverId ?? null, monthlyRent: round2(dto.monthlyRent), serviceKm: dto.serviceKm ?? null, serviceDays: dto.serviceDays ?? null };
      const v = id
        ? await tx.vehicle.update({ where: { id }, data }).catch(() => {
            throw DomainError.notFound('That vehicle');
          })
        : await tx.vehicle.create({ data });
      // papers are replaced as a set: a date cleared in the form is cleared here
      await tx.vehiclePaper.deleteMany({ where: { vehicleId: v.id } });
      const rows = PAPERS.filter((k) => papers[k]).map((k) => ({ vehicleId: v.id, key: k, expiresOn: toDbDate(papers[k]!) }));
      if (rows.length) await tx.vehiclePaper.createMany({ data: rows });
      await this.done(tx, who, id ? 'vehicle.updated' : 'vehicle.created', `vehicle:${v.id}`);
      return tx.vehicle.findUnique({ where: { id: v.id }, omit: { legacyId: true }, include: { papers: true } });
    });
  }

  archiveVehicle(who: AuthUser, id: string, archived: boolean) {
    requireLevel(who, 'transport', 'edit');
    return this.prisma.tx(async (tx) => {
      const v = await tx.vehicle.update({ where: { id }, data: { archived }, omit: { legacyId: true } }).catch(() => {
        throw DomainError.notFound('That vehicle');
      });
      await this.done(tx, who, archived ? 'vehicle.archived' : 'vehicle.restored', `vehicle:${id}`);
      return v;
    });
  }

  /** Trips, km, cost per km and cost by kind for one vehicle (vehicleStats). */
  async vehicleStats(who: AuthUser, id: string, q: StatsQueryDto) {
    requireLevel(who, 'transport', 'view');
    const from = q.from ?? '0001-01-01';
    const to = q.to ?? '9999-12-31';
    const range = { gte: toDbDate(from), lte: toDbDate(to) };
    const [trips, costs, byKind, odo] = await Promise.all([
      this.prisma.trip.findMany({ where: { vehicleId: id, status: { not: 'cancelled' }, date: range }, select: { kmStart: true, kmEnd: true } }),
      this.prisma.expense.aggregate({ where: { vehicleId: id, head: 'Transport', date: range }, _sum: { amount: true } }),
      this.prisma.expense.groupBy({ by: ['transportKind'], where: { vehicleId: id, head: 'Transport', date: range }, _sum: { amount: true } }),
      this.prisma.$queryRaw<{ odo: number | null }[]>`
        SELECT GREATEST((SELECT MAX(odometer) FROM "Expense" WHERE "vehicleId" = ${id}::uuid), (SELECT MAX("kmEnd") FROM "Trip" WHERE "vehicleId" = ${id}::uuid)) AS odo`,
    ]);
    const km = trips.reduce((a, t) => a + (t.kmStart != null && t.kmEnd != null ? t.kmEnd - t.kmStart : 0), 0);
    const cost = costs._sum.amount ?? d(0);
    return {
      trips: trips.length, km, cost, perKm: km > 0 ? round2(cost.dividedBy(km)) : null, lastOdometer: odo[0]?.odo ?? null,
      byKind: byKind.map((k) => ({ kind: LABEL[k.transportKind ?? 'other'] ?? 'Other', amount: k._sum.amount ?? d(0) })).sort((a, b) => b.amount.comparedTo(a.amount)),
    };
  }

  /** Papers running out within 30 days and services late or due within a week / 500 km. */
  async alerts(who: AuthUser) {
    requireLevel(who, ['transport', 'deliveries'], 'view');
    const today = todayISO();
    const soon = toDbDate(addDays(today, 30));
    const [papers, scheduled] = await Promise.all([
      this.prisma.vehiclePaper.findMany({ where: { expiresOn: { lte: soon }, vehicle: { archived: false } }, include: { vehicle: { select: { id: true, name: true, regNo: true } } }, orderBy: { expiresOn: 'asc' } }),
      this.prisma.vehicle.findMany({ where: { archived: false, OR: [{ serviceKm: { not: null } }, { serviceDays: { not: null } }] }, select: { id: true, name: true, regNo: true, serviceKm: true, serviceDays: true } }),
    ]);
    // last servicing and highest odometer for EVERY scheduled vehicle in one query (not 2 per vehicle)
    const ids = scheduled.map((v) => v.id);
    const facts = ids.length === 0 ? [] : await this.prisma.$queryRaw<{ id: string; lastDate: Date | null; lastOdo: number | null; odo: number | null }[]>`
      SELECT v.id,
        ls.date AS "lastDate", ls.odometer AS "lastOdo",
        GREATEST((SELECT MAX(e.odometer) FROM "Expense" e WHERE e."vehicleId" = v.id), (SELECT MAX(t."kmEnd") FROM "Trip" t WHERE t."vehicleId" = v.id)) AS odo
      FROM unnest(${ids}::uuid[]) AS v(id)
      LEFT JOIN LATERAL (
        SELECT e.date, e.odometer FROM "Expense" e
        WHERE e."vehicleId" = v.id AND e."transportKind" = ${SERVICING}::"TransportCostKind"
        ORDER BY e.date DESC, e."createdAt" DESC LIMIT 1) ls ON true`;
    const byId = new Map(facts.map((f) => [f.id, f]));
    const services = [];
    for (const v of scheduled) {
      const f = byId.get(v.id);
      const lastDate = f?.lastDate ? fromDbDate(f.lastDate) : '';
      const dueDate = v.serviceDays && lastDate ? addDays(lastDate, v.serviceDays) : '';
      const dueKm = v.serviceKm && f?.lastOdo != null ? f.lastOdo + v.serviceKm : null;
      const daysLeft = dueDate ? daysBetween(today, dueDate) : null;
      const kmLeft = dueKm != null && f?.odo != null ? dueKm - f.odo : null;
      const late = (daysLeft != null && daysLeft < 0) || (kmLeft != null && kmLeft < 0) || !lastDate;
      const near = (daysLeft != null && daysLeft <= 7) || (kmLeft != null && kmLeft <= 500);
      if (late || near) services.push({ vehicle: { id: v.id, name: v.name, regNo: v.regNo }, lastDate: lastDate || null, dueDate: dueDate || null, dueKm, daysLeft, kmLeft, state: late ? 'late' : 'soon' });
    }
    return {
      papers: papers.map((p) => {
        const days = daysBetween(today, fromDbDate(p.expiresOn));
        return { vehicle: p.vehicle, paper: p.key, date: fromDbDate(p.expiresOn), state: days < 0 ? 'expired' : 'soon', days };
      }),
      services,
    };
  }

  // ================================================================ trips
  async trips(who: AuthUser, q: TripListQueryDto) {
    requireLevel(who, ['transport', 'deliveries'], 'view');
    const where: Prisma.TripWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.vehicleId ? { vehicleId: q.vehicleId } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ no: { contains: q.q, mode: 'insensitive' } }, { to: { contains: q.q, mode: 'insensitive' } }, { hireTransporter: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.trip.findMany({
        where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q),
        include: { vehicle: { select: { name: true, regNo: true } }, dealer: { select: { name: true } }, invoice: { select: { no: true } }, expenses: { select: { amount: true, transportKind: true } } },
      }),
      this.prisma.trip.count({ where }),
    ]);
    return toPage(rows.map((t) => this.tripView(t)), total, q);
  }

  private tripView<T extends { hireFare: Prisma.Decimal | null; kmStart: number | null; kmEnd: number | null; expenses: { amount: Prisma.Decimal; transportKind: TransportCostKind | null }[] }>(t: T) {
    const cost = t.expenses.reduce((a, e) => a.plus(e.amount), d(0));
    const hirePaid = t.expenses.filter((e) => e.transportKind === 'hire_charge').reduce((a, e) => a.plus(e.amount), d(0));
    const hireDue = t.hireFare ? Prisma.Decimal.max(t.hireFare.minus(hirePaid), 0) : d(0);
    const { expenses: _e, ...rest } = t;
    return { ...rest, cost, hirePaid, hireDue, km: t.kmStart != null && t.kmEnd != null ? t.kmEnd - t.kmStart : null };
  }

  private async assertLinks(tx: Tx, dto: TripDto) {
    const checks: [string | undefined, () => Promise<unknown>, string][] = [
      [dto.vehicleId, () => tx.vehicle.findUnique({ where: { id: dto.vehicleId! }, select: { id: true } }), 'That vehicle does not exist.'],
      [dto.dealerId, () => tx.dealer.findUnique({ where: { id: dto.dealerId! }, select: { id: true } }), 'That dealer does not exist.'],
      [dto.invoiceId, () => tx.invoice.findUnique({ where: { id: dto.invoiceId! }, select: { id: true } }), 'That bill does not exist.'],
      [dto.factoryOrderId, () => tx.factoryOrder.findUnique({ where: { id: dto.factoryOrderId! }, select: { id: true } }), 'That factory order does not exist.'],
      [dto.shipmentId, () => tx.shipment.findUnique({ where: { id: dto.shipmentId! }, select: { id: true } }), 'That shipment does not exist.'],
    ];
    for (const [id, find, msg] of checks) if (id && !(await find())) throw DomainError.badRequest(msg);
  }

  /** New trip or changes to one; costs paid at booking become Transport expenses in the same transaction. */
  saveTrip(who: AuthUser, dto: TripDto, id?: string) {
    requireLevel(who, 'transport', 'edit');
    const date = toDbDate(dto.date);
    return this.prisma.tx(async (tx) => {
      await this.assertLinks(tx, dto);
      const data = {
        date, purpose: dto.purpose, vehicleId: dto.vehicleId ?? null,
        hireTransporter: dto.hire?.transporter ?? null, hireVehicleNo: dto.hire?.vehicleNo ?? null, hireDriver: dto.hire?.driver ?? null, hirePhone: dto.hire?.phone ?? null,
        hireFare: dto.hire ? round2(dto.hire.fare) : null,
        from: dto.from, to: dto.to, dealerId: dto.dealerId ?? null, invoiceId: dto.invoiceId ?? null, factoryOrderId: dto.factoryOrderId ?? null, shipmentId: dto.shipmentId ?? null,
        load: dto.load, kmStart: dto.kmStart ?? null, kmEnd: dto.kmEnd ?? null, note: dto.note,
      };
      let trip;
      if (id) {
        const cur = await tx.trip.findUnique({ where: { id }, select: { status: true } });
        if (!cur) throw DomainError.notFound('That trip');
        trip = await tx.trip.update({ where: { id }, data });
      } else {
        trip = await tx.trip.create({ data: { ...data, no: docNo('TR', 1000 + (await nextNo(tx, 'trip'))) } });
      }
      if (dto.costs.length) {
        const v = dto.vehicleId ? await tx.vehicle.findUnique({ where: { id: dto.vehicleId }, select: { name: true, regNo: true } }) : null;
        const whoText = v ? `${v.name}${v.regNo ? ` (${v.regNo})` : ''}` : dto.hire?.transporter ?? '';
        for (const c of dto.costs) {
          await tx.expense.create({
            data: { date, head: 'Transport', amount: round2(c.amount), method: c.method, transportKind: COST_KINDS[c.kind], vehicleId: dto.vehicleId ?? null, tripId: trip.id,
              transporter: c.kind === 'Hire charge' ? dto.hire?.transporter ?? null : null, details: [c.kind, whoText, trip.no].filter(Boolean).join(' · ') },
          });
        }
      }
      await this.done(tx, who, id ? 'trip.updated' : 'trip.created', `trip:${trip.id}`);
      const full = await tx.trip.findUnique({ where: { id: trip.id }, include: { expenses: { select: { amount: true, transportKind: true } } } });
      return this.tripView(full!);
    });
  }

  setTripStatus(who: AuthUser, id: string, dto: TripStatusDto) {
    requireLevel(who, ['transport', 'deliveries'], 'edit');
    const day = dto.status === 'done' ? pastDay(dto.date) : toDbDate(dto.date);
    return this.prisma.tx(async (tx) => {
      const t = await tx.trip.findUnique({ where: { id }, select: { date: true } });
      if (!t) throw DomainError.notFound('That trip');
      if (dto.status === 'done' && dto.date < fromDbDate(t.date)) throw DomainError.badRequest('A trip cannot be done before it starts.');
      const trip = await tx.trip.update({
        where: { id },
        data: { status: dto.status, doneOn: dto.status === 'done' ? day : null, ...(dto.status === 'done' ? { receivedBy: dto.receivedBy || null, deliveryNote: dto.deliveryNote || null } : {}) },
      });
      await this.done(tx, who, `trip.${dto.status}`, `trip:${id}`);
      return trip;
    });
  }

  // ================================================================ transport costs
  addCost(who: AuthUser, dto: TransportCostDto) {
    requireLevel(who, ['transport', 'cashbook'], 'edit');
    const date = pastDay(dto.date);
    return this.prisma.tx(async (tx) => {
      const v = dto.vehicleId ? await tx.vehicle.findUnique({ where: { id: dto.vehicleId }, select: { name: true, regNo: true } }) : null;
      if (dto.vehicleId && !v) throw DomainError.badRequest('That vehicle does not exist.');
      const trip = dto.tripId ? await tx.trip.findUnique({ where: { id: dto.tripId }, select: { no: true } }) : null;
      if (dto.tripId && !trip) throw DomainError.badRequest('That trip does not exist.');
      const whoText = v ? `${v.name}${v.regNo ? ` (${v.regNo})` : ''}` : dto.transporter ?? '';
      const e = await tx.expense.create({
        data: {
          date, head: 'Transport', amount: round2(dto.amount), method: dto.method, transportKind: COST_KINDS[dto.kind as CostKindLabel],
          vehicleId: dto.vehicleId ?? null, tripId: dto.tripId ?? null, transporter: dto.transporter ?? null, odometer: dto.odometer ?? null,
          details: dto.details || [dto.kind, whoText, trip?.no].filter(Boolean).join(' · '),
        },
      });
      await this.done(tx, who, 'transport.cost_added', `expense:${e.id}`);
      return { ...e, kind: dto.kind };
    });
  }

  async costs(who: AuthUser, q: CostListQueryDto) {
    requireLevel(who, ['transport', 'cashbook'], 'view');
    const where: Prisma.ExpenseWhereInput = {
      head: 'Transport',
      ...(q.vehicleId ? { vehicleId: q.vehicleId } : {}),
      ...(q.tripId ? { tripId: q.tripId } : {}),
      ...(q.kind ? { transportKind: COST_KINDS[q.kind] } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
    };
    const [rows, total, sum, byKind] = await Promise.all([
      this.prisma.expense.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { vehicle: { select: { name: true, regNo: true } }, trip: { select: { no: true } } } }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
      this.prisma.expense.groupBy({ by: ['transportKind'], where, _sum: { amount: true } }),
    ]);
    return {
      ...toPage(rows.map((e) => ({ ...e, kind: LABEL[e.transportKind ?? 'other'] ?? 'Other' })), total, q),
      totalAmount: sum._sum.amount ?? d(0),
      byKind: byKind.map((k) => ({ kind: LABEL[k.transportKind ?? 'other'] ?? 'Other', amount: k._sum.amount ?? d(0) })),
    };
  }

  // ================================================================ courier parcels
  async parcels(who: AuthUser, q: ParcelListQueryDto) {
    requireLevel(who, ['courier', 'deliveries'], 'view');
    const where: Prisma.ParcelWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.provider ? { provider: q.provider as Prisma.EnumCourierProviderFilter['equals'] } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(q.test !== undefined ? { test: q.test } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ recipientName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { trackingCode: { contains: q.q, mode: 'insensitive' } }, { consignmentId: { contains: q.q } }] } : {}),
    };
    const [rows, total, byStatus] = await Promise.all([
      this.prisma.parcel.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { events: { orderBy: { createdAt: 'asc' } }, invoice: { select: { no: true } }, dealer: { select: { name: true } } } }),
      this.prisma.parcel.count({ where }),
      this.prisma.parcel.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { cod: true } }),
    ]);
    return { ...toPage(rows, total, q), byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all, cod: s._sum.cod ?? d(0) })) };
  }

  saveParcel(who: AuthUser, dto: ParcelDto, id?: string) {
    requireLevel(who, 'courier', 'edit');
    const date = toDbDate(dto.date);
    return this.prisma.tx(async (tx) => {
      if (dto.invoiceId && !(await tx.invoice.findUnique({ where: { id: dto.invoiceId }, select: { id: true } }))) throw DomainError.badRequest('That bill does not exist.');
      if (dto.dealerId && !(await tx.dealer.findUnique({ where: { id: dto.dealerId }, select: { id: true } }))) throw DomainError.badRequest('That dealer does not exist.');
      const data = {
        ...dto, date, invoiceId: dto.invoiceId ?? null, dealerId: dto.dealerId ?? null, cod: round2(dto.cod),
        weight: dto.weight == null ? null : d(dto.weight), charge: dto.charge == null ? null : round2(dto.charge), test: dto.provider === 'demo',
      };
      let p;
      if (id) {
        const cur = await tx.parcel.findUnique({ where: { id }, select: { status: true } });
        if (!cur) throw DomainError.notFound('That parcel');
        p = await tx.parcel.update({ where: { id }, data });
        if (cur.status !== dto.status) await tx.parcelEvent.create({ data: { parcelId: id, date, status: dto.status } });
      } else {
        p = await tx.parcel.create({ data: { ...data, events: { create: [{ date, status: dto.status }] } } });
      }
      await this.done(tx, who, id ? 'parcel.updated' : 'parcel.created', `parcel:${p.id}`);
      return p;
    });
  }

  setParcelStatus(who: AuthUser, id: string, dto: ParcelStatusDto) {
    requireLevel(who, ['courier', 'deliveries'], 'edit');
    return this.prisma.tx(async (tx) => {
      const p = await tx.parcel.findUnique({ where: { id }, select: { status: true } });
      if (!p) throw DomainError.notFound('That parcel');
      if (p.status !== dto.status) {
        await tx.parcel.update({ where: { id }, data: { status: dto.status } });
        await tx.parcelEvent.create({ data: { parcelId: id, date: toDbDate(dto.date), status: dto.status } });
        await this.done(tx, who, 'parcel.status', `parcel:${id}`);
      }
      return tx.parcel.findUnique({ where: { id }, include: { events: { orderBy: { createdAt: 'asc' } } } });
    });
  }

  removeTestParcels(who: AuthUser) {
    requireLevel(who, 'courier', 'edit');
    return this.prisma.tx(async (tx) => {
      const n = await tx.parcel.deleteMany({ where: { test: true } });
      await this.done(tx, who, 'parcel.test_removed', 'parcel:*');
      return { removed: n.count };
    });
  }

  // ================================================================ message log
  async messages(who: AuthUser, q: MessageListQueryDto) {
    requireLevel(who, 'messages', 'view');
    const where: Prisma.MessageLogWhereInput = {
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.kind ? { kind: q.kind as Prisma.EnumMessageKindFilter['equals'] } : {}),
      ...(q.dealerId ? { dealerId: q.dealerId } : {}),
      ...(dayRange(q.from, q.to) ? { date: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ to: { contains: q.q } }, { text: { contains: q.q, mode: 'insensitive' } }, { ref: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.messageLog.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...skipTake(q), include: { dealer: { select: { name: true } } } }),
      this.prisma.messageLog.count({ where }),
    ]);
    return toPage(rows, total, q);
  }

  logMessage(who: AuthUser, dto: MessageDto) {
    requireLevel(who, 'messages', 'edit');
    return this.prisma.tx(async (tx) => {
      const m = await tx.messageLog.create({ data: { ...dto, date: toDbDate(dto.date), dealerId: dto.dealerId ?? null, sentById: who.userId } });
      await this.done(tx, who, 'message.logged', `message:${m.id}`);
      return m;
    });
  }

  static money(who: AuthUser) {
    return seesCost(who);
  }
}
