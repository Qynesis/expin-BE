import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  AreasSchema, BookSchema, CourierKeysSchema, MessagingKeysSchema, ProviderSchema, SendSchema, StatusSchema, TrackSchema,
  type BookDto, type CourierKeysDto, type MessagingKeysDto, type SendDto,
} from '../dto/integrations.dto.js';
import { CourierService } from '../services/courier.service.js';
import { MessagingService } from '../services/messaging.service.js';

type B<T extends z.ZodType> = z.infer<T>;

/**
 * Courier (Steadfast, Pathao, RedX; manual and demo) and WhatsApp/SMS. Keys: server env first,
 * then what an admin saved (encrypted); only hints ever come back. Test mode never calls out.
 *
 * GET  /api/v1/courier/keys                admin: per courier { hints, configured, fromServer, fields }
 * PUT  /api/v1/courier/keys                admin: { provider, values, clear? } (empty box keeps the saved value)
 * POST /api/v1/courier/book                editor: BookRequest (+ save, invoiceId, dealerId) → { consignmentId, trackingCode, trackingUrl, status, charge?, parcelId? }
 * POST /api/v1/courier/status              { provider?, consignmentId, test? } → { status }
 * POST /api/v1/courier/track               { provider?, code, test? }
 * POST /api/v1/courier/areas               { provider?, parentId } → { areas }   (Pathao city → zone, RedX areas)
 * POST /api/v1/courier/balance             { provider? } → { balance }
 * POST /api/v1/courier/test                admin: { provider? } → { message }    checks the keys work
 * POST /api/v1/parcels/:id/refresh         ask the courier now; a change adds a dated event
 * POST /api/v1/parcels/refresh             "Update all statuses": every parcel still on its way → { checked, changed, failed[] }
 * POST /api/v1/messages/reminders?dryRun   due reminders: dryRun=true lists who would get one (messages view);
 *                                          otherwise sends them on the reminder channels (messages edit)
 * GET  /api/v1/messages/keys               admin: WhatsApp and SMS { hints, configured, fromServer, fields }
 * PUT  /api/v1/messages/keys               admin: { channel, values, clear? }
 * POST /api/v1/messages/send               editor: { channel, to, text, kind?, dealerId?, name?, ref?, test? } → logged, sent or failed
 */
@Controller()
export class IntegrationsController {
  constructor(
    private readonly courier: CourierService,
    private readonly messaging: MessagingService,
  ) {}

  @Get('courier/keys') courierKeys(@Ctx() w: AuthUser) {
    return this.courier.keyHints(w);
  }
  @Put('courier/keys') saveCourierKeys(@Ctx() w: AuthUser, @Body({ schema: CourierKeysSchema }) b: CourierKeysDto) {
    return this.courier.saveKeys(w, b);
  }
  @Post('courier/book') book(@Ctx() w: AuthUser, @Body({ schema: BookSchema }) b: BookDto) {
    return this.courier.book(w, b);
  }
  @Post('courier/status') @HttpCode(200) status(@Ctx() w: AuthUser, @Body({ schema: StatusSchema }) b: B<typeof StatusSchema>) {
    return this.courier.status(w, b.provider, b.consignmentId, b.test);
  }
  @Post('courier/track') @HttpCode(200) track(@Ctx() w: AuthUser, @Body({ schema: TrackSchema }) b: B<typeof TrackSchema>) {
    return this.courier.track(w, b.provider, b.code, b.test);
  }
  @Post('courier/areas') @HttpCode(200) areas(@Ctx() w: AuthUser, @Body({ schema: AreasSchema }) b: B<typeof AreasSchema>) {
    return this.courier.areas(w, b.provider, b.parentId);
  }
  @Post('courier/balance') @HttpCode(200) balance(@Ctx() w: AuthUser, @Body({ schema: ProviderSchema }) b: B<typeof ProviderSchema>) {
    return this.courier.balance(w, b.provider);
  }
  @Post('courier/test') @HttpCode(200) test(@Ctx() w: AuthUser, @Body({ schema: ProviderSchema }) b: B<typeof ProviderSchema>) {
    return this.courier.test(w, b.provider);
  }
  @Post('parcels/:id/refresh') @HttpCode(200) refresh(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.courier.refresh(w, id);
  }

  @Get('messages/keys') messagingKeys(@Ctx() w: AuthUser) {
    return this.messaging.keyHints(w);
  }
  @Put('messages/keys') saveMessagingKeys(@Ctx() w: AuthUser, @Body({ schema: MessagingKeysSchema }) b: MessagingKeysDto) {
    return this.messaging.saveKeys(w, b);
  }
  @Post('messages/send') send(@Ctx() w: AuthUser, @Body({ schema: SendSchema }) b: SendDto) {
    return this.messaging.send(w, b);
  }

  @Post('parcels/refresh') @HttpCode(200) refreshAll(@Ctx() w: AuthUser) {
    return this.courier.refreshAll(w);
  }
  @Post('messages/reminders') @HttpCode(200) reminders(@Ctx() w: AuthUser, @Query({ schema: z.object({ dryRun: z.enum(['true', 'false']).default('true') }) }) q: { dryRun: 'true' | 'false' }) {
    return this.messaging.reminders(w, q.dryRun === 'true');
  }
}
