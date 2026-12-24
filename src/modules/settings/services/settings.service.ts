/**
 * Settings that the app keeps outside the business records:
 *   custom fields   extra fields on products, suppliers, dealers, shipments and factory orders
 *   account heads   the company's own expense and income heads (Rent, Bank charges…)
 *   courier         default courier, auto-booking, test mode (keys are never part of it)
 *   messaging       WhatsApp / SMS modes, automatic messages, reminder days and templates
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireAdmin, requireLevel } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type {
  AccountHeadDto, CourierSettingsDto, FieldDto, FieldListQueryDto, HeadListQueryDto, MessagingSettingsDto,
} from '../dto/settings.dto.js';

const COURIER_DEFAULT: CourierSettingsDto = { provider: 'manual', autoBook: false, testMode: false };
const MESSAGING_DEFAULT: MessagingSettingsDto = { whatsapp: 'link', sms: 'off', auto: {}, reminderDays: 7, templates: {}, testMode: false };

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ================================================================ custom fields
  /** Anyone signed in: every form that shows custom fields needs them. */
  fields(q: FieldListQueryDto) {
    return this.prisma.fieldDef.findMany({ where: q.entity ? { entity: q.entity } : {}, orderBy: [{ entity: 'asc' }, { position: 'asc' }, { label: 'asc' }] });
  }

  addField(who: AuthUser, dto: FieldDto) {
    requireAdmin(who);
    return this.prisma.tx(async (tx) => {
      const same = await tx.fieldDef.findFirst({ where: { entity: dto.entity, label: { equals: dto.label, mode: 'insensitive' } }, select: { id: true } });
      if (same) throw DomainError.conflict(`There is already a field called ${dto.label}.`, { field: 'label' }, 'DUPLICATE');
      const last = await tx.fieldDef.aggregate({ where: { entity: dto.entity }, _max: { position: true } });
      const f = await tx.fieldDef.create({ data: { ...dto, options: dto.type === 'select' ? dto.options : [], position: (last._max.position ?? -1) + 1 } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'field.added', target: `field:${f.id}`, detail: { entity: f.entity, label: f.label } });
      return f;
    });
  }

  /** Values already typed into records stay in their `custom` JSON, unseen until a field with that id returns. */
  removeField(who: AuthUser, id: string) {
    requireAdmin(who);
    return this.prisma.tx(async (tx) => {
      try {
        await tx.fieldDef.delete({ where: { id } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw DomainError.notFound('That field');
        throw e;
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'field.removed', target: `field:${id}` });
      return { ok: true as const };
    });
  }

  // ================================================================ account heads
  heads(who: AuthUser, q: HeadListQueryDto) {
    requireLevel(who, ['expenses', 'cashbook', 'accounts'], 'view');
    return this.prisma.accountHead.findMany({
      where: { ...(q.group ? { group: q.group } : {}), ...(q.archived !== undefined ? { archived: q.archived } : {}) },
      orderBy: [{ archived: 'asc' }, { name: 'asc' }],
    });
  }

  /**
   * Create, or rename: expenses and regular accounts keep their head by name, so they are renamed with
   * it, and so are the company costs on bills that are not final yet.
   */
  saveHead(who: AuthUser, dto: AccountHeadDto, id?: string) {
    requireLevel(who, ['expenses', 'accounts'], 'edit');
    return this.prisma.tx(async (tx) => {
      const clash = await tx.accountHead.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (clash) throw DomainError.conflict('There is already an account with that name.', { field: 'name' }, 'DUPLICATE');
      let head;
      if (id) {
        const cur = await tx.accountHead.findUnique({ where: { id } });
        if (!cur) throw DomainError.notFound('That account');
        head = await tx.accountHead.update({ where: { id }, data: dto });
        if (cur.name !== dto.name) {
          await tx.expense.updateMany({ where: { head: cur.name }, data: { head: dto.name } });
          await tx.expenseAccount.updateMany({ where: { head: cur.name }, data: { head: dto.name } });
          // bills not yet final book their costs under the new name; final bills keep the head as booked (docs 14 §7)
          await tx.invoiceOfficeCost.updateMany({ where: { head: cur.name, invoice: { status: { not: 'final' } } }, data: { head: dto.name } });
        }
      } else {
        head = await tx.accountHead.create({ data: dto });
      }
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: id ? 'head.updated' : 'head.created', target: `head:${head.id}`, detail: { name: head.name } });
      return head;
    });
  }

  /** Archived heads are not offered for new records; old records keep them. */
  archiveHead(who: AuthUser, id: string, archived: boolean) {
    requireLevel(who, ['expenses', 'accounts'], 'edit');
    return this.prisma.tx(async (tx) => {
      const cur = await tx.accountHead.findUnique({ where: { id }, select: { id: true } });
      if (!cur) throw DomainError.notFound('That account');
      const head = await tx.accountHead.update({ where: { id }, data: { archived } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: archived ? 'head.archived' : 'head.restored', target: `head:${id}` });
      return head;
    });
  }

  // ================================================================ courier and messaging
  async courier(who: AuthUser): Promise<CourierSettingsDto> {
    requireLevel(who, ['courier', 'sell', 'deliveries'], 'view');
    const co = await this.prisma.company.findUnique({ where: { id: 1 }, select: { courierSettings: true } });
    return { ...COURIER_DEFAULT, ...((co?.courierSettings ?? {}) as Partial<CourierSettingsDto>) };
  }

  saveCourier(who: AuthUser, dto: CourierSettingsDto) {
    requireAdmin(who);
    if (dto.enabled && !dto.enabled.includes(dto.provider)) dto.enabled = [dto.provider, ...dto.enabled];
    return this.saveCompanyJson(who, 'courierSettings', dto, 'courier.settings');
  }

  async messaging(who: AuthUser): Promise<MessagingSettingsDto & { lastReminderRun?: string }> {
    requireLevel(who, ['messages', 'sell', 'dealers'], 'view');
    const co = await this.prisma.company.findUnique({ where: { id: 1 }, select: { messagingSettings: true } });
    return { ...MESSAGING_DEFAULT, ...((co?.messagingSettings ?? {}) as Partial<MessagingSettingsDto>) };
  }

  saveMessaging(who: AuthUser, dto: MessagingSettingsDto) {
    requireAdmin(who);
    return this.prisma.tx(async (tx) => {
      // the reminder job's bookkeeping is the server's, not the form's
      const cur = await tx.company.findUnique({ where: { id: 1 }, select: { messagingSettings: true } });
      const last = (cur?.messagingSettings as { lastReminderRun?: string } | null)?.lastReminderRun;
      const value = { ...dto, ...(last ? { lastReminderRun: last } : {}) };
      await tx.company.update({ where: { id: 1 }, data: { messagingSettings: value as Prisma.InputJsonValue } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action: 'messaging.settings', target: 'company:1' });
      return value;
    });
  }

  private saveCompanyJson<T extends object>(who: AuthUser, column: 'courierSettings', value: T, action: string) {
    return this.prisma.tx(async (tx) => {
      await tx.company.update({ where: { id: 1 }, data: { [column]: value as Prisma.InputJsonValue } });
      await bumpBooksVersion(tx);
      await this.audit.inTx(tx, who, { action, target: 'company:1' });
      return value;
    });
  }
}
