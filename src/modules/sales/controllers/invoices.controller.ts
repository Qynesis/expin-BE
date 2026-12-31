import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  ApproveSchema, DeclineSchema, InvoiceListQuery, InvoiceSchema, QuoteListQuery, QuoteSchema, QuoteStatusSchema, ReplacementsSchema,
  type ApproveDto, type DeclineDto, type InvoiceDto, type InvoiceListQueryDto, type QuoteDto, type QuoteListQueryDto, type QuoteStatusDto, type ReplacementsDto,
} from '../dto/sales.dto.js';
import { InvoicesService } from '../services/invoices.service.js';

/** A bill by id or by its number (SB-1042). */
const idOrNo = z.string().trim().min(1).max(60);

/**
 * Bills and estimates (docs 04 §4.5). Screen: sell (edit to change); dealers/deliveries/cashbook may view.
 *
 * GET    /api/v1/invoices                ?status(draft|pending|declined|final)&mine&dealerId&soldById&pending&sample&from&to&q&page&size  (+ totalAmount)
 * GET    /api/v1/invoices/:idOrNo        lines, taxes, warehouseId, warehouseSentOn, subInvoices, deliveries, returns, collections, toGo, deliveryStatus, due
 * POST   /api/v1/invoices                { invoiceNo?, dealerId, date, lines, taxes, discount, received, method, final (admins), submit, officeCosts, officeNote, deliverNow?, quoteId? }
 *                                         lines[]: { productId, qty, price, discount?, free?: replacement|gift, returnId? }  officeCosts[]: { kind, head?, label, amount, method }
 * PUT    /api/v1/invoices/:id            records.edit while draft, pending or declined (409 once final)
 * PUT    /api/v1/invoices/:id/replacements  records.edit: { date, lines: [{ productId, qty, returnId?, date? }] } – the whole list (docs 14 §4a)
 * POST   /api/v1/invoices/:id/approve    admins: { date, note? } pending → final (docs 11)
 * POST   /api/v1/invoices/:id/decline    admins: { reason } pending → declined
 * DELETE /api/v1/invoices/:id            draft/pending/declined; a final bill only with records.delete + ?reason=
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

  @Post('invoices/:id/approve')
  @HttpCode(200)
  approve(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ApproveSchema }) dto: ApproveDto) {
    return this.svc.approve(who, id, dto);
  }

  @Post('invoices/:id/decline')
  @HttpCode(200)
  decline(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: DeclineSchema }) dto: DeclineDto) {
    return this.svc.decline(who, id, dto);
  }

  /** docs 14 §4a: the whole list of an approved bill's replacement lines. Answer: the bill. */
  @Put('invoices/:id/replacements')
  replacements(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ReplacementsSchema }) dto: ReplacementsDto) {
    return this.svc.saveReplacements(who, id, dto);
  }

  @Delete('invoices/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: z.object({ reason: z.string().trim().max(500).optional() }) }) q: { reason?: string }) {
    return this.svc.removeDraft(who, id, q.reason);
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
