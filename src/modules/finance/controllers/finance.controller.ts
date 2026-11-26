import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  AssetListQuery,
  AssetSchema,
  CashDayQuery,
  CashRangeQuery,
  ChangeNoteSchema,
  CostChangeSchema,
  CountrySchema,
  DepreciationSchema,
  DisposeSchema,
  DistributeSchema,
  InvestorMoneySchema,
  InvestorSchema,
  InvestorStatusSchema,
  NoteListQuery,
  OpeningSchema,
  PnlQuery,
  PnlRangeQuery,
  SalesQuery,
  TaxPaymentListQuery,
  TaxPaymentSchema,
  TaxRateSchema,
  TaxSettingsSchema,
  TransferListQuery,
  TransferSchema,
  VatQuery,
  type AssetDto,
  type CashRangeQueryDto,
  type ChangeNoteDto,
  type CostChangeDto,
  type CountryDto,
  type DepreciationDto,
  type DisposeDto,
  type DistributeDto,
  type InvestorDto,
  type InvestorMoneyDto,
  type OpeningDto,
  type TaxPaymentDto,
  type TaxRateDto,
  type TaxSettingsDto,
  type TransferDto,
} from '../dto/finance.dto.js';
import { CapitalService } from '../services/capital.service.js';
import { MoneyService } from '../services/money.service.js';
import { ReportsService } from '../services/reports.service.js';

type Q<T extends z.ZodType> = z.infer<T>;

/**
 * Money (docs 04 §4.10–4.15): cashbook, accounts, transfers, tax and VAT, update notes, fixed assets,
 * investors; and reports. Screens: cashbook, accounts, fixed-assets, investors, reports, dashboard.
 *
 * Cashbook   GET /cashbook?date · GET /cashbook/entries?from&to&head&account · GET /cashbook/accounts?date · PUT /cashbook/opening (admin)
 *            GET/POST /account-transfers · DELETE /account-transfers/:id
 * Tax        GET /tax · POST /tax/rates · PUT /tax/rates/:id · PUT /tax/settings · PUT /tax/country (admin) · GET /tax/vat-report?from&to
 *            GET/POST /tax/payments · DELETE /tax/payments/:id
 * Notes      GET/POST /change-notes · DELETE /change-notes/:id · POST /products/cost-change
 * Assets     GET/POST /fixed-assets · PUT/DELETE /fixed-assets/:id · POST /fixed-assets/depreciation (run) · POST /fixed-assets/depreciation/undo
 *            POST /fixed-assets/:id/dispose · POST /fixed-assets/:id/undo-dispose
 * Investors  GET/POST /investors · GET/PUT /investors/:id · POST /investors/:id/status · POST /investor-money · DELETE /investor-money/:id
 *            GET/POST /profit-distributions · DELETE /profit-distributions/:id
 * Reports    GET /reports/pnl?month · GET /reports/pnl-months?from&to · GET /reports/sales?from&to&grain · GET /reports/payables · GET /dashboard
 */
@Controller()
export class FinanceController {
  constructor(
    private readonly money: MoneyService,
    private readonly capital: CapitalService,
    private readonly reports: ReportsService,
  ) {}

  // ---------------------------------------------------------------- cashbook
  @Get('cashbook') day(
    @Ctx() w: AuthUser,
    @Query({ schema: CashDayQuery }) q: Q<typeof CashDayQuery>,
  ) {
    return this.money.day(w, q.date);
  }
  @Get('cashbook/entries') entries(
    @Ctx() w: AuthUser,
    @Query({ schema: CashRangeQuery }) q: CashRangeQueryDto,
  ) {
    return this.money.entries(w, q);
  }
  @Get('cashbook/accounts') accounts(
    @Ctx() w: AuthUser,
    @Query({ schema: CashDayQuery }) q: Q<typeof CashDayQuery>,
  ) {
    return this.money.accounts(w, q.date);
  }
  @Put('cashbook/opening') opening(
    @Ctx() w: AuthUser,
    @Body({ schema: OpeningSchema }) dto: OpeningDto,
  ) {
    return this.money.setOpening(w, dto);
  }
  @Get('account-transfers') transfers(
    @Ctx() w: AuthUser,
    @Query({ schema: TransferListQuery }) q: Q<typeof TransferListQuery>,
  ) {
    return this.money.transfers(w, q);
  }
  @Post('account-transfers') transfer(
    @Ctx() w: AuthUser,
    @Body({ schema: TransferSchema }) dto: TransferDto,
  ) {
    return this.money.addTransfer(w, dto);
  }
  @Delete('account-transfers/:id') removeTransfer(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.money.removeTransfer(w, id);
  }

  // ---------------------------------------------------------------- tax and notes
  @Get('tax') tax(@Ctx() w: AuthUser) {
    return this.money.taxSetup(w);
  }
  @Post('tax/rates') createRate(
    @Ctx() w: AuthUser,
    @Body({ schema: TaxRateSchema }) dto: TaxRateDto,
  ) {
    return this.money.saveRate(w, dto);
  }
  @Put('tax/rates/:id') updateRate(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: TaxRateSchema }) dto: TaxRateDto,
  ) {
    return this.money.saveRate(w, dto, id);
  }
  @Put('tax/settings') settings(
    @Ctx() w: AuthUser,
    @Body({ schema: TaxSettingsSchema }) dto: TaxSettingsDto,
  ) {
    return this.money.saveSettings(w, dto);
  }
  @Put('tax/country') country(
    @Ctx() w: AuthUser,
    @Body({ schema: CountrySchema }) dto: CountryDto,
  ) {
    return this.money.setCountry(w, dto);
  }
  @Get('tax/vat-report') vat(
    @Ctx() w: AuthUser,
    @Query({ schema: VatQuery }) q: Q<typeof VatQuery>,
  ) {
    return this.money.vatReport(w, q.from, q.to);
  }
  @Get('tax/payments') taxPayments(
    @Ctx() w: AuthUser,
    @Query({ schema: TaxPaymentListQuery }) q: Q<typeof TaxPaymentListQuery>,
  ) {
    return this.money.taxPayments(w, q);
  }
  @Post('tax/payments') payTax(
    @Ctx() w: AuthUser,
    @Body({ schema: TaxPaymentSchema }) dto: TaxPaymentDto,
  ) {
    return this.money.payTax(w, dto);
  }
  @Delete('tax/payments/:id') removeTax(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.money.removeTaxPayment(w, id);
  }
  @Get('change-notes') notes(
    @Ctx() w: AuthUser,
    @Query({ schema: NoteListQuery }) q: Q<typeof NoteListQuery>,
  ) {
    return this.money.notes(w, q);
  }
  @Post('change-notes') addNote(
    @Ctx() w: AuthUser,
    @Body({ schema: ChangeNoteSchema }) dto: ChangeNoteDto,
  ) {
    return this.money.addNote(w, dto);
  }
  @Delete('change-notes/:id') removeNote(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.money.removeNote(w, id);
  }
  @Post('products/cost-change') @HttpCode(200) costChange(
    @Ctx() w: AuthUser,
    @Body({ schema: CostChangeSchema }) dto: CostChangeDto,
  ) {
    return this.money.updateCost(w, dto);
  }

  // ---------------------------------------------------------------- fixed assets
  @Get('fixed-assets') assets(
    @Ctx() w: AuthUser,
    @Query({ schema: AssetListQuery }) q: Q<typeof AssetListQuery>,
  ) {
    return this.capital.assets(w, q);
  }
  @Post('fixed-assets') createAsset(
    @Ctx() w: AuthUser,
    @Body({ schema: AssetSchema }) dto: AssetDto,
  ) {
    return this.capital.saveAsset(w, dto);
  }
  @Post('fixed-assets/depreciation') @HttpCode(200) run(
    @Ctx() w: AuthUser,
    @Body({ schema: DepreciationSchema }) dto: DepreciationDto,
  ) {
    return this.capital.runDepreciation(w, dto);
  }
  @Post('fixed-assets/depreciation/undo') @HttpCode(200) undoRun(
    @Ctx() w: AuthUser,
    @Body({ schema: DepreciationSchema }) dto: DepreciationDto,
  ) {
    return this.capital.undoDepreciation(w, dto);
  }
  @Put('fixed-assets/:id') updateAsset(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: AssetSchema }) dto: AssetDto,
  ) {
    return this.capital.saveAsset(w, dto, id);
  }
  @Delete('fixed-assets/:id') removeAsset(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.capital.removeAsset(w, id);
  }
  @Post('fixed-assets/:id/dispose') @HttpCode(200) dispose(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: DisposeSchema }) dto: DisposeDto,
  ) {
    return this.capital.dispose(w, id, dto);
  }
  @Post('fixed-assets/:id/undo-dispose') @HttpCode(200) undoDispose(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.capital.undoDisposal(w, id);
  }

  // ---------------------------------------------------------------- investors
  @Get('investors') investors(@Ctx() w: AuthUser) {
    return this.capital.investors(w);
  }
  @Get('investors/:id') investor(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.capital.investor(w, id);
  }
  @Post('investors') createInvestor(
    @Ctx() w: AuthUser,
    @Body({ schema: InvestorSchema }) dto: InvestorDto,
  ) {
    return this.capital.saveInvestor(w, dto);
  }
  @Put('investors/:id') updateInvestor(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: InvestorSchema }) dto: InvestorDto,
  ) {
    return this.capital.saveInvestor(w, dto, id);
  }
  @Post('investors/:id/status') @HttpCode(200) investorStatus(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: InvestorStatusSchema }) dto: Q<typeof InvestorStatusSchema>,
  ) {
    return this.capital.setInvestorStatus(w, id, dto.status);
  }
  @Post('investor-money') investorMoney(
    @Ctx() w: AuthUser,
    @Body({ schema: InvestorMoneySchema }) dto: InvestorMoneyDto,
  ) {
    return this.capital.money(w, dto);
  }
  @Delete('investor-money/:id') removeTxn(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.capital.removeTxn(w, id);
  }
  @Get('profit-distributions') distributions(@Ctx() w: AuthUser) {
    return this.capital.distributions(w);
  }
  @Post('profit-distributions') distribute(
    @Ctx() w: AuthUser,
    @Body({ schema: DistributeSchema }) dto: DistributeDto,
  ) {
    return this.capital.distribute(w, dto);
  }
  @Delete('profit-distributions/:id') undoDistribution(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.capital.undoDistribution(w, id);
  }

  // ---------------------------------------------------------------- reports
  @Get('reports/pnl') pnl(
    @Ctx() w: AuthUser,
    @Query({ schema: PnlQuery }) q: Q<typeof PnlQuery>,
  ) {
    return this.reports.pnl(w, q.month);
  }
  @Get('reports/pnl-months') pnlMonths(
    @Ctx() w: AuthUser,
    @Query({ schema: PnlRangeQuery }) q: Q<typeof PnlRangeQuery>,
  ) {
    return this.reports.pnlMonths(w, q.from, q.to);
  }
  @Get('reports/sales') sales(
    @Ctx() w: AuthUser,
    @Query({ schema: SalesQuery }) q: Q<typeof SalesQuery>,
  ) {
    return this.reports.sales(w, q);
  }
  @Get('reports/payables') payables(@Ctx() w: AuthUser) {
    return this.reports.payables(w);
  }
  @Get('dashboard') dashboard(@Ctx() w: AuthUser) {
    return this.reports.dashboard(w);
  }
}
