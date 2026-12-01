/**
 * Webhooks from outside services (docs 06 §6.3–6.4). Public routes, so each one proves who is
 * calling before anything changes:
 *   couriers   a long random key in the URL (COURIER_WEBHOOK_KEY), compared in constant time
 *   WhatsApp   Meta's HMAC-SHA256 signature of the raw body with WHATSAPP_APP_SECRET; the GET
 *              handshake answers only with WHATSAPP_VERIFY_TOKEN
 * Unknown parcels and messages are acknowledged (200) so the provider doesn't retry for ever; the
 * poller (POST /parcels/refresh) stays as the backup.
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../../../common/errors/domain.error.js';
import { loadEnv } from '../../../core/config/env.js';
import type { CourierProvider } from '../../../shared/domain/types.js';
import { CourierService } from '../../integrations/services/courier.service.js';
import { MessagingService } from '../../integrations/services/messaging.service.js';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

@Injectable()
export class HooksService {
  private readonly logger = new Logger('Hooks');
  private readonly env = loadEnv();

  constructor(
    private readonly courier: CourierService,
    private readonly messaging: MessagingService,
  ) {}

  /** Steadfast, Pathao and RedX post different shapes; take the consignment and status from any of them. */
  async courierEvent(provider: CourierProvider, key: string, body: Record<string, unknown>) {
    if (!this.env.COURIER_WEBHOOK_KEY || !same(key, this.env.COURIER_WEBHOOK_KEY)) throw DomainError.notFound('This address');
    const consignment = str(body.consignment_id) || str(body.consignmentId) || str(body.tracking_code) || str(body.tracking_id) || str(body.trackingCode);
    const raw = str(body.status) || str(body.order_status) || str(body.delivery_status) || str(body.event).replace(/^order\./, '');
    if (!consignment || !raw) return { ok: true, ignored: 'no consignment or status' };
    const result = await this.courier.fromWebhook(provider, consignment, raw.slice(0, 60));
    this.logger.log({ provider, known: result.known }, 'Courier webhook');
    return result;
  }

  /** Meta's subscription handshake. */
  whatsappVerify(mode: string | undefined, token: string | undefined, challenge: string | undefined): string {
    if (!this.env.WHATSAPP_VERIFY_TOKEN) throw DomainError.notFound('This address');
    if (mode !== 'subscribe' || !token || !same(token, this.env.WHATSAPP_VERIFY_TOKEN) || !challenge) throw DomainError.forbidden('The verify token does not match.');
    return challenge;
  }

  async whatsappEvent(raw: Buffer | undefined, signature: string | undefined, body: { entry?: { changes?: { value?: { statuses?: { id?: string; status?: string; errors?: { title?: string; message?: string }[] }[] } }[] }[] }) {
    const secret = this.env.WHATSAPP_APP_SECRET;
    if (!secret) throw DomainError.notFound('This address');
    const expected = 'sha256=' + createHmac('sha256', secret).update(raw ?? Buffer.alloc(0)).digest('hex');
    if (!raw || !signature || !same(signature, expected)) throw DomainError.unauthorized('The signature does not match.');
    let updated = 0;
    for (const e of body.entry ?? [])
      for (const c of e.changes ?? [])
        for (const s of c.value?.statuses ?? []) {
          if (!s.id || !s.status) continue;
          const err = s.errors?.[0];
          updated += await this.messaging.fromWhatsappStatus(s.id, s.status, err ? (err.message ?? err.title) : undefined);
        }
    return { ok: true, updated };
  }
}
