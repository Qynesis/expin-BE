import { Module } from '@nestjs/common';
import { ExpensesModule } from '../expenses/expenses.module.js';
import { PeopleModule } from '../people/people.module.js';
import { FinanceController } from './controllers/finance.controller.js';
import { CapitalService } from './services/capital.service.js';
import { MoneyService } from './services/money.service.js';
import { ReportsService } from './services/reports.service.js';

/** Cashbook, accounts, tax and VAT, fixed assets, investors, and the reports built on them. */
@Module({
  imports: [ExpensesModule, PeopleModule],
  controllers: [FinanceController],
  providers: [MoneyService, CapitalService, ReportsService],
})
export class FinanceModule {}
