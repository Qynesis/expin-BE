import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  InvoiceListQuery, InvoiceSchema, QuoteListQuery, QuoteSchema, QuoteStatusSchema,
  type InvoiceDto, type InvoiceListQueryDto, type QuoteDto, type QuoteListQueryDto, type QuoteStatusDto,
} from '../dto/sales.dto.js';
import { InvoicesService } from '../services/invoices.service.js';

/** A bill by id or by its number (SB-1042). */
const idOrNo = z.string().trim().min(1).max(60);

/**
 * Bills and estimates (docs 04 §4.5). Screen: sell (edit to change); dealers/deliveries/cashbook may view.
 *
 * GET    /api/v1/invoices                ?status&dealerId&soldById&pending&sample&from&to&q&page&size  (+ totalAmount)
 * GET    /api/v1/invoices/:idOrNo        lines, taxes, deliveries, returns, collections, toGo, deliveryStatus, due
 * POST   /api/v1/invoices                { dealerId, date, lines, taxes, discount, received, method, final, deliverNow?, quoteId? }
 * PUT    /api/v1/invoices/:id            drafts only (send final: true to make it final)
 * DELETE /api/v1/invoices/:id            drafts only
 *   → { id, no, status, total, net, tax, warnings[] }   (credit limit / not enough stock warnings)
 * GET    /api/v1/quotes                  ?status&dealerId&from&to&q
 * POST   /api/v1/quotes                  QT-n
 * PUT    /api/v1/quotes/:id              back to draft; refused once billed
 * POST   /api/v1/quotes/:id/status       { status: sent | approved | rejected, date, answer? }
 * DELETE /api/v1/quotes/:id              not once billed
 */
@Controller()
export class InvoicesController {
  constructor(private readonly svc: InvoicesService) {}

  @Get('invoices')
  list(@Ctx() who: AuthUser, @Query({ schema: InvoiceListQuery }) q: InvoiceListQueryDto) {
    return this.svc.list(who, q);
  }

  @Get('invoices/:idOrNo')
  get(@Ctx() who: AuthUser, @Param('idOrNo', { schema: idOrNo }) id: string) {
    return this.svc.get(who, id);
  }

  @Post('invoices')
  create(@Ctx() who: AuthUser, @Body({ schema: InvoiceSchema }) dto: InvoiceDto) {
    return this.svc.save(who, dto);
  }

  @Put('invoices/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: InvoiceSchema }) dto: InvoiceDto) {
    return this.svc.save(who, dto, id);
  }

  @Delete('invoices/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.removeDraft(who, id);
  }

  @Get('quotes')
  quotes(@Ctx() who: AuthUser, @Query({ schema: QuoteListQuery }) q: QuoteListQueryDto) {
    return this.svc.listQuotes(who, q);
  }

  @Post('quotes')
  createQuote(@Ctx() who: AuthUser, @Body({ schema: QuoteSchema }) dto: QuoteDto) {
    return this.svc.saveQuote(who, dto);
  }

  @Put('quotes/:id')
  updateQuote(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: QuoteSchema }) dto: QuoteDto) {
    return this.svc.saveQuote(who, dto, id);
  }

  @Post('quotes/:id/status')
  @HttpCode(200)
  quoteStatus(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: QuoteStatusSchema }) dto: QuoteStatusDto) {
    return this.svc.setQuoteStatus(who, id, dto);
  }

  @Delete('quotes/:id')
  removeQuote(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.removeQuote(who, id);
  }
}
