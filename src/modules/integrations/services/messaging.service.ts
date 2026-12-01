/**
 * Sending WhatsApp (Cloud API) and SMS through the app's adapters (src/shared/messaging), and
 * logging every message in the message log – sent or failed – so the Messages screen shows it.
 * Test mode (company setting or per request) sends nothing and logs the message as a test.
 */
import { Injectable } from '@nestjs/common';
import { requireAdmin, requireLevel } from '../../../common/access.js';
import { toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { bumpBooksVersion } from '../../../infra/prisma/counters.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { receivables } from '../../../shared/domain/calc/dealers.js';
import { addDays, fdate, tk, todayISO } from '../../../shared/domain/format.js';
import type { MessageChannel, MessagingSettings } from '../../../shared/domain/types.js';
import { DEFAULT_TEMPLATES, MESSAGING_FIELDS, MessagingError, renderTemplate, sendMessage } from '../../../shared/messaging/index.js';
import { BooksService } from '../../books/books.service.js';
import { roleOf, type AuthUser } from '../../auth/types/auth-context.js';
import { isEditor } from '../../roles/domain/permissions.js';
import type { MessagingKeysDto, SendDto } from '../dto/integrations.dto.js';
import { timedFetch } from './courier.service.js';
import { IntegrationKeysService } from './integration-keys.service.js';

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keys: IntegrationKeysService,
    private readonly books: BooksService,
  ) {}

  keyHints(who: AuthUser) {
    requireAdmin(who);
    return this.keys.messagingHints();
  }

  saveKeys(who: AuthUser, dto: MessagingKeysDto) {
    requireAdmin(who);
    return this.keys.save(who, 'messaging', dto.channel, MESSAGING_FIELDS[dto.channel], dto.values, dto.clear);
  }

  async send(who: AuthUser, dto: SendDto) {
    if (!isEditor(roleOf(who))) throw DomainError.forbidden('Your role is view-only.');
    const c = await this.prisma.company.findUnique({ where: { id: 1 }, select: { messagingSettings: true } });
    const settings = (c?.messagingSettings ?? {}) as Partial<MessagingSettings>;
    const test = !!settings.testMode || dto.test;
    const log = (status: 'sent' | 'failed', providerMessageId: string | null, error?: string) =>
      this.prisma.tx(async (tx) => {
        const row = await tx.messageLog.create({
          data: {
            date: toDbDate(todayISO()), kind: dto.kind, channel: dto.channel, to: dto.to, dealerId: dto.dealerId ?? null, name: dto.name ?? null, text: dto.text,
            status, error: error ?? null, ref: dto.ref ?? null, test, providerMessageId, sentById: who.userId,
          },
        });
        await bumpBooksVersion(tx);
        return row;
      });
    try {
      const id = await sendMessage(dto.channel, await this.keys.messagingKeys(dto.channel, test), dto.to, dto.text, timedFetch);
      const row = await log('sent', id || null);
      return { id: row.id, providerMessageId: id, test };
    } catch (e) {
      const message = e instanceof MessagingError ? e.message : e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'The gateway did not answer in time.' : null;
      if (!message) throw e;
      await log('failed', null, message); // the failure stays visible in the message log
      throw new DomainError(502, message, { channel: dto.channel }, 'PROVIDER_FAILED');
    }
  }

  /**
   * Payment reminders (docs 06 §6.4), the same rules as the app's daily reminders: every overdue
   * dealer whose oldest bill is at least `reminderDays` past due and who had no reminder (not failed)
   * in the last `reminderDays` days, on the channels set for "Due reminder" that send by themselves
   * (WhatsApp in link mode needs a person, so it is skipped unless in test mode).
   * dryRun → only the list. Otherwise sends, logs each message, and records today as the last run.
   */
  async reminders(who: AuthUser, dryRun: boolean) {
    requireLevel(who, 'messages', dryRun ? 'view' : 'edit');
    const db = await this.books.get();
    const s = { whatsapp: 'link', sms: 'off', auto: {}, reminderDays: 3, templates: {}, testMode: true, ...db.company.messaging } as MessagingSettings;
    const on: MessageChannel[] = [...(s.whatsapp !== 'off' ? ['whatsapp' as const] : []), ...(s.sms !== 'off' ? ['sms' as const] : [])];
    const channels = (s.auto.reminder ?? []).filter((c) => on.includes(c) && !(c === 'whatsapp' && s.whatsapp === 'link' && !s.testMode));
    const today = todayISO();
    const since = addDays(today, -s.reminderDays);
    const template = s.templates.reminder || DEFAULT_TEMPLATES.reminder;
    const list = receivables(db)
      .rows.filter((r) => r.overdue && r.dealer.phone && !(r.days !== null && r.days > -s.reminderDays))
      .filter((r) => !(db.messages ?? []).some((m) => m.dealerId === r.dealer.id && m.kind === 'reminder' && m.status !== 'failed' && m.date > since))
      .map((r) => {
        const oldest = r.open.find((x) => x.date) ?? r.open[0];
        const text = renderTemplate(template, {
          dealer: r.dealer.name, company: db.company.name, ref: oldest?.label ?? '', amount: tk(r.due), paid: '', due: tk(r.due), balance: tk(r.due), items: '',
          date: oldest?.date ? fdate(oldest.date) : '', valid: '', receiver: '',
        });
        return { dealerId: r.dealer.id, name: r.dealer.name, phone: r.dealer.phone, due: r.due, status: r.statusText, ref: oldest?.id ?? null, text };
      });
    if (dryRun) return { dryRun, channels, reminderDays: s.reminderDays, lastRun: s.lastReminderRun ?? null, items: list, sent: 0, failed: 0 };
    if (!channels.length) throw DomainError.badRequest('No channel sends due reminders by itself. Choose WhatsApp (cloud) or SMS for "Due reminder" in Messages settings.');

    let sent = 0;
    let failed = 0;
    for (const r of list) {
      for (const channel of channels) {
        try {
          await this.send(who, { channel, to: r.phone, text: r.text, kind: 'reminder', dealerId: r.dealerId, name: r.name, ref: r.ref ?? undefined, test: false });
          sent++;
        } catch (e) {
          if (!(e instanceof DomainError) || e.status !== 502) throw e;
          failed++; // logged as failed by send(); the next run tries again
        }
      }
    }
    await this.prisma.tx(async (tx) => {
      const c = await tx.company.findUnique({ where: { id: 1 }, select: { messagingSettings: true } });
      await tx.company.update({ where: { id: 1 }, data: { messagingSettings: { ...((c?.messagingSettings ?? {}) as object), lastReminderRun: today } } });
      await bumpBooksVersion(tx);
    });
    return { dryRun, channels, reminderDays: s.reminderDays, lastRun: today, items: list, sent, failed };
  }

  /**
   * WhatsApp delivery receipts (docs 06 §6.4): Meta reports each message as sent, delivered, read or
   * failed. Our log keeps sent / opened / failed; "delivered" stays sent.
   */
  async fromWhatsappStatus(providerMessageId: string, status: string, error?: string) {
    const to = status === 'read' ? 'opened' : status === 'failed' ? 'failed' : status === 'sent' || status === 'delivered' ? 'sent' : null;
    if (!to) return 0;
    const r = await this.prisma.messageLog.updateMany({
      where: { providerMessageId, channel: 'whatsapp', ...(to === 'sent' ? { status: { in: ['queued'] } } : {}) },
      data: { status: to, ...(to === 'failed' ? { error: (error ?? 'WhatsApp could not deliver it.').slice(0, 500) } : {}) },
    });
    if (r.count) await this.prisma.tx((tx) => bumpBooksVersion(tx));
    return r.count;
  }
}
