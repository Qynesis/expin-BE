import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  CollectionListQuery, CollectionSchema, DealerListQuery, DealerSchema,
  type CollectionDto, type CollectionListQueryDto, type DealerDto, type DealerListQueryDto,
} from '../dto/sales.dto.js';
import { DealersService } from '../services/dealers.service.js';

/**
 * Dealers and dues (docs 04 §4.6). Screen: dealers; collections: cashbook or sell (edit to take money).
 *
 * GET    /api/v1/dealers               ?page&size&q&area&salesId&withDue&owing
 * GET    /api/v1/dealers/:id           details + ledger (debts with due dates, open bills, due, overdue days, payments)
 * POST   /api/v1/dealers
 * PUT    /api/v1/dealers/:id
 * DELETE /api/v1/dealers/:id           only without bills or payments
 * GET    /api/v1/receivables           who owes, biggest first (sample dealers left out)
 * GET    /api/v1/collections           ?dealerId&collectedById&from&to&page&size   (+ totalAmount)
 * POST   /api/v1/collections           { dealerId, invoiceId?, date, amount, method, collectedById?, attachments? } → + new due
 *                                       deliveries/transport edit: only against a COD bill, at most its due (cash on delivery, docs 14 §7a)
 */
@Controller()
export class DealersController {
  constructor(private readonly svc: DealersService) {}

  @Get('dealers')
  list(@Ctx() who: AuthUser, @Query({ schema: DealerListQuery }) q: DealerListQueryDto) {
    return this.svc.list(who, q);
  }

  @Get('dealers/:id')
  get(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.get(who, id);
  }

  @Post('dealers')
  create(@Ctx() who: AuthUser, @Body({ schema: DealerSchema }) dto: DealerDto) {
    return this.svc.save(who, dto);
  }

  @Put('dealers/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: DealerSchema }) dto: DealerDto) {
    return this.svc.save(who, dto, id);
  }

  @Delete('dealers/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.remove(who, id);
  }

  @Get('receivables')
  receivables(@Ctx() who: AuthUser) {
    return this.svc.receivables(who);
  }

  @Get('collections')
  collections(@Ctx() who: AuthUser, @Query({ schema: CollectionListQuery }) q: CollectionListQueryDto) {
    return this.svc.listCollections(who, q);
  }

  @Post('collections')
  collect(@Ctx() who: AuthUser, @Body({ schema: CollectionSchema }) dto: CollectionDto) {
    return this.svc.collect(who, dto);
  }
}
