import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { ForecastQuery, MonthsQuery, WindowQuery, type WindowQueryDto } from '../dto/insights.dto.js';
import { InsightsService } from '../services/insights.service.js';

/**
 * Business insights (the app's five tabs). Access: Business insights or Reports, view.
 * Money figures follow "see costs" and "see profit".
 *
 * GET /api/v1/insights/overview?days=90            headline, 3-month forecast, top dealers, what moved sales
 * GET /api/v1/insights/decisions?days=90           the To do list, ranked
 * GET /api/v1/insights/products?days=90            ABC class, stock cover, turns, health per item
 * GET /api/v1/insights/products/:id/months?months=12
 * GET /api/v1/insights/dealers?days=90             RFM segments, ageing of dues, concentration
 * GET /api/v1/insights/dealers/:id/months?months=12
 * GET /api/v1/insights/cash                        DSO, DIO, DPO, cash cycle, 90-day forecast
 * GET /api/v1/insights/suppliers?days=90           spend, price rises, short deliveries, lateness
 * GET /api/v1/insights/trade                       lead times between shipment steps, late shipments
 * GET /api/v1/insights/forecast?ahead=3            sales forecast with its 80% range
 */
@Controller('insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('overview') overview(@Ctx() w: AuthUser, @Query({ schema: WindowQuery }) q: WindowQueryDto) {
    return this.insights.overview(w, q.days);
  }
  @Get('decisions') decisions(@Ctx() w: AuthUser, @Query({ schema: WindowQuery }) q: WindowQueryDto) {
    return this.insights.decisions(w, q.days);
  }
  @Get('products') products(@Ctx() w: AuthUser, @Query({ schema: WindowQuery }) q: WindowQueryDto) {
    return this.insights.products(w, q.days);
  }
  @Get('products/:id/months') productMonths(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: MonthsQuery }) q: z.infer<typeof MonthsQuery>) {
    return this.insights.productMonths(w, id, q.months);
  }
  @Get('dealers') dealers(@Ctx() w: AuthUser, @Query({ schema: WindowQuery }) q: WindowQueryDto) {
    return this.insights.dealers(w, q.days);
  }
  @Get('dealers/:id/months') dealerMonths(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: MonthsQuery }) q: z.infer<typeof MonthsQuery>) {
    return this.insights.dealerMonths(w, id, q.months);
  }
  @Get('cash') cash(@Ctx() w: AuthUser) {
    return this.insights.cash(w);
  }
  @Get('suppliers') suppliers(@Ctx() w: AuthUser, @Query({ schema: WindowQuery }) q: WindowQueryDto) {
    return this.insights.suppliers(w, q.days);
  }
  @Get('trade') trade(@Ctx() w: AuthUser) {
    return this.insights.trade(w);
  }
  @Get('forecast') forecast(@Ctx() w: AuthUser, @Query({ schema: ForecastQuery }) q: z.infer<typeof ForecastQuery>) {
    return this.insights.forecast(w, q.ahead);
  }
}
