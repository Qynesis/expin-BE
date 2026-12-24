import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Access, Ctx } from '../../auth/decorators/auth.decorators.js';
import { ExpenseListQuery, ExpenseSchema, RangeQuery, type ExpenseDto, type ExpenseListQueryDto, type RangeQueryDto } from '../dto/expenses.dto.js';
import { ExpensesService } from '../services/expenses.service.js';

const HeadParam = z.string().trim().min(1).max(80);

/**
 * One-time expenses and the one-click views. View needs `expenses` view; adding needs edit.
 *
 * GET  /api/v1/expenses               one-time expenses ?head&from&to&page&size
 * POST /api/v1/expenses               { date, head, details, amount, method, attachments[] }
 * GET  /api/v1/expenses/heads         heads to choose from
 * GET  /api/v1/expenses/overview      ?from&to   totals per head + due / paid ahead
 * GET  /api/v1/expenses/heads/:head   ?from&to   ONE CLICK: every record of one head
 * GET  /api/v1/expenses/sales-costs   ?from&to   costs booked from final bills + free goods at cost (docs 14 §6); expenses or reports view
 */
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Access('expenses', 'view')
  @Get()
  list(@Query({ schema: ExpenseListQuery }) q: ExpenseListQueryDto) {
    return this.expenses.list(q);
  }

  @Access('expenses', 'edit')
  @Post()
  add(@Ctx() who: AuthUser, @Body({ schema: ExpenseSchema }) dto: ExpenseDto) {
    return this.expenses.add(who, dto);
  }

  @Access('expenses', 'view')
  @Get('heads')
  heads() {
    return this.expenses.heads();
  }

  @Access('expenses', 'view')
  @Get('overview')
  overview(@Query({ schema: RangeQuery }) q: RangeQueryDto) {
    return this.expenses.overview(q);
  }

  @Access(['expenses', 'reports'], 'view')
  @Get('sales-costs')
  salesCosts(@Ctx() who: AuthUser, @Query({ schema: RangeQuery }) q: RangeQueryDto) {
    return this.expenses.salesCosts(who, q);
  }

  @Access('expenses', 'view')
  @Get('heads/:head')
  head(@Param('head', { schema: HeadParam }) head: string, @Query({ schema: RangeQuery }) q: RangeQueryDto) {
    return this.expenses.headSummary(head, q);
  }
}
