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
import { month, uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  AdvanceListQuery,
  AdvanceSchema,
  AttendanceQuery,
  CheckSchema,
  DayEditSchema,
  EmployeeListQuery,
  EmployeeSchema,
  JobEventSchema,
  LeaveDecisionSchema,
  LeaveListQuery,
  LeaveRequestSchema,
  PayrollQuery,
  PaySchema,
  PlaceSchema,
  QuotaSchema,
  RegisterSchema,
  ReplySchema,
  ReportListQuery,
  ReportSchema,
  ReviewSchema,
  StatusSchema,
  TargetsSchema,
  TransferListQuery,
  TransferSchema,
  type AdvanceDto,
  type AdvanceListQueryDto,
  type AttendanceQueryDto,
  type CheckDto,
  type DayEditDto,
  type EmployeeDto,
  type EmployeeListQueryDto,
  type JobEventDto,
  type LeaveDecisionDto,
  type LeaveListQueryDto,
  type LeaveRequestDto,
  type PayDto,
  type PlaceDto,
  type QuotaDto,
  type RegisterDto,
  type ReplyDto,
  type ReportDto,
  type ReportListQueryDto,
  type ReviewDto,
  type StatusDto,
  type TargetsDto,
  type TransferDto,
  type TransferListQueryDto,
} from '../dto/people.dto.js';
import { PresenceService } from '../services/presence.service.js';
import { StaffService } from '../services/staff.service.js';

const RunsQuery = z.object({ month: month.optional() });
const PlacesQuery = z.object({
  archived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
const BalanceQuery = z.object({
  employeeId: uuid.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

/**
 * People (docs 04 §4.10, §4.20). Screens: employees, attendance, staff-reports; my-work for everyone linked to an employee.
 *
 * Employees   GET/POST /employees · GET/PUT /employees/:id · POST /employees/:id/status · POST/DELETE /employees/:id/history[/:eventId] · PUT /sales-targets
 * Advances    GET/POST /advances
 * Payroll     GET /payroll?month= (salary, commission, daily wages, contracts, totals) · POST /payroll (pay) · GET /payroll/runs?month=
 * Places      GET /workplaces?archived · POST /workplaces · PUT/DELETE /workplaces/:id
 * Transfers   GET/POST /staff-transfers · DELETE /staff-transfers/:id (only before it takes effect)
 * Attendance  GET /attendance?date|month|from&to&employeeId&placeId · PUT /attendance/register · PUT /attendance/day · POST /attendance/check { op: in|out, tz, … }
 * Leave       GET/POST /leave · POST /leave/:id/decide · DELETE /leave/:id · GET /leave/balance · PUT /leave/quota (admin)
 * Reports     GET/POST /work-reports · GET/PUT /work-reports/:id · POST /work-reports/:id/withdraw|review|reply
 * My work     GET /my-work
 */
@Controller()
export class PeopleController {
  constructor(
    private readonly staff: StaffService,
    private readonly presence: PresenceService,
  ) {}

  // ---------------------------------------------------------------- employees
  @Get('employees') list(
    @Ctx() w: AuthUser,
    @Query({ schema: EmployeeListQuery }) q: EmployeeListQueryDto,
  ) {
    return this.staff.list(w, q);
  }
  @Get('employees/:id') get(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.staff.get(w, id);
  }
  @Post('employees') create(
    @Ctx() w: AuthUser,
    @Body({ schema: EmployeeSchema }) dto: EmployeeDto,
  ) {
    return this.staff.save(w, dto);
  }
  @Put('employees/:id') update(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: EmployeeSchema }) dto: EmployeeDto,
  ) {
    return this.staff.save(w, dto, id);
  }
  @Post('employees/:id/status') @HttpCode(200) status(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: StatusSchema }) dto: StatusDto,
  ) {
    return this.staff.setStatus(w, id, dto);
  }
  @Post('employees/:id/history') history(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: JobEventSchema }) dto: JobEventDto,
  ) {
    return this.staff.addJobEvent(w, id, dto);
  }
  @Delete('employees/:id/history/:eventId') removeHistory(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Param('eventId', { schema: uuid }) e: string,
  ) {
    return this.staff.removeJobEvent(w, id, e);
  }
  @Put('sales-targets') targets(
    @Ctx() w: AuthUser,
    @Body({ schema: TargetsSchema }) dto: TargetsDto,
  ) {
    return this.staff.setTargets(w, dto);
  }

  // ---------------------------------------------------------------- money to staff
  @Get('advances') advances(
    @Ctx() w: AuthUser,
    @Query({ schema: AdvanceListQuery }) q: AdvanceListQueryDto,
  ) {
    return this.staff.advances(w, q);
  }
  @Post('advances') advance(
    @Ctx() w: AuthUser,
    @Body({ schema: AdvanceSchema }) dto: AdvanceDto,
  ) {
    return this.staff.addAdvance(w, dto);
  }
  @Get('payroll/runs') runs(
    @Ctx() w: AuthUser,
    @Query({ schema: RunsQuery }) q: { month?: string },
  ) {
    return this.staff.runs(w, q.month);
  }
  @Get('payroll') payroll(
    @Ctx() w: AuthUser,
    @Query({ schema: PayrollQuery }) q: { month: string },
  ) {
    return this.staff.payroll(w, q.month);
  }
  @Post('payroll') pay(
    @Ctx() w: AuthUser,
    @Body({ schema: PaySchema }) dto: PayDto,
  ) {
    return this.staff.pay(w, dto);
  }

  // ---------------------------------------------------------------- workplaces and transfers
  @Get('workplaces') places(
    @Ctx() w: AuthUser,
    @Query({ schema: PlacesQuery }) q: { archived?: boolean },
  ) {
    return this.staff.places(w, q.archived);
  }
  @Post('workplaces') createPlace(
    @Ctx() w: AuthUser,
    @Body({ schema: PlaceSchema }) dto: PlaceDto,
  ) {
    return this.staff.savePlace(w, dto);
  }
  @Put('workplaces/:id') updatePlace(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: PlaceSchema }) dto: PlaceDto,
  ) {
    return this.staff.savePlace(w, dto, id);
  }
  @Delete('workplaces/:id') removePlace(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.staff.removePlace(w, id);
  }
  @Get('staff-transfers') transfers(
    @Ctx() w: AuthUser,
    @Query({ schema: TransferListQuery }) q: TransferListQueryDto,
  ) {
    return this.staff.transfers(w, q);
  }
  @Post('staff-transfers') transfer(
    @Ctx() w: AuthUser,
    @Body({ schema: TransferSchema }) dto: TransferDto,
  ) {
    return this.staff.transfer(w, dto);
  }
  @Delete('staff-transfers/:id') cancelTransfer(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.staff.cancelTransfer(w, id);
  }

  // ---------------------------------------------------------------- attendance
  @Get('attendance') attendance(
    @Ctx() w: AuthUser,
    @Query({ schema: AttendanceQuery }) q: AttendanceQueryDto,
  ) {
    return this.presence.attendance(w, q);
  }
  @Put('attendance/register') register(
    @Ctx() w: AuthUser,
    @Body({ schema: RegisterSchema }) dto: RegisterDto,
  ) {
    return this.presence.saveRegister(w, dto);
  }
  @Put('attendance/day') day(
    @Ctx() w: AuthUser,
    @Body({ schema: DayEditSchema }) dto: DayEditDto,
  ) {
    return this.presence.editDay(w, dto);
  }
  @Post('attendance/check') @HttpCode(200) check(
    @Ctx() w: AuthUser,
    @Body({ schema: CheckSchema }) dto: CheckDto,
  ) {
    return this.presence.check(w, dto);
  }

  // ---------------------------------------------------------------- leave
  @Get('leave/balance') balance(
    @Ctx() w: AuthUser,
    @Query({ schema: BalanceQuery }) q: { employeeId?: string; year?: number },
  ) {
    return this.presence.leaveBalance(w, q.employeeId, q.year);
  }
  @Put('leave/quota') quota(
    @Ctx() w: AuthUser,
    @Body({ schema: QuotaSchema }) dto: QuotaDto,
  ) {
    return this.staff.setLeaveQuota(w, dto);
  }
  @Get('leave') leaves(
    @Ctx() w: AuthUser,
    @Query({ schema: LeaveListQuery }) q: LeaveListQueryDto,
  ) {
    return this.presence.leaves(w, q);
  }
  @Post('leave') ask(
    @Ctx() w: AuthUser,
    @Body({ schema: LeaveRequestSchema }) dto: LeaveRequestDto,
  ) {
    return this.presence.requestLeave(w, dto);
  }
  @Post('leave/:id/decide') @HttpCode(200) decide(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: LeaveDecisionSchema }) dto: LeaveDecisionDto,
  ) {
    return this.presence.decideLeave(w, id, dto);
  }
  @Delete('leave/:id') cancelLeave(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.presence.cancelLeave(w, id);
  }

  // ---------------------------------------------------------------- written reports
  @Get('work-reports') reports(
    @Ctx() w: AuthUser,
    @Query({ schema: ReportListQuery }) q: ReportListQueryDto,
  ) {
    return this.presence.reports(w, q);
  }
  @Get('work-reports/:id') report(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.presence.report(w, id);
  }
  @Post('work-reports') submit(
    @Ctx() w: AuthUser,
    @Body({ schema: ReportSchema }) dto: ReportDto,
  ) {
    return this.presence.submitReport(w, dto);
  }
  @Put('work-reports/:id') edit(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: ReportSchema }) dto: ReportDto,
  ) {
    return this.presence.submitReport(w, dto, id);
  }
  @Post('work-reports/:id/withdraw') @HttpCode(200) withdraw(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
  ) {
    return this.presence.withdrawReport(w, id);
  }
  @Post('work-reports/:id/review') @HttpCode(200) review(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: ReviewSchema }) dto: ReviewDto,
  ) {
    return this.presence.reviewReport(w, id, dto);
  }
  @Post('work-reports/:id/reply') reply(
    @Ctx() w: AuthUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: ReplySchema }) dto: ReplyDto,
  ) {
    return this.presence.replyReport(w, id, dto);
  }

  // ---------------------------------------------------------------- my work
  @Get('my-work') myWork(@Ctx() w: AuthUser) {
    return this.presence.myWork(w);
  }
}
