import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  SiteSchema, StockQuery, TransferListQuery, TransferSchema,
  type SiteDto, type StockQueryDto, type TransferDto, type TransferListQueryDto,
} from '../dto/purchasing.dto.js';
import { SitesService } from '../services/sites.service.js';

/**
 * Warehouses (docs 04 §4.20, §4.23). Screen: warehouse.
 *
 * GET    /api/v1/warehouses                     sites, main first, with items/units (+ value with "see costs")
 * POST   /api/v1/warehouses                     { name, address…, main?, code? (admin) }
 * PUT    /api/v1/warehouses/:id
 * DELETE /api/v1/warehouses/:id                 refused while it holds stock (not the main one)
 * GET    /api/v1/warehouse/stock                ?siteId&supplierId&q&page&size   per item: stock in every site
 * GET    /api/v1/stock-transfers                ?siteId&from&to&page&size
 * POST   /api/v1/stock-transfers                { date, fromId, toId, lines: [{ productId, qty }], note }
 * DELETE /api/v1/stock-transfers/:id            undo, while the goods are still at the destination
 */
@Controller()
export class WarehouseController {
  constructor(private readonly svc: SitesService) {}

  @Get('warehouses')
  list(@Ctx() who: AuthUser) {
    return this.svc.list(who);
  }

  @Post('warehouses')
  create(@Ctx() who: AuthUser, @Body({ schema: SiteSchema }) dto: SiteDto) {
    return this.svc.save(who, dto);
  }

  @Put('warehouses/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: SiteSchema }) dto: SiteDto) {
    return this.svc.save(who, dto, id);
  }

  @Delete('warehouses/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.remove(who, id);
  }

  @Get('warehouse/stock')
  stock(@Ctx() who: AuthUser, @Query({ schema: StockQuery }) q: StockQueryDto) {
    return this.svc.stock(who, q);
  }

  @Get('stock-transfers')
  transfers(@Ctx() who: AuthUser, @Query({ schema: TransferListQuery }) q: TransferListQueryDto) {
    return this.svc.transfers(who, q);
  }

  @Post('stock-transfers')
  transfer(@Ctx() who: AuthUser, @Body({ schema: TransferSchema }) dto: TransferDto) {
    return this.svc.transfer(who, dto);
  }

  @Delete('stock-transfers/:id')
  cancel(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.cancelTransfer(who, id);
  }
}
