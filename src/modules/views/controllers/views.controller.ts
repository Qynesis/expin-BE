import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  DayQuery,
  InboundQuery,
  MonthQuery,
  RawMaterialsQuery, CustomsQuery, SplitQuery,
  ProductOverviewQuery,
  RangeQuery,
  ReturnsWindowQuery,
  SalesOverviewQuery,
  SourceIdParam,
  SourceKindParam,
  SourcesQuery,
  type InboundQueryDto,
  type ProductOverviewQueryDto,
  type RangeQueryDto,
  type SalesOverviewQueryDto,
  type SourcesQueryDto,
} from '../dto/views.dto.js';
import { ViewsService } from '../services/views.service.js';

type Q<T extends z.ZodType> = z.infer<T>;

/**
 * Read-only screens computed from the books (same numbers as the app). Each checks the screen it
 * belongs to; cost and profit figures follow "see costs" / "see profit".
 *
 * Warehouse   GET /warehouse/overview · /warehouse/inbound?from&to&month&kind&siteId&q · /warehouse/expected
 *             GET /warehouse/sources?kind&q · /warehouse/sources/:kind/:id/stock
 * Products    GET /stock/overview?kind=finished|raw|packaging|materials&days=90 · /products/:id/details
 * Transport   GET /transport/overview?month · /transport/transporters · /transport/fleet
 * Trade       GET /trade/overview
 * Reports     GET /reports/chart-of-accounts?from&to · /reports/sales-overview?grain&anchor · /reports/profit-months?month
 * People      GET /employees/:id/profile · /workplaces/overview · /staff?date
 *             GET /people/overview · /leave/overview · /attendance/month?month
 * Delivery    GET /deliveries/overview?days=30|90|365
 * Courier     GET /courier/overview · /parcels/:id
 * Cashbook    GET /cashbook/dues
 * Materials   GET /raw-materials/overview?kind&source&categoryId&q
 * Assets      GET /fixed-assets/overview?month · /fixed-assets/:id/schedule
 * Investors   GET /capital/overview · /capital/split?amount · /investors/:id/statement
 * Customs     GET /customs/overview?show=open|all&q
 */
@Controller()
export class ViewsController {
  constructor(private readonly views: ViewsService) {}

  // warehouse
  @Get('warehouse/overview') warehouseOverview(@Ctx() w: AuthUser) {
    return this.views.warehouseOverview(w);
  }
  @Get('warehouse/inbound') inbound(@Ctx() w: AuthUser, @Query({ schema: InboundQuery }) q: InboundQueryDto) {
    return this.views.inbound(w, q);
  }
  @Get('warehouse/expected') expected(@Ctx() w: AuthUser) {
    return this.views.expected(w);
  }
  @Get('warehouse/sources') sources(@Ctx() w: AuthUser, @Query({ schema: SourcesQuery }) q: SourcesQueryDto) {
    return this.views.sources(w, q);
  }
  @Get('warehouse/sources/:kind/:id/stock') sourceStock(
    @Ctx() w: AuthUser,
    @Param('kind', { schema: SourceKindParam }) kind: Q<typeof SourceKindParam>,
    @Param('id', { schema: SourceIdParam }) id: string,
  ) {
    return this.views.sourceStock(w, kind, id);
  }

  // products
  @Get('stock/overview') productsOverview(@Ctx() w: AuthUser, @Query({ schema: ProductOverviewQuery }) q: ProductOverviewQueryDto) {
    return this.views.productsOverview(w, q);
  }
  @Get('products/:id/details') productDetails(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.views.productDetails(w, id);
  }

  // transport
  @Get('transport/overview') transportOverview(@Ctx() w: AuthUser, @Query({ schema: MonthQuery }) q: Q<typeof MonthQuery>) {
    return this.views.transportOverview(w, q.month);
  }
  @Get('transport/transporters') transporters(@Ctx() w: AuthUser) {
    return this.views.transporters(w);
  }
  @Get('transport/fleet') fleet(@Ctx() w: AuthUser) {
    return this.views.fleet(w);
  }

  // trade
  @Get('trade/overview') tradeOverview(@Ctx() w: AuthUser) {
    return this.views.tradeOverview(w);
  }

  // reports
  @Get('reports/chart-of-accounts') chart(@Ctx() w: AuthUser, @Query({ schema: RangeQuery }) q: RangeQueryDto) {
    return this.views.chartOfAccounts(w, q);
  }
  @Get('reports/sales-overview') salesOverview(@Ctx() w: AuthUser, @Query({ schema: SalesOverviewQuery }) q: SalesOverviewQueryDto) {
    return this.views.salesOverview(w, q);
  }
  @Get('reports/profit-months') profitMonths(@Ctx() w: AuthUser, @Query({ schema: MonthQuery }) q: Q<typeof MonthQuery>) {
    return this.views.profitMonths(w, q.month);
  }

  // people
  @Get('employees/:id/profile') profile(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.views.employeeProfile(w, id);
  }
  @Get('workplaces/overview') workplaces(@Ctx() w: AuthUser) {
    return this.views.workplaces(w);
  }
  @Get('staff') staff(@Ctx() w: AuthUser, @Query({ schema: DayQuery }) q: Q<typeof DayQuery>) {
    return this.views.staff(w, q.date);
  }

  @Get('people/overview') employeesOverview(@Ctx() w: AuthUser) {
    return this.views.employeesOverview(w);
  }
  @Get('leave/overview') leaveOverview(@Ctx() w: AuthUser) {
    return this.views.leaveOverview(w);
  }
  @Get('attendance/month') attendanceMonth(@Ctx() w: AuthUser, @Query({ schema: MonthQuery }) q: Q<typeof MonthQuery>) {
    return this.views.attendanceMonth(w, q.month);
  }

  // delivery, courier, cashbook
  @Get('deliveries/overview') deliveriesOverview(@Ctx() w: AuthUser, @Query({ schema: ReturnsWindowQuery }) q: Q<typeof ReturnsWindowQuery>) {
    return this.views.deliveriesOverview(w, q.days);
  }
  @Get('courier/overview') courierOverview(@Ctx() w: AuthUser) {
    return this.views.courierOverview(w);
  }
  @Get('parcels/:id') parcel(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.views.parcel(w, id);
  }
  @Get('cashbook/dues') cashbookDues(@Ctx() w: AuthUser) {
    return this.views.cashbookDues(w);
  }

  // raw materials, fixed assets, investors, customs
  @Get('raw-materials/overview') rawMaterials(@Ctx() w: AuthUser, @Query({ schema: RawMaterialsQuery }) q: Q<typeof RawMaterialsQuery>) {
    return this.views.rawMaterials(w, q);
  }
  @Get('fixed-assets/overview') fixedAssets(@Ctx() w: AuthUser, @Query({ schema: MonthQuery }) q: Q<typeof MonthQuery>) {
    return this.views.fixedAssets(w, q.month);
  }
  @Get('fixed-assets/:id/schedule') assetSchedule(@Ctx() w: AuthUser, @Param('id', { schema: z.string().trim().min(1).max(60) }) id: string) {
    return this.views.assetSchedule(w, id);
  }
  @Get('capital/overview') capitalOverview(@Ctx() w: AuthUser) {
    return this.views.capitalOverview(w);
  }
  @Get('capital/split') capitalSplit(@Ctx() w: AuthUser, @Query({ schema: SplitQuery }) q: Q<typeof SplitQuery>) {
    return this.views.capitalSplit(w, q);
  }
  @Get('investors/:id/statement') investorStatement(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.views.investorStatement(w, id);
  }
  @Get('customs/overview') customsOverview(@Ctx() w: AuthUser, @Query({ schema: CustomsQuery }) q: Q<typeof CustomsQuery>) {
    return this.views.customsOverview(w, q);
  }
}
