import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  BasicsSchema, CostSchema, CustomsSchema, DocToggleSchema, DutiesSchema, EventSchema, RealiseSchema, RefundSchema, ShipmentListQuery, ShipmentSchema,
  STAGE, StageSchema, STEP, StepDateSchema, StepDoneSchema, TradeSchema,
  type BasicsDto, type CostDto, type CustomsDto, type DutiesDto, type EventDto, type RealiseDto, type RefundDto, type ShipmentDto, type ShipmentListQueryDto,
  type StageDto, type StepDateDto, type StepDoneDto, type TradeDto,
} from '../dto/trade.dto.js';
import { TradeService } from '../services/trade.service.js';

const idOrNo = z.string().trim().min(1).max(60);

/**
 * Imports and exports (docs 04 §4.8, §4.20b, §4.23). Screens: imports / trade; customs for customs work;
 * warehouse may confirm an import's arrival. Money is left out without "see costs".
 *
 * GET    /api/v1/shipments                          ?direction&next&open&from&to&q
 * GET    /api/v1/shipments/alerts                   LC expiry, late ETA, demurrage, proceeds overdue
 * GET    /api/v1/shipments/:idOrNo                  steps, costs, customs (with duty quote), trade terms, calc
 * POST   /api/v1/shipments                          IMP-007 / EXP-003 { direction, party, country, productId?, productName, qty, unit, lcNo, bank, usd, rate, startDate, expected? }
 * PATCH  /api/v1/shipments/:id/basics               { productId?, productName, qty, unit, hsCode }  (item/qty locked once stock moved)
 * PUT    /api/v1/shipments/:id/trade                { trade: TradeInfo, lcNo?, bank?, usd?, rate?, party?, country? }
 * POST   /api/v1/shipments/:id/steps/:key           mark done { date, note, siteId? }  (import warehouse → stock in at landed cost; export shipped → stock out)
 * PATCH  /api/v1/shipments/:id/steps/:key           { date?, expected?, note? }
 * POST   /api/v1/shipments/:id/costs · PUT/DELETE /api/v1/shipments/:id/costs/:costId
 * POST   /api/v1/shipments/:id/duties               { date, method, replace? }   one cost line per duty
 * POST   /api/v1/shipments/:id/costs/:costId/refund { date }  a customs deposit came back
 * PUT    /api/v1/shipments/:id/customs              { hsCode, port, cnf, boeNo, boeDate, container, av, rates, freeUntil, demurragePerDay }
 * POST   /api/v1/shipments/:id/customs/docs         { name }  toggle a paper received
 * POST   /api/v1/shipments/:id/customs/stages/:stage { date, note }
 * POST   /api/v1/shipments/:id/events · PUT/DELETE /api/v1/shipments/:id/events/:eventId   tracking timeline
 * POST   /api/v1/shipments/:id/realise              exports: { date, amountFc, rate, bankCharge?, method? }
 * DELETE /api/v1/shipments/:id                      only before stock moved, without trips or a linked re-export
 */
@Controller('shipments')
export class TradeController {
  constructor(private readonly svc: TradeService) {}

  @Get()
  list(@Ctx() who: AuthUser, @Query({ schema: ShipmentListQuery }) q: ShipmentListQueryDto) {
    return this.svc.list(who, q);
  }

  @Get('alerts')
  alerts(@Ctx() who: AuthUser) {
    return this.svc.alerts(who);
  }

  @Get(':idOrNo')
  get(@Ctx() who: AuthUser, @Param('idOrNo', { schema: idOrNo }) id: string) {
    return this.svc.get(who, id);
  }

  @Post()
  create(@Ctx() who: AuthUser, @Body({ schema: ShipmentSchema }) dto: ShipmentDto) {
    return this.svc.create(who, dto);
  }

  @Patch(':id/basics')
  basics(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: BasicsSchema }) dto: BasicsDto) {
    return this.svc.saveBasics(who, id, dto);
  }

  @Put(':id/trade')
  trade(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: TradeSchema }) dto: TradeDto) {
    return this.svc.saveTrade(who, id, dto);
  }

  @Post(':id/steps/:key')
  @HttpCode(200)
  mark(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('key', { schema: STEP }) key: string, @Body({ schema: StepDoneSchema }) dto: StepDoneDto) {
    return this.svc.markStep(who, id, key, dto);
  }

  @Patch(':id/steps/:key')
  stepDate(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('key', { schema: STEP }) key: string, @Body({ schema: StepDateSchema }) dto: StepDateDto) {
    return this.svc.setStepDate(who, id, key, dto);
  }

  @Post(':id/costs')
  addCost(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: CostSchema }) dto: CostDto) {
    return this.svc.addCost(who, id, dto);
  }

  @Put(':id/costs/:costId')
  updateCost(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('costId', { schema: uuid }) costId: string, @Body({ schema: CostSchema }) dto: CostDto) {
    return this.svc.updateCost(who, id, costId, dto);
  }

  @Delete(':id/costs/:costId')
  removeCost(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('costId', { schema: uuid }) costId: string) {
    return this.svc.removeCost(who, id, costId);
  }

  @Post(':id/duties')
  @HttpCode(200)
  duties(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: DutiesSchema }) dto: DutiesDto) {
    return this.svc.postDuties(who, id, dto);
  }

  @Post(':id/costs/:costId/refund')
  @HttpCode(200)
  refund(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('costId', { schema: uuid }) costId: string, @Body({ schema: RefundSchema }) dto: RefundDto) {
    return this.svc.refundDeposit(who, id, costId, dto);
  }

  @Put(':id/customs')
  customs(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: CustomsSchema }) dto: CustomsDto) {
    return this.svc.saveCustoms(who, id, dto);
  }

  @Post(':id/customs/docs')
  @HttpCode(200)
  doc(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: DocToggleSchema }) dto: { name: string }) {
    return this.svc.toggleDoc(who, id, dto.name);
  }

  @Post(':id/customs/stages/:stage')
  @HttpCode(200)
  stage(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('stage', { schema: STAGE }) stage: string, @Body({ schema: StageSchema }) dto: StageDto) {
    return this.svc.markStage(who, id, stage, dto);
  }

  @Post(':id/events')
  addEvent(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: EventSchema }) dto: EventDto) {
    return this.svc.addEvent(who, id, dto);
  }

  @Put(':id/events/:eventId')
  updateEvent(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('eventId', { schema: uuid }) eventId: string, @Body({ schema: EventSchema }) dto: EventDto) {
    return this.svc.updateEvent(who, id, eventId, dto);
  }

  @Delete(':id/events/:eventId')
  removeEvent(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Param('eventId', { schema: uuid }) eventId: string) {
    return this.svc.removeEvent(who, id, eventId);
  }

  @Post(':id/realise')
  @HttpCode(200)
  realise(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: RealiseSchema }) dto: RealiseDto) {
    return this.svc.realise(who, id, dto);
  }

  @Delete(':id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.remove(who, id);
  }
}
