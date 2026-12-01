import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  AmendSchema, EstimateListQuery, EstimateSchema, EstimateStatusSchema, FactoryBillSchema, FactoryListQuery, FactoryPaySchema, FactorySchema,
  OrderListQuery, OrderSchema, ProduceSchema, ProductionListQuery, ReceiptSchema, SettleSchema,
  type AmendDto, type EstimateDto, type EstimateListQueryDto, type EstimateStatusDto, type FactoryBillDto, type FactoryDto, type FactoryListQueryDto,
  type FactoryPayDto, type OrderDto, type OrderListQueryDto, type ProduceDto, type ProductionListQueryDto, type ReceiptDto, type SettleDto,
} from '../dto/factory.dto.js';
import { FactoryService } from '../services/factory.service.js';

const idOrNo = z.string().trim().min(1).max(60);

/**
 * Factories and factory orders (docs 04 §4.7). Screen: factory-orders. Money hidden without "see costs".
 *
 * GET    /api/v1/factories                       ?archived&withTotals&q   (orders, open, pending, billed, paid, balance)
 * GET    /api/v1/factories/:id                   + its last 100 orders
 * POST   /api/v1/factories · PUT /api/v1/factories/:id · POST /api/v1/factories/:id/archive · /restore
 * GET    /api/v1/factory-estimates               ?status&factoryId&from&to
 * POST   /api/v1/factory-estimates · PUT /:id · DELETE /:id
 * POST   /api/v1/factory-estimates/:id/status    { status, date, answer?, rate?, qty? }
 * GET    /api/v1/factory-orders                  ?factoryId&productId&open&from&to&q
 * GET    /api/v1/factory-orders/:idOrNo          with receipts, bills, payments, amendments, settlements and calc
 * POST   /api/v1/factory-orders                  FO-n (materials leave stock; advance = first payment)
 * POST   /api/v1/factory-orders/:id/amend        { qty, rate, date, reason }
 * POST   /api/v1/factory-orders/:id/receive      warehouse edit or admin: { date, challan, qty, damaged, note, freight, freightInCost, method, siteId? }
 * POST   /api/v1/factory-orders/:id/bills        { date, billNo, amount, receiptId? }
 * POST   /api/v1/factory-orders/:id/payments     { date, amount, method, note, attachments? }
 * POST   /api/v1/factory-orders/:id/settle       { date, productId, qty, kind: returned | wasted, note }
 * GET    /api/v1/products/:id/at-factory         still due from factories + our material lying there
 * GET    /api/v1/productions · POST /api/v1/productions   workshop production (products edit)
 */
@Controller()
export class FactoryController {
  constructor(private readonly svc: FactoryService) {}

  @Get('factories')
  factories(@Ctx() who: AuthUser, @Query({ schema: FactoryListQuery }) q: FactoryListQueryDto) {
    return this.svc.listFactories(who, q);
  }

  @Get('factories/:id')
  factory(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.getFactory(who, id);
  }

  @Post('factories')
  createFactory(@Ctx() who: AuthUser, @Body({ schema: FactorySchema }) dto: FactoryDto) {
    return this.svc.saveFactory(who, dto);
  }

  @Put('factories/:id')
  updateFactory(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: FactorySchema }) dto: FactoryDto) {
    return this.svc.saveFactory(who, dto, id);
  }

  @Post('factories/:id/archive')
  @HttpCode(200)
  archive(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.archiveFactory(who, id, true);
  }

  @Post('factories/:id/restore')
  @HttpCode(200)
  restore(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.archiveFactory(who, id, false);
  }

  @Get('factory-estimates')
  estimates(@Ctx() who: AuthUser, @Query({ schema: EstimateListQuery }) q: EstimateListQueryDto) {
    return this.svc.listEstimates(who, q);
  }

  @Post('factory-estimates')
  createEstimate(@Ctx() who: AuthUser, @Body({ schema: EstimateSchema }) dto: EstimateDto) {
    return this.svc.saveEstimate(who, dto);
  }

  @Put('factory-estimates/:id')
  updateEstimate(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: EstimateSchema }) dto: EstimateDto) {
    return this.svc.saveEstimate(who, dto, id);
  }

  @Post('factory-estimates/:id/status')
  @HttpCode(200)
  estimateStatus(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: EstimateStatusSchema }) dto: EstimateStatusDto) {
    return this.svc.setEstimateStatus(who, id, dto);
  }

  @Delete('factory-estimates/:id')
  removeEstimate(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.removeEstimate(who, id);
  }

  @Get('factory-orders')
  orders(@Ctx() who: AuthUser, @Query({ schema: OrderListQuery }) q: OrderListQueryDto) {
    return this.svc.listOrders(who, q);
  }

  @Get('factory-orders/:idOrNo')
  order(@Ctx() who: AuthUser, @Param('idOrNo', { schema: idOrNo }) id: string) {
    return this.svc.getOrder(who, id);
  }

  @Post('factory-orders')
  place(@Ctx() who: AuthUser, @Body({ schema: OrderSchema }) dto: OrderDto) {
    return this.svc.placeOrder(who, dto);
  }

  /** Only an order nothing came of yet (no receipt, bill or settlement): materials back to stock, advance removed. */
  @Delete('factory-orders/:id')
  removeOrder(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.removeOrder(who, id);
  }

  @Post('factory-orders/:id/amend')
  @HttpCode(200)
  amend(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: AmendSchema }) dto: AmendDto) {
    return this.svc.amend(who, id, dto);
  }

  @Post('factory-orders/:id/receive')
  @HttpCode(200)
  receive(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ReceiptSchema }) dto: ReceiptDto) {
    return this.svc.receive(who, id, dto);
  }

  @Post('factory-orders/:id/bills')
  bill(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: FactoryBillSchema }) dto: FactoryBillDto) {
    return this.svc.bill(who, id, dto);
  }

  @Post('factory-orders/:id/payments')
  pay(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: FactoryPaySchema }) dto: FactoryPayDto) {
    return this.svc.pay(who, id, dto);
  }

  @Post('factory-orders/:id/settle')
  settle(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: SettleSchema }) dto: SettleDto) {
    return this.svc.settle(who, id, dto);
  }

  @Get('products/:id/at-factory')
  atFactory(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.atFactory(who, id);
  }

  @Get('productions')
  productions(@Ctx() who: AuthUser, @Query({ schema: ProductionListQuery }) q: ProductionListQueryDto) {
    return this.svc.productions(who, q);
  }

  @Post('productions')
  produce(@Ctx() who: AuthUser, @Body({ schema: ProduceSchema }) dto: ProduceDto) {
    return this.svc.produce(who, dto);
  }
}
