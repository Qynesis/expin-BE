import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  PaymentListQuery, SupplierListQuery, SupplierPaymentSchema, SupplierSchema,
  type PaymentListQueryDto, type SupplierDto, type SupplierListQueryDto, type SupplierPaymentDto,
} from '../dto/purchasing.dto.js';
import { PurchasingService } from '../services/purchasing.service.js';

/**
 * Suppliers and what we pay them. Screen: suppliers (view/edit); payments also cashbook.
 *
 * GET    /api/v1/suppliers                ?page&size&q&withDue=true   (withDue adds purchased, paid, due)
 * GET    /api/v1/suppliers/:id            details + ledger: bills with paid/due, payments, purchases
 * GET    /api/v1/suppliers/:id/items      per item: bills, qty, last/avg/min/max price
 * POST   /api/v1/suppliers                PartyDetails
 * PUT    /api/v1/suppliers/:id            replaces the whole record
 * DELETE /api/v1/suppliers/:id            only without bills or payments
 * GET    /api/v1/supplier-payments        ?supplierId&from&to&page&size   (+ totalAmount)
 * POST   /api/v1/supplier-payments        { supplierId, purchaseId?, date, amount, method, note, attachments? }
 */
@Controller()
export class SuppliersController {
  constructor(private readonly svc: PurchasingService) {}

  @Get('suppliers')
  list(@Ctx() who: AuthUser, @Query({ schema: SupplierListQuery }) q: SupplierListQueryDto) {
    return this.svc.listSuppliers(who, q);
  }

  @Get('suppliers/:id')
  get(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.getSupplier(who, id);
  }

  @Get('suppliers/:id/items')
  items(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.supplyRows(who, id);
  }

  @Post('suppliers')
  create(@Ctx() who: AuthUser, @Body({ schema: SupplierSchema }) dto: SupplierDto) {
    return this.svc.saveSupplier(who, dto);
  }

  @Put('suppliers/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: SupplierSchema }) dto: SupplierDto) {
    return this.svc.saveSupplier(who, dto, id);
  }

  @Delete('suppliers/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.removeSupplier(who, id);
  }

  @Get('supplier-payments')
  payments(@Ctx() who: AuthUser, @Query({ schema: PaymentListQuery }) q: PaymentListQueryDto) {
    return this.svc.listPayments(who, q);
  }

  @Post('supplier-payments')
  pay(@Ctx() who: AuthUser, @Body({ schema: SupplierPaymentSchema }) dto: SupplierPaymentDto) {
    return this.svc.pay(who, dto);
  }
}
