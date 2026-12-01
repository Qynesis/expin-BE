import { Body, Controller, Delete, Param, Patch, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  AdvanceEditSchema, CollectionEditSchema, ExpenseEditSchema, FactoryBillEditSchema, FactoryPaymentEditSchema,
  PayrollRunEditSchema, RemoveQuery, SupplierPaymentEditSchema, TaxPaymentEditSchema, TransferEditSchema,
  type AdvanceEditDto, type CollectionEditDto, type ExpenseEditDto, type FactoryBillEditDto, type FactoryPaymentEditDto,
  type PayrollRunEditDto, type RemoveQueryDto, type SupplierPaymentEditDto, type TaxPaymentEditDto, type TransferEditDto,
} from '../dto/corrections.dto.js';
import { CorrectionsService } from '../services/corrections.service.js';

/**
 * Correct or remove saved records – the Superadmin, or an admin the Superadmin allowed
 * (PUT /admins/:id/grants: 'records.edit', 'records.delete'). Checked in the service; everyone else
 * gets 403. PATCH bodies carry only the changed fields plus `reason`; DELETE takes ?reason=.
 *
 *   PATCH|DELETE /collections/:id          dealer payments
 *   PATCH|DELETE /supplier-payments/:id
 *   PATCH|DELETE /factory-payments/:id
 *   PATCH|DELETE /factory-bills/:id
 *   PATCH|DELETE /expenses/:id             one-time expenses and transport costs
 *   PATCH|DELETE /advances/:id             salary advances
 *   PATCH|DELETE /payroll/runs/:id         a salary payment (date and method; delete = the whole run)
 *   PATCH        /tax/payments/:id         (DELETE already exists for accounts editors)
 *   PATCH        /account-transfers/:id    (DELETE already exists for cashbook editors)
 *   DELETE       /returns/:id              goods back out of stock, credit off the dealer
 *   DELETE       /stock/adjustments/:id
 *   DELETE       /productions/:id          workshop run: goods out, materials back
 *   (final bills: DELETE /invoices/:id, in the invoices controller)
 */
@Controller()
export class CorrectionsController {
  constructor(private readonly svc: CorrectionsService) {}

  @Patch('collections/:id') editCollection(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: CollectionEditSchema }) b: CollectionEditDto) {
    return this.svc.editCollection(w, id, b);
  }
  @Delete('collections/:id') removeCollection(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeCollection(w, id, q.reason);
  }

  @Patch('supplier-payments/:id') editSupplierPayment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: SupplierPaymentEditSchema }) b: SupplierPaymentEditDto) {
    return this.svc.editSupplierPayment(w, id, b);
  }
  @Delete('supplier-payments/:id') removeSupplierPayment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeSupplierPayment(w, id, q.reason);
  }

  @Patch('factory-payments/:id') editFactoryPayment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: FactoryPaymentEditSchema }) b: FactoryPaymentEditDto) {
    return this.svc.editFactoryPayment(w, id, b);
  }
  @Delete('factory-payments/:id') removeFactoryPayment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeFactoryPayment(w, id, q.reason);
  }

  @Patch('factory-bills/:id') editFactoryBill(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: FactoryBillEditSchema }) b: FactoryBillEditDto) {
    return this.svc.editFactoryBill(w, id, b);
  }
  @Delete('factory-bills/:id') removeFactoryBill(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeFactoryBill(w, id, q.reason);
  }

  @Patch('expenses/:id') editExpense(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ExpenseEditSchema }) b: ExpenseEditDto) {
    return this.svc.editExpense(w, id, b);
  }
  @Delete('expenses/:id') removeExpense(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeExpense(w, id, q.reason);
  }

  @Patch('advances/:id') editAdvance(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: AdvanceEditSchema }) b: AdvanceEditDto) {
    return this.svc.editAdvance(w, id, b);
  }
  @Delete('advances/:id') removeAdvance(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeAdvance(w, id, q.reason);
  }

  @Patch('payroll/runs/:id') editPayrollRun(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: PayrollRunEditSchema }) b: PayrollRunEditDto) {
    return this.svc.editPayrollRun(w, id, b);
  }
  @Delete('payroll/runs/:id') removePayrollRun(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removePayrollRun(w, id, q.reason);
  }

  @Patch('tax/payments/:id') editTaxPayment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: TaxPaymentEditSchema }) b: TaxPaymentEditDto) {
    return this.svc.editTaxPayment(w, id, b);
  }
  @Patch('account-transfers/:id') editTransfer(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: TransferEditSchema }) b: TransferEditDto) {
    return this.svc.editTransfer(w, id, b);
  }

  @Delete('returns/:id') removeReturn(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeReturn(w, id, q.reason);
  }
  @Delete('stock/adjustments/:id') removeStockAdjustment(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeStockAdjustment(w, id, q.reason);
  }
  @Delete('productions/:id') removeProduction(@Ctx() w: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: RemoveQuery }) q: RemoveQueryDto) {
    return this.svc.removeProduction(w, id, q.reason);
  }
}
