import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { pageFields } from '../../../common/ledger.js';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  CloseRemainderSchema, DeliveryListQuery, DeliverySchema, ReturnListQuery, ReturnSchema,
  type CloseRemainderDto, type DeliveryDto, type DeliveryListQueryDto, type ReturnDto, type ReturnListQueryDto,
} from '../dto/sales.dto.js';
import { DeliveryService } from '../services/delivery.service.js';

const PendingQuery = z.object({ ...pageFields, dealerId: uuid.optional() });

/**
 * Delivery and returns (docs 04 §4.3, §4.4). Screen: deliveries.
 *
 * GET    /api/v1/deliveries/pending              the queue: bills with goods still to go, oldest first
 * GET    /api/v1/deliveries/loading-list         per item: still to go, stock, bills, short
 * GET    /api/v1/deliveries                      ?invoiceId&dealerId&tripId&cancelled&from&to&q
 * POST   /api/v1/deliveries                      { invoiceId, date, lines: [{ productId, qty }], via, tripId?, parcelId?, receivedBy, note }
 * DELETE /api/v1/deliveries/:id                  undo (goods back to stock; refused under a return)
 * POST   /api/v1/invoices/:id/close-remainder    { date, credit, note }  CL-n, no stock move
 * GET    /api/v1/returns                         ?dealerId&invoiceId&from&to&q  (+ reasons summary)
 * POST   /api/v1/returns                         { invoiceId, dealerId, date, lines: [{ productId, qty, price }], condition, credit, reason, note }
 */
@Controller()
export class DeliveryController {
  constructor(private readonly svc: DeliveryService) {}

  @Get('deliveries/pending')
  pending(@Ctx() who: AuthUser, @Query({ schema: PendingQuery }) q: z.infer<typeof PendingQuery>) {
    return this.svc.pending(who, q);
  }

  @Get('deliveries/loading-list')
  loading(@Ctx() who: AuthUser) {
    return this.svc.loadingList(who);
  }

  @Get('deliveries')
  list(@Ctx() who: AuthUser, @Query({ schema: DeliveryListQuery }) q: DeliveryListQueryDto) {
    return this.svc.list(who, q);
  }

  @Post('deliveries')
  record(@Ctx() who: AuthUser, @Body({ schema: DeliverySchema }) dto: DeliveryDto) {
    return this.svc.record(who, dto);
  }

  @Delete('deliveries/:id')
  undo(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.undo(who, id);
  }

  @Post('invoices/:id/close-remainder')
  close(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: CloseRemainderSchema }) dto: CloseRemainderDto) {
    return this.svc.closeRemainder(who, id, dto);
  }

  @Get('returns')
  returns(@Ctx() who: AuthUser, @Query({ schema: ReturnListQuery }) q: ReturnListQueryDto) {
    return this.svc.listReturns(who, q);
  }

  @Post('returns')
  recordReturn(@Ctx() who: AuthUser, @Body({ schema: ReturnSchema }) dto: ReturnDto) {
    return this.svc.recordReturn(who, dto);
  }
}
