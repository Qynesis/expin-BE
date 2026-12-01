/**
 * Booking and tracking parcels with Steadfast, Pathao and RedX through the app's own adapters
 * (src/shared/courier). Test mode – the company's courier setting, or a sample parcel – always
 * simulates and never calls a courier. Provider failures become 502 with the courier's message.
 */
import { Injectable } from '@nestjs/common';
import { requireAdmin, requireLevel } from '../../../common/access.js';
import { toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { d } from '../../../common/money.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  bookParcel, COURIER_PROVIDERS, CourierError, courierAreas, courierBalance, FIELDS, parcelStatus, testCourier, trackParcel, type CourierKeys,
} from '../../../shared/courier/index.js';
import { todayISO } from '../../../shared/domain/format.js';
import type { CourierProvider, CourierSettings } from '../../../shared/domain/types.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { isEditor } from '../../roles/domain/permissions.js';
import type { BookDto, CourierKeysDto } from '../dto/integrations.dto.js';
import { IntegrationKeysService } from './integration-keys.service.js';

/** Outgoing calls: 15-second timeout (docs 06 §6.1). */
export const timedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) });

@Injectable()
export class CourierService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keys: IntegrationKeysService,
    private readonly audit: AuditService,
  ) {}

  private async settings(): Promise<Partial<CourierSettings>> {
    const c = await this.prisma.company.findUnique({ where: { id: 1 }, select: { courierSettings: true } });
    return (c?.courierSettings ?? {}) as Partial<CourierSettings>;
  }

  /** Keys for the asked courier (or the default), simulated in test mode. */
  private async run<T>(asked: CourierProvider | undefined, fn: (k: CourierKeys) => Promise<T>, test?: boolean): Promise<T> {
    const s = await this.settings();
    const provider = asked && COURIER_PROVIDERS.includes(asked) ? asked : (s.provider ?? 'demo');
    const k = await this.keys.courierKeys(provider, !!s.testMode || test === true);
    try {
      return await fn(k);
    } catch (e) {
      if (e instanceof CourierError) throw new DomainError(502, e.message, { provider }, 'PROVIDER_FAILED');
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new DomainError(502, `${provider} did not answer in time. Please try again.`, { provider }, 'PROVIDER_FAILED');
      throw e;
    }
  }

  private requireEditor(who: AuthUser) {
    if (!isEditor(roleOf(who))) throw DomainError.forbidden('Your role is view-only.');
  }

  keyHints(who: AuthUser) {
    requireAdmin(who);
    return this.keys.courierHints();
  }

  saveKeys(who: AuthUser, dto: CourierKeysDto) {
    requireAdmin(who);
    return this.keys.save(who, 'courier', dto.provider, FIELDS[dto.provider], dto.values, dto.clear);
  }

  /** Book with the courier; with `save`, also keep it as a parcel in our books, linked to the bill. */
  async book(who: AuthUser, dto: BookDto) {
    this.requireEditor(who);
    const { provider, save, invoiceId, dealerId, ...req } = dto;
    const s = await this.settings();
    const used = provider ?? s.provider ?? 'demo';
    const result = await this.run(provider, (k) => bookParcel(k, req, timedFetch));
    if (!save) return result;
    return this.prisma.tx(async (tx) => {
      const parcel = await tx.parcel.create({
        data: {
          date: toDbDate(todayISO()), invoiceId: invoiceId ?? null, dealerId: dealerId ?? null, provider: used, consignmentId: result.consignmentId, trackingCode: result.trackingCode,
          trackingUrl: result.trackingUrl, status: result.status, cod: d(req.cod), recipientName: req.name, phone: req.phone, address: req.address, note: req.note,
          weight: req.weight == null ? null : d(req.weight), areaName: req.areaName ?? null, charge: result.charge == null ? null : d(result.charge), reference: req.invoice, test: !!s.testMode,
          events: { create: [{ date: toDbDate(todayISO()), status: result.status }] },
        },
      });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'parcel.booked', target: `parcel:${parcel.id}`, detail: { provider: used, ref: req.invoice } });
      return { ...result, parcelId: parcel.id };
    });
  }

  async status(who: AuthUser, provider: CourierProvider | undefined, id: string, test?: boolean) {
    requireLevel(who, ['courier', 'deliveries', 'sell'], 'view');
    return { status: await this.run(provider, (k) => parcelStatus(k, id, timedFetch), test) };
  }

  track(who: AuthUser, provider: CourierProvider | undefined, code: string, test?: boolean) {
    requireLevel(who, ['courier', 'deliveries', 'sell'], 'view');
    return this.run(provider, (k) => trackParcel(k, code, timedFetch), test);
  }

  async areas(who: AuthUser, provider: CourierProvider | undefined, parentId: string) {
    requireLevel(who, ['courier', 'deliveries', 'sell'], 'view');
    return { areas: await this.run(provider, (k) => courierAreas(k, parentId, timedFetch)) };
  }

  async balance(who: AuthUser, provider: CourierProvider | undefined) {
    requireLevel(who, ['courier'], 'view');
    return { balance: await this.run(provider, (k) => courierBalance(k, timedFetch)) };
  }

  async test(who: AuthUser, provider: CourierProvider | undefined) {
    requireAdmin(who);
    return { message: await this.run(provider, (k) => testCourier(k, timedFetch)) };
  }

  /** Ask the courier for a saved parcel's status now; a change is recorded with a dated event. */
  async refresh(who: AuthUser, parcelId: string) {
    requireLevel(who, ['courier', 'deliveries'], 'view');
    const p = await this.prisma.parcel.findUnique({ where: { id: parcelId } });
    if (!p) throw DomainError.notFound('That parcel');
    if (p.provider === 'manual') return { status: p.status, changed: false };
    const status = await this.run(p.provider as CourierProvider, (k) => parcelStatus(k, p.consignmentId, timedFetch), p.test);
    const changed = status !== p.status;
    if (changed) {
      await this.prisma.tx(async (tx) => {
        await tx.parcel.update({ where: { id: p.id }, data: { status, lastPolledAt: new Date() } });
        await tx.parcelEvent.create({ data: { parcelId: p.id, date: toDbDate(todayISO()), status } });
        await bumpBooksVersion(tx);
      });
    } else await this.prisma.parcel.update({ where: { id: p.id }, data: { lastPolledAt: new Date() } });
    return { status, changed };
  }

  /**
   * "Update all statuses": ask the couriers about every parcel that is still on its way, four at a
   * time. One courier failing doesn't stop the rest; failures are listed. Manual parcels are skipped.
   */
  async refreshAll(who: AuthUser) {
    requireLevel(who, ['courier', 'deliveries'], 'view');
    const open = await this.prisma.parcel.findMany({ where: { provider: { not: 'manual' } }, select: { id: true, status: true, consignmentId: true }, orderBy: { date: 'asc' } });
    const todo = open.filter((p) => !isFinalStatus(p.status) && p.consignmentId);
    const failed: { parcelId: string; consignmentId: string; error: string }[] = [];
    let changed = 0;
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(
        todo.slice(i, i + 4).map(async (p) => {
          try {
            if ((await this.refresh(who, p.id)).changed) changed++;
          } catch (e) {
            failed.push({ parcelId: p.id, consignmentId: p.consignmentId, error: e instanceof Error ? e.message : 'Failed' });
          }
        }),
      );
    }
    return { checked: todo.length, changed, failed };
  }

  /** A courier webhook (docs 06 §6.3): the courier tells us a parcel's new status. */
  async fromWebhook(provider: CourierProvider, consignmentId: string, status: string) {
    const p = await this.prisma.parcel.findFirst({ where: { provider, OR: [{ consignmentId }, { trackingCode: consignmentId }] } });
    if (!p) return { ok: true, known: false };
    if (p.status === status) return { ok: true, known: true, changed: false };
    await this.prisma.tx(async (tx) => {
      await tx.parcel.update({ where: { id: p.id }, data: { status, lastPolledAt: new Date() } });
      await tx.parcelEvent.create({ data: { parcelId: p.id, date: toDbDate(todayISO()), status } });
      await bumpBooksVersion(tx);
    });
    return { ok: true, known: true, changed: true };
  }
}

/** Delivered, returned or cancelled: nothing more will happen (same rule as the app's parcel list). */
export const isFinalStatus = (s: string): boolean => /^(delivered|partial_delivered|cancel|returned|return|paid_return)/.test(s) && !s.endsWith('approval_pending');
