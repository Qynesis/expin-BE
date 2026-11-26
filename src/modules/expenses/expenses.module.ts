import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { ExpenseAccountsController } from './controllers/expense-accounts.controller.js';
import { ExpenseAccountsService } from './services/expense-accounts.service.js';
import { ExpensesController } from './controllers/expenses.controller.js';
import { ExpensesService } from './services/expenses.service.js';

@Module({
  imports: [FilesModule],
  controllers: [ExpensesController, ExpenseAccountsController],
  providers: [ExpensesService, ExpenseAccountsService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
