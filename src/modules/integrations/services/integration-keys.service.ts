/**
 * Courier and WhatsApp/SMS keys (docs 05 §5.6, 06 §6.1):
 *   - the server's environment wins (STEADFAST_*, PATHAO_*, REDX_*, WHATSAPP_*, SMS_*), reported as fromServer;
 *   - otherwise what an admin saved, encrypted with SECRETS_KEY (IntegrationSecret.box);
 *   - the settings screen only ever gets hints ("•••• 1234"), plus values that are not secret.
 * Saving and clearing write an audit entry without the values.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { loadEnv } from '../../../core/config/env.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { SecretBox } from '../../../infra/crypto/secret-box.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { COURIER_PROVIDERS, FIELDS, type CourierKeys } from '../../../shared/courier/index.js';
import { MESSAGING_FIELDS, type MessagingKeys } from '../../../shared/messaging/index.js';
import type { CourierProvider, MessageChannel } from '../../../shared/domain/types.js';
import type { AuthUser } from '../../auth/types/auth-context.js';

type Plain = Record<string, string>;
const hint = (x?: string) => (x ? `•••• ${x.slice(-4)}` : '');
const PUBLIC_COURIER = new Set(['baseUrl', 'storeId', 'username']);

@Injectable()
export class IntegrationKeysService {
  private readonly env = loadEnv();
  private readonly box = SecretBox.fromEnv(this.env);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private envCourier(p: CourierProvider): Plain | undefined {
    const e = this.env;
    const all: Partial<Record<CourierProvider, Record<string, string | undefined>>> = {
      steadfast: { apiKey: e.STEADFAST_API_KEY, secretKey: e.STEADFAST_SECRET_KEY, baseUrl: e.STEADFAST_BASE_URL },
      pathao: { apiKey: e.PATHAO_CLIENT_ID, secretKey: e.PATHAO_CLIENT_SECRET, username: e.PATHAO_USERNAME, password: e.PATHAO_PASSWORD, storeId: e.PATHAO_STORE_ID, baseUrl: e.PATHAO_BASE_URL },
      redx: { apiKey: e.REDX_TOKEN, baseUrl: e.REDX_BASE_URL },
    };
    const v = all[p];
    if (!v || !Object.entries(v).some(([k, x]) => k !== 'baseUrl' && x)) return undefined;
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x)) as Plain;
  }

  private envMessaging(ch: MessageChannel): Plain | undefined {
    const e = this.env;
    const v = ch === 'whatsapp' ? { token: e.WHATSAPP_TOKEN, phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID, template: e.WHATSAPP_TEMPLATE, language: e.WHATSAPP_TEMPLATE_LANGUAGE } : { apiKey: e.SMS_API_KEY, senderId: e.SMS_SENDER_ID, gateway: e.SMS_GATEWAY };
    return Object.values(v).some(Boolean) ? (Object.fromEntries(Object.entries(v).filter(([, x]) => x)) as Plain) : undefined;
  }

  private async saved(kind: 'courier' | 'messaging', provider: string): Promise<Plain> {
    const row = await this.prisma.integrationSecret.findUnique({ where: { kind_provider: { kind, provider } } });
    return row ? this.box.open<Plain>(row.box) : {};
  }

  async courierKeys(p: CourierProvider, test: boolean): Promise<CourierKeys> {
    const keys = this.envCourier(p) ?? (FIELDS[p].length ? await this.saved('courier', p) : {});
    return { provider: p, ...keys, test };
  }

  async messagingKeys(ch: MessageChannel, test: boolean): Promise<MessagingKeys> {
    return { ...(this.envMessaging(ch) ?? (await this.saved('messaging', ch))), test };
  }

  /** What the settings screen shows per courier: hints, configured, fromServer. */
  async courierHints() {
    const out: Record<string, { hints: Plain; configured: boolean; fromServer: boolean; fields: (typeof FIELDS)[CourierProvider] }> = {};
    for (const p of COURIER_PROVIDERS) {
      const env = this.envCourier(p);
      const k = env ?? (FIELDS[p].length ? await this.saved('courier', p) : {});
      const hints: Plain = {};
      for (const f of FIELDS[p]) hints[f.key] = PUBLIC_COURIER.has(f.key) ? k[f.key] || '' : hint(k[f.key]);
      out[p] = { hints, configured: FIELDS[p].every((f) => f.key === 'baseUrl' || !!k[f.key]), fromServer: !!env, fields: FIELDS[p] };
    }
    return out;
  }

  async messagingHints() {
    const out: Record<string, { hints: Plain; configured: boolean; fromServer: boolean; fields: (typeof MESSAGING_FIELDS)[MessageChannel] }> = {};
    for (const ch of ['whatsapp', 'sms'] as MessageChannel[]) {
      const env = this.envMessaging(ch);
      const k = env ?? (await this.saved('messaging', ch));
      const hints: Plain = {};
      for (const f of MESSAGING_FIELDS[ch]) hints[f.key] = f.secret ? hint(k[f.key]) : k[f.key] || '';
      out[ch] = { hints, configured: ch === 'whatsapp' ? !!(k.token && k.phoneNumberId) : !!(k.apiKey && k.senderId), fromServer: !!env, fields: MESSAGING_FIELDS[ch] };
    }
    return out;
  }

  /** Save keys: an empty box keeps the saved value (baseUrl can be emptied); `clear` removes them all. */
  async save(who: AuthUser, kind: 'courier' | 'messaging', provider: string, fields: { key: string }[], values: Plain, clear: boolean) {
    const cur = await this.saved(kind, provider);
    const next: Plain = {};
    if (!clear) for (const f of fields) {
      const v = (values[f.key] ?? '').trim() || (f.key === 'baseUrl' ? '' : cur[f.key] || '');
      if (v) next[f.key] = v;
    }
    const hints: Plain = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, PUBLIC_COURIER.has(k) || k === 'phoneNumberId' || k === 'senderId' || k === 'gateway' ? v : hint(v)]));
    await this.prisma.tx(async (tx) => {
      if (clear || !Object.keys(next).length) await tx.integrationSecret.deleteMany({ where: { kind, provider } });
      else {
        const data = { box: this.box.seal(next), hints: hints as Prisma.InputJsonValue, updatedBy: who.userId };
        await tx.integrationSecret.upsert({ where: { kind_provider: { kind, provider } }, create: { kind, provider, ...data }, update: data });
      }
      // never the values: only which keys changed
      await this.audit.inTx(tx, who, { action: `${kind}.keys.${clear ? 'removed' : 'saved'}`, target: `${kind}:${provider}`, detail: { keys: Object.keys(next) } });
    });
    return { ok: true };
  }
}
