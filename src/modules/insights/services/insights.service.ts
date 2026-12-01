/**
 * Business insights (docs 04 §4.25): the app's own calculations (src/shared/domain/calc/insights.ts
 * and ai.ts) run over the books, so every number matches the app. This service only checks access,
 * hides money the role may not see, and shapes the answers.
 */
import { Injectable } from '@nestjs/common';
import { requireLevel, seesCost, seesProfit } from '../../../common/access.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import * as calc from '../../../shared/domain/calc/index.js';
import type { InsightWindow } from '../../../shared/domain/calc/insights.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { BooksService } from '../../books/books.service.js';
import { present } from '../../books/present.js';

const PAGES = ['insights', 'reports'] as const;

@Injectable()
export class InsightsService {
  constructor(private readonly books: BooksService) {}

  private async db(who: AuthUser) {
    requireLevel(who, [...PAGES], 'view');
    return this.books.get();
  }

  /** Overview tab: headline figures, the sales forecast, top dealers against the window before, and what moved sales. */
  async overview(who: AuthUser, days: InsightWindow) {
    const db = await this.db(who);
    const dealers = calc.dealerInsights(db, days);
    const products = calc.productInsights(db, days);
    const top = [...dealers].sort((a, b) => b.sales - a.sales).slice(0, 10);
    return present(
      {
        days,
        window: calc.windowDates(days),
        headline: {
          sales: products.reduce((s, p) => s + p.sales, 0),
          prevSales: products.reduce((s, p) => s + p.prevSales, 0),
          profit: products.reduce((s, p) => s + p.profit, 0),
          prevProfit: products.reduce((s, p) => s + p.prevProfit, 0),
          activeDealers: dealers.filter((d) => d.sales > 0).length,
          toActOn: this.visible(who, calc.decisions(db, days)).filter((d) => d.priority === 'high').length,
        },
        forecast: calc.salesForecast(db),
        topDealers: top,
        drivers: calc.salesDrivers(db, days),
        concentration: calc.concentration(db, days),
      },
      who,
    );
  }

  /** To do tab: every decision, ranked; money-only items are left out for roles that may not see that money. */
  async decisions(who: AuthUser, days: InsightWindow) {
    const db = await this.db(who);
    return present({ days, areas: calc.AREAS, items: this.visible(who, calc.decisions(db, days)) }, who, { omit: ['money'] });
  }

  async products(who: AuthUser, days: InsightWindow) {
    const db = await this.db(who);
    const rows = calc.productInsights(db, days);
    return present({ days, health: calc.STOCK_HEALTH, reorderDays: calc.REORDER_DAYS, overstockDays: calc.OVERSTOCK_DAYS, rows }, who);
  }

  async productMonths(who: AuthUser, productId: string, months: number) {
    const db = await this.db(who);
    if (!db.products.some((p) => p.id === productId)) throw DomainError.notFound('That product');
    return present(calc.productMonths(db, productId, months), who);
  }

  async dealers(who: AuthUser, days: InsightWindow) {
    const db = await this.db(who);
    return present({ days, segments: calc.SEGMENTS, aging: calc.AGING_LABELS, rows: calc.dealerInsights(db, days), concentration: calc.concentration(db, days) }, who);
  }

  async dealerMonths(who: AuthUser, dealerId: string, months: number) {
    const db = await this.db(who);
    if (!db.dealers.some((d) => d.id === dealerId)) throw DomainError.notFound('That dealer');
    return present(calc.dealerMonths(db, dealerId, months), who);
  }

  /** Cash tab: DSO / DIO / DPO, the cash cycle and the 90-day forecast. DIO needs stock value, so "see costs". */
  async cash(who: AuthUser) {
    const db = await this.db(who);
    return present(calc.cashInsights(db), who, { cost: seesCost(who) ? [] : ['dio', 'cycle', 'stock'] });
  }

  async suppliers(who: AuthUser, days: InsightWindow) {
    const db = await this.db(who);
    return present({ days, rows: calc.supplierInsights(db, days) }, who, { cost: ['spend', 'share', 'lastRate', 'avgRate', 'rise'] });
  }

  async trade(who: AuthUser) {
    const db = await this.db(who);
    return present(calc.tradeLeadTimes(db), who, { cost: ['landedBreakdown', 'breakdown'] });
  }

  async forecast(who: AuthUser, ahead: number) {
    const db = await this.db(who);
    return present(calc.salesForecast(db, ahead), who);
  }

  /** Decisions about costs or profit are only for roles that may see that money. */
  private visible(who: AuthUser, list: calc.Decision[]) {
    const cost = seesCost(who);
    const profit = seesProfit(who);
    return list.filter((d) => !d.money || (d.money === 'cost' ? cost : profit));
  }
}
