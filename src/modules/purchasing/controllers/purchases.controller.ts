import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  ConfirmPurchaseSchema, PurchaseListQuery, PurchaseSchema,
  type ConfirmPurchaseDto, type PurchaseDto, type PurchaseListQueryDto,
} from '../dto/purchasing.dto.js';
import { PurchasingService } from '../services/purchasing.service.js';

/**
 * Supplier bills (docs 04 §4.8, §4.24). Rates are left out for roles without "see costs".
 *
 * GET    /api/v1/purchases                 ?supplierId&productId&pending&from&to&q&page&size
 * POST   /api/v1/purchases                 { supplierId, billNo, date, productId, qty, rate?, terms, tax?, paid, method,
 *                                            siteId?, pending (default true), expected?, attachments? }
 * POST   /api/v1/purchases/:id/receive     warehouse edit or admin: { date, siteId?, short?, note }
 * DELETE /api/v1/purchases/:id             cancel: only while waiting and unpaid
 * GET    /api/v1/warehouse/to-receive      bills waiting for check-in, soonest expected first
 */
@Controller()
export class PurchasesController {
  constructor(private readonly svc: PurchasingService) {}

  @Get('purchases')
  list(@Ctx() who: AuthUser, @Query({ schema: PurchaseListQuery }) q: PurchaseListQueryDto) {
    return this.svc.listPurchases(who, q);
  }

  @Post('purchases')
  create(@Ctx() who: AuthUser, @Body({ schema: PurchaseSchema }) dto: PurchaseDto) {
    return this.svc.createPurchase(who, dto);
  }

  @Post('purchases/:id/receive')
  @HttpCode(200)
  receive(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ConfirmPurchaseSchema }) dto: ConfirmPurchaseDto) {
    return this.svc.confirmPurchase(who, id, dto);
  }

  @Delete('purchases/:id')
  cancel(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.cancelPurchase(who, id);
  }

  @Get('warehouse/to-receive')
  toReceive(@Ctx() who: AuthUser, @Query({ schema: PurchaseListQuery }) q: PurchaseListQueryDto) {
    return this.svc.toReceive(who, q);
  }
}
