import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Access, Ctx } from '../../auth/decorators/auth.decorators.js';
import { ExpenseAccountsService } from '../services/expense-accounts.service.js';
import {
  ExpenseAccountSchema, ExpenseEntrySchema, StatementQuery,
  type ExpenseAccountDto, type ExpenseEntryDto, type StatementQueryDto,
} from '../dto/expenses.dto.js';

/**
 * Regular expense accounts and their bills, payments and corrections.
 *
 * GET    /api/v1/expense-accounts          every account with its balance (due / paid ahead)
 * POST   /api/v1/expense-accounts          open an account
 * PATCH  /api/v1/expense-accounts/:id
 * GET    /api/v1/expense-accounts/:id      statement ?upTo
 * POST   /api/v1/expense-entries           bill | payment | adjustment, with receipts
 * DELETE /api/v1/expense-entries/:id
 */
@Controller()
export class ExpenseAccountsController {
  constructor(private readonly accounts: ExpenseAccountsService) {}

  @Access('expenses', 'view')
  @Get('expense-accounts')
  list() {
    return this.accounts.list();
  }

  @Access('expenses', 'edit')
  @Post('expense-accounts')
  create(@Ctx() who: AuthUser, @Body({ schema: ExpenseAccountSchema }) dto: ExpenseAccountDto) {
    return this.accounts.create(who, dto);
  }

  @Access('expenses', 'edit')
  @Patch('expense-accounts/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ExpenseAccountSchema }) dto: ExpenseAccountDto) {
    return this.accounts.update(who, id, dto);
  }

  @Access('expenses', 'view')
  @Get('expense-accounts/:id')
  statement(@Param('id', { schema: uuid }) id: string, @Query({ schema: StatementQuery }) q: StatementQueryDto) {
    return this.accounts.statement(id, q.upTo);
  }

  @Access('expenses', 'edit')
  @Post('expense-entries')
  addEntry(@Ctx() who: AuthUser, @Body({ schema: ExpenseEntrySchema }) dto: ExpenseEntryDto) {
    return this.accounts.addEntry(who, dto);
  }

  @Access('expenses', 'edit')
  @Delete('expense-entries/:id')
  removeEntry(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.accounts.removeEntry(who, id);
  }
}
