/**
 * Attendance, leave, written work reports and "My work" (docs 04 §4.20).
 *
 *   register      the office marks a day for many people (keeps their own check-in times)
 *   check-in/out  any login linked to an employee; the time comes from the SERVER clock in the
 *                 caller's time zone, so a changed phone clock cannot back-date it; one a day;
 *                 none on approved leave; location stored with the distance to the workplace
 *   leave         request (overlaps, > 90 days refused) → approve (days written as leave) / decline;
 *                 the person may cancel while pending, or approved leave that has not started
 *   reports       writer, their line manager, staff-reports view (read) / edit (review); never your own
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type ReportStatus } from '@prisma/client';
import { hasLevel, requireLevel } from '../../../common/access.js';
import { addDays, fromDbDate, todayISO, toDbDate } from '../../../common/dates.js';
import { DomainError } from '../../../common/errors/domain.error.js';
import { dayRange, docNo } from '../../../common/ledger.js';
import { d } from '../../../common/money.js';
import { skipTake, toPage } from '../../../common/pagination.js';
import { AuditService } from '../../../infra/audit/audit.service.js';
import { bumpBooksVersion, nextNo } from '../../../infra/prisma/counters.js';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import type {
  AttendanceQueryDto, CheckDto, DayEditDto, LeaveDecisionDto, LeaveListQueryDto, LeaveRequestDto, RegisterDto, ReplyDto, ReportDto, ReportListQueryDto, ReviewDto,
} from '../dto/people.dto.js';
import { StaffService } from './staff.service.js';

const LEAVE_LABEL = { casual: 'Casual leave', sick: 'Sick leave', annual: 'Annual leave', unpaid: 'Unpaid leave', other: 'Other' } as const;
const datesBetween = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end && out.length < 400; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hoursOf = (inAt?: string | null, outAt?: string | null) => (inAt && outAt && minutes(outAt) > minutes(inAt) ? Math.round(((minutes(outAt) - minutes(inAt)) / 60) * 100) / 100 : null);
/** Great-circle distance in metres. */
export function metres(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}
/** Server clock → the caller's local day and HH:MM (tz = the device's getTimezoneOffset(), minutes west of UTC). */
export function localNow(tz: number, now = new Date()) {
  const local = new Date(now.getTime() - tz * 60_000);
  return { date: local.toISOString().slice(0, 10), time: local.toISOString().slice(11, 16) };
}


/**
 * The office register for one day in ONE statement (was one upsert per person: 100 staff = 100
 * round trips). Sets exactly what the register owns; a person's own check-in times, location and
 * leave link are kept.
 */
async function upsertDays(
  tx: Tx,
  date: Date,
  by: string,
  rows: readonly { employeeId: string; status: string; work: string; note: string | null; output: string | null; hours: string | null; source: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  const col = <K extends keyof (typeof rows)[number]>(k: K) => rows.map((r) => r[k]);
  await tx.$executeRaw`
    INSERT INTO "WorkDay" (id, "employeeId", date, status, work, note, output, hours, source, "editedBy", "editedAt")
    SELECT gen_random_uuid(), x.e, ${date}::date, x.s::"DayStatus", x.w, x.n, x.o, x.h, x.src, ${by}, now()
    FROM unnest(${col('employeeId')}::uuid[], ${col('status')}::text[], ${col('work')}::text[], ${col('note')}::text[],
                ${col('output')}::numeric[], ${col('hours')}::numeric[], ${col('source')}::text[]) AS x(e, s, w, n, o, h, src)
    ON CONFLICT ("employeeId", date) DO UPDATE SET
      status = EXCLUDED.status, work = EXCLUDED.work, note = EXCLUDED.note, output = EXCLUDED.output, hours = EXCLUDED.hours,
      source = EXCLUDED.source, "editedBy" = EXCLUDED."editedBy", "editedAt" = EXCLUDED."editedAt"`;
}
@Injectable()
export class PresenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly staff: StaffService,
  ) {}

  private async done(tx: Tx, who: AuthUser, action: string, target: string) {
    await bumpBooksVersion(tx);
    await this.audit.inTx(tx, who, { action, target });
  }

  private me(who: AuthUser): string {
    if (!who.employeeId) throw DomainError.forbidden('Your login is not linked to an employee. Ask an admin to link it.');
    return who.employeeId;
  }

  // ================================================================ attendance
  async attendance(who: AuthUser, q: AttendanceQueryDto) {
    const own = !hasLevel(who, ['attendance', 'employees'], 'view');
    if (own) this.me(who);
    const range = q.date ? { gte: toDbDate(q.date), lte: toDbDate(q.date) } : q.month ? { gte: toDbDate(`${q.month}-01`), lte: toDbDate(addDays(`${q.month}-01`, 31)) } : dayRange(q.from, q.to) ?? { gte: toDbDate(addDays(todayISO(), -30)) };
    const where: Prisma.WorkDayWhereInput = {
      date: range,
      ...(own ? { employeeId: who.employeeId! } : q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.placeId && !own ? { employee: { placeId: q.placeId } } : {}),
    };
    const rows = await this.prisma.workDay.findMany({ where, orderBy: [{ date: 'asc' }], include: { employee: { select: { name: true, placeId: true } } }, take: 5000 });
    const month = q.month ? rows.filter((r) => fromDbDate(r.date).startsWith(q.month!)) : rows;
    // day board for a single day: at work, late, away from site, not marked
    let board = null;
    if (q.date && !own) {
      const people = await this.prisma.employee.findMany({ where: { active: true, ...(q.placeId ? { placeId: q.placeId } : {}) }, select: { id: true, name: true, placeId: true } });
      const places = new Map((await this.prisma.workPlace.findMany()).map((p) => [p.id, p]));
      const marked = new Map(month.map((r) => [r.employeeId, r]));
      board = people.map((p) => {
        const r = marked.get(p.id);
        const place = p.placeId ? places.get(p.placeId) : undefined;
        const late = !!(r?.inAt && place?.startTime && minutes(r.inAt) > minutes(place.startTime) + (place.graceMin ?? 0));
        const away = !!(r?.distance != null && place?.radius && r.distance > place.radius);
        return { employee: { id: p.id, name: p.name }, status: r?.status ?? null, inAt: r?.inAt ?? null, outAt: r?.outAt ?? null, late, away };
      });
    }
    return { rows: month, board };
  }

  /** The office register for one day: replaces those people's day, keeping their own check-in times. */
  saveRegister(who: AuthUser, dto: RegisterDto) {
    requireLevel(who, ['attendance', 'employees'], 'edit');
    if (dto.date > todayISO()) throw DomainError.badRequest('Attendance cannot be marked for a future day.');
    const date = toDbDate(dto.date);
    return this.prisma.tx(async (tx) => {
      const ids = dto.rows.map((r) => r.employeeId);
      if ((await tx.employee.count({ where: { id: { in: [...new Set(ids)] } } })) !== new Set(ids).size) throw DomainError.badRequest('One of the people does not exist.');
      const before = new Map((await tx.workDay.findMany({ where: { date, employeeId: { in: ids } } })).map((x) => [x.employeeId, x]));
      // the same person twice in one register: the last row wins, as it always did
      const rows = [...new Map(dto.rows.map((r) => [r.employeeId, r])).values()].map((r) => {
        const was = before.get(r.employeeId);
        const h = r.hours ?? hoursOf(was?.inAt, was?.outAt);
        return {
          employeeId: r.employeeId, status: r.status, work: r.work, note: r.note ?? null,
          output: r.output == null ? null : d(r.output).toFixed(2), hours: h == null ? null : d(h).toFixed(2),
          source: was?.source === 'self' ? 'self' : 'office',
        };
      });
      await upsertDays(tx, date, who.name, rows);
      await this.done(tx, who, 'attendance.register', `attendance:${dto.date}`);
      return { ok: true as const, saved: dto.rows.length };
    });
  }

  /** Correct one person's day; an empty status clears it. */
  editDay(who: AuthUser, dto: DayEditDto) {
    requireLevel(who, ['attendance', 'employees'], 'edit');
    if (dto.date > todayISO()) throw DomainError.badRequest('A future day cannot be marked.');
    const date = toDbDate(dto.date);
    return this.prisma.tx(async (tx) => {
      if (!(await tx.employee.findUnique({ where: { id: dto.employeeId }, select: { id: true } }))) throw DomainError.badRequest('That person does not exist.');
      const key = { employeeId_date: { employeeId: dto.employeeId, date } };
      if (!dto.status) {
        await tx.workDay.deleteMany({ where: { employeeId: dto.employeeId, date } });
      } else {
        const cur = await tx.workDay.findUnique({ where: key });
        const h = hoursOf(dto.inAt, dto.outAt) ?? (dto.status === 'present' ? 8 : dto.status === 'half' ? 4 : null);
        const data = {
          status: dto.status, inAt: dto.inAt || null, outAt: dto.outAt || null, work: dto.work, output: dto.output ? d(dto.output) : null, note: dto.note || null,
          hours: h == null ? null : d(h), source: cur?.source === 'self' ? 'self' : 'office', editedBy: who.name, editedAt: new Date(),
        };
        await tx.workDay.upsert({ where: key, create: { employeeId: dto.employeeId, date, ...data }, update: data });
      }
      await this.done(tx, who, 'attendance.day_edited', `employee:${dto.employeeId}`);
      return tx.workDay.findUnique({ where: key });
    });
  }

  check(who: AuthUser, dto: CheckDto) {
    const employeeId = this.me(who);
    const { date: day, time } = localNow(dto.tz);
    const date = toDbDate(day);
    return this.prisma.tx(async (tx) => {
      const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true, active: true, placeId: true } });
      if (!e || !e.active) throw DomainError.forbidden('You are no longer on the staff list.');
      const key = { employeeId_date: { employeeId, date } };
      const cur = await tx.workDay.findUnique({ where: key });
      if (dto.op === 'in') {
        if (cur?.inAt) throw DomainError.conflict(`You already checked in at ${cur.inAt}.`);
        if (cur?.status === 'leave') throw DomainError.badRequest('You are on leave today.');
        const place = (await this.staff.postingOf(tx, e, day)).place;
        const distance = dto.lat != null && dto.lng != null && place?.lat != null && place?.lng != null ? metres(dto.lat, dto.lng, place.lat, place.lng) : null;
        const data = { status: 'present' as const, inAt: time, source: 'self', lat: dto.lat ?? null, lng: dto.lng ?? null, distance };
        await tx.workDay.upsert({ where: key, create: { employeeId, date, work: '', ...data }, update: data });
        const late = !!(place?.startTime && minutes(time) > minutes(place.startTime) + (place.graceMin ?? 0));
        await this.done(tx, who, 'attendance.check_in', `employee:${employeeId}`);
        return { date: day, inAt: time, late, distance, atSite: distance == null || !place?.radius ? null : distance <= place.radius };
      }
      if (!cur?.inAt) throw DomainError.badRequest('Check in first.');
      if (cur.outAt) throw DomainError.conflict(`You already checked out at ${cur.outAt}.`);
      const h = hoursOf(cur.inAt, time);
      await tx.workDay.update({ where: key, data: { outAt: time, hours: h == null ? null : d(h), ...(dto.work ? { work: dto.work } : {}), ...(dto.output ? { output: d(dto.output) } : {}) } });
      await this.done(tx, who, 'attendance.check_out', `employee:${employeeId}`);
      return { date: day, inAt: cur.inAt, outAt: time, hours: h };
    });
  }

  // ================================================================ leave
  async leaves(who: AuthUser, q: LeaveListQueryDto) {
    const office = hasLevel(who, ['employees', 'attendance'], 'view');
    if (!office) this.me(who);
    const where: Prisma.LeaveRequestWhereInput = {
      ...(!office ? { employeeId: who.employeeId! } : q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.pending ? { status: 'pending' } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({ where, orderBy: [{ status: 'asc' }, { askedAt: 'desc' }], ...skipTake(q) }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    const names = new Map((await this.prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.employeeId) } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
    return toPage(rows.map((r) => ({ ...r, employeeName: names.get(r.employeeId) ?? '', days: r.half ? 0.5 : datesBetween(fromDbDate(r.fromDate), fromDbDate(r.toDate)).length })), total, q);
  }

  /** Used, waiting and left this year, per kind. */
  async leaveBalance(who: AuthUser, employeeId?: string, year = Number(todayISO().slice(0, 4))) {
    const id = employeeId && hasLevel(who, ['employees', 'attendance'], 'view') ? employeeId : this.me(who);
    const [rows, co] = await Promise.all([
      this.prisma.leaveRequest.findMany({ where: { employeeId: id, status: { in: ['approved', 'pending'] }, fromDate: { gte: toDbDate(`${year}-01-01`), lte: toDbDate(`${year}-12-31`) } } }),
      this.prisma.company.findUnique({ where: { id: 1 }, select: { leaveQuota: true } }),
    ]);
    const quota = (co?.leaveQuota ?? {}) as Record<string, number>;
    return (Object.keys(LEAVE_LABEL) as (keyof typeof LEAVE_LABEL)[]).map((kind) => {
      const days = (r: (typeof rows)[number]) => (r.half ? 0.5 : datesBetween(fromDbDate(r.fromDate), fromDbDate(r.toDate)).length);
      const used = rows.filter((r) => r.kind === kind && r.status === 'approved').reduce((a, r) => a + days(r), 0);
      const pending = rows.filter((r) => r.kind === kind && r.status === 'pending').reduce((a, r) => a + days(r), 0);
      const q = quota[kind] ?? null;
      return { kind, label: LEAVE_LABEL[kind], quota: q, used, pending, left: q == null ? null : Math.max(q - used, 0) };
    });
  }

  requestLeave(who: AuthUser, dto: LeaveRequestDto) {
    // anyone may ask for themselves; the office may ask on someone's behalf
    const forOther = dto.employeeId && dto.employeeId !== who.employeeId;
    if (forOther) requireLevel(who, 'employees', 'edit');
    const employeeId = forOther ? dto.employeeId! : this.me(who);
    if (datesBetween(dto.from, dto.to).length > 90) throw DomainError.badRequest('Ask for at most 90 days at a time.');
    return this.prisma.tx(async (tx) => {
      const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { active: true } });
      if (!e || !e.active) throw DomainError.badRequest('This person has left.');
      const clash = await tx.leaveRequest.findFirst({ where: { employeeId, status: { in: ['pending', 'approved'] }, fromDate: { lte: toDbDate(dto.to) }, toDate: { gte: toDbDate(dto.from) } } });
      if (clash) throw DomainError.conflict(`These days overlap leave already asked for (${clash.number}, ${fromDbDate(clash.fromDate)} to ${fromDbDate(clash.toDate)}).`);
      const r = await tx.leaveRequest.create({
        data: { number: docNo('LV', await nextNo(tx, 'lv'), 3), employeeId, kind: dto.kind, fromDate: toDbDate(dto.from), toDate: toDbDate(dto.to), half: dto.half, reason: dto.reason, askedAt: new Date(), askedBy: who.name },
      });
      await this.done(tx, who, 'leave.requested', `leave:${r.id}`);
      return r;
    });
  }

  cancelLeave(who: AuthUser, id: string) {
    return this.prisma.tx(async (tx) => {
      const r = await tx.leaveRequest.findUnique({ where: { id } });
      if (!r) throw DomainError.notFound('That leave request');
      const office = hasLevel(who, 'employees', 'edit');
      if (!office && r.employeeId !== who.employeeId) throw DomainError.forbidden('That is not your request.');
      if (r.status === 'approved' && fromDbDate(r.fromDate) <= todayISO() && !office) throw DomainError.badRequest('This leave has already started; ask the office to change it.');
      if (r.status !== 'pending' && r.status !== 'approved') throw DomainError.badRequest('This request is already closed.');
      await tx.leaveRequest.update({ where: { id }, data: { status: 'cancelled' } });
      await tx.workDay.deleteMany({ where: { leaveId: id } });
      await this.done(tx, who, 'leave.cancelled', `leave:${id}`);
      return { ok: true as const };
    });
  }

  /** Approve (days go into the register as leave, or a half day) or decline with an answer. */
  decideLeave(who: AuthUser, id: string, dto: LeaveDecisionDto) {
    requireLevel(who, 'employees', 'edit');
    if (!dto.approve && !dto.answer) throw DomainError.badRequest('Say why it is declined.');
    return this.prisma.tx(async (tx) => {
      const r = await tx.leaveRequest.findUnique({ where: { id } });
      if (!r) throw DomainError.notFound('That leave request');
      if (r.status !== 'pending') throw DomainError.conflict('This request was already answered.');
      if (r.employeeId === who.employeeId) throw DomainError.forbidden('You cannot answer your own leave request.');
      await tx.leaveRequest.update({ where: { id }, data: { status: dto.approve ? 'approved' : 'declined', decidedBy: who.name, decidedAt: new Date(), answer: dto.answer || null } });
      if (dto.approve) {
        // every day of the leave in one statement (a 14-day leave was 14 round trips)
        const days = datesBetween(fromDbDate(r.fromDate), fromDbDate(r.toDate)).map((day) => toDbDate(day));
        const status = r.half ? 'half' : 'leave';
        await tx.$executeRaw`
          INSERT INTO "WorkDay" (id, "employeeId", date, status, work, note, "leaveId", source, "editedBy", "editedAt")
          SELECT gen_random_uuid(), ${r.employeeId}::uuid, x.day, ${status}::"DayStatus", '', ${`${LEAVE_LABEL[r.kind]} · ${r.number}`}, ${r.id}::uuid, 'office', ${who.name}, now()
          FROM unnest(${days}::date[]) AS x(day)
          ON CONFLICT ("employeeId", date) DO UPDATE SET
            status = EXCLUDED.status, work = EXCLUDED.work, note = EXCLUDED.note, "leaveId" = EXCLUDED."leaveId",
            source = EXCLUDED.source, "editedBy" = EXCLUDED."editedBy", "editedAt" = EXCLUDED."editedAt"`;
      }
      await this.done(tx, who, dto.approve ? 'leave.approved' : 'leave.declined', `leave:${id}`);
      return tx.leaveRequest.findUnique({ where: { id } });
    });
  }

  // ================================================================ written reports
  /** Who may read a report: the writer, their line manager, staff-reports view. Review: manager or staff-reports edit (never your own). */
  private async access(who: AuthUser, employeeId: string) {
    const mine = who.employeeId === employeeId;
    const manager = !!who.employeeId && (await this.prisma.employee.count({ where: { id: employeeId, managerId: who.employeeId } })) > 0;
    const read = mine || manager || hasLevel(who, 'staff-reports', 'view');
    const review = !mine && (manager || hasLevel(who, 'staff-reports', 'edit'));
    return { mine, read, review };
  }

  async reports(who: AuthUser, q: ReportListQueryDto) {
    const all = hasLevel(who, 'staff-reports', 'view');
    let scope: Prisma.WorkReportWhereInput;
    if (q.mine || !all) {
      if (!who.employeeId) throw DomainError.forbidden('You do not have access to this screen.');
      const team = q.mine ? [] : (await this.prisma.employee.findMany({ where: { managerId: who.employeeId }, select: { id: true } })).map((e) => e.id);
      scope = { employeeId: { in: [who.employeeId, ...team] } };
    } else scope = q.employeeId ? { employeeId: q.employeeId } : {};
    const where: Prisma.WorkReportWhereInput = {
      ...scope,
      ...(q.status ? { status: q.status } : {}),
      ...(dayRange(q.from, q.to) ? { fromDate: dayRange(q.from, q.to) } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { number: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workReport.findMany({ where, orderBy: { submittedAt: 'desc' }, ...skipTake(q), omit: { body: true }, include: { _count: { select: { replies: true } } } }),
      this.prisma.workReport.count({ where }),
    ]);
    return toPage(rows, total, q);
  }

  async report(who: AuthUser, id: string) {
    const r = await this.prisma.workReport.findUnique({ where: { id }, include: { replies: { orderBy: { at: 'asc' } } } });
    if (!r) throw DomainError.notFound('That report');
    const a = await this.access(who, r.employeeId);
    if (!a.read) throw DomainError.forbidden('You do not have access to this report.');
    return { ...r, canReview: a.review, canEdit: a.mine && (r.status === 'submitted' || r.status === 'changes') };
  }

  submitReport(who: AuthUser, dto: ReportDto, id?: string) {
    const employeeId = this.me(who);
    if (dto.from > todayISO()) throw DomainError.badRequest('A report cannot be for a future period.');
    return this.prisma.tx(async (tx) => {
      const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { active: true } });
      if (!e?.active) throw DomainError.forbidden('This person has left.');
      const data = { kind: dto.kind, fromDate: toDbDate(dto.from), toDate: toDbDate(dto.to), title: dto.title, body: dto.body, attachments: dto.attachments as Prisma.InputJsonValue };
      let r;
      if (id) {
        const cur = await tx.workReport.findUnique({ where: { id } });
        if (!cur) throw DomainError.notFound('That report');
        if (cur.employeeId !== employeeId) throw DomainError.forbidden('That is not your report.');
        if (cur.status !== 'submitted' && cur.status !== 'changes') throw DomainError.conflict('This report has been reviewed; write a new one or reply instead.');
        r = await tx.workReport.update({ where: { id }, data: { ...data, status: 'submitted', version: { increment: 1 } } });
        await tx.reportReply.create({ data: { reportId: id, at: new Date(), by: who.name, byEmployee: employeeId, text: cur.status === 'changes' ? 'Changed the report and sent it again.' : 'Edited the report.', status: 'submitted' } });
      } else {
        r = await tx.workReport.create({ data: { ...data, number: docNo('WR', await nextNo(tx, 'wr'), 3), employeeId, submittedAt: new Date() } });
      }
      await this.done(tx, who, id ? 'report.edited' : 'report.submitted', `report:${r.id}`);
      return r;
    });
  }

  withdrawReport(who: AuthUser, id: string) {
    const employeeId = this.me(who);
    return this.prisma.tx(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw DomainError.notFound('That report');
      if (r.employeeId !== employeeId) throw DomainError.forbidden('That is not your report.');
      if (r.status !== 'submitted') throw DomainError.badRequest('Only a report still waiting can be withdrawn.');
      await tx.workReport.update({ where: { id }, data: { status: 'withdrawn' } });
      await tx.reportReply.create({ data: { reportId: id, at: new Date(), by: who.name, byEmployee: employeeId, text: 'Withdrew the report.', status: 'withdrawn' } });
      await this.done(tx, who, 'report.withdrawn', `report:${id}`);
      return { ok: true as const };
    });
  }

  async reviewReport(who: AuthUser, id: string, dto: ReviewDto) {
    if (dto.status === 'changes' && !dto.comment) throw DomainError.badRequest('Say what should change.');
    await this.prisma.tx(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw DomainError.notFound('That report');
      const a = await this.access(who, r.employeeId);
      if (a.mine) throw DomainError.forbidden('You cannot review your own report.');
      if (!a.review) throw DomainError.forbidden('Only their manager or the office can review this report.');
      if (r.status === 'withdrawn') throw DomainError.badRequest('This report was withdrawn.');
      await tx.workReport.update({ where: { id }, data: { status: dto.status as ReportStatus, reviewedBy: who.name, reviewedAt: new Date() } });
      await tx.reportReply.create({ data: { reportId: id, at: new Date(), by: who.name, byEmployee: who.employeeId, text: dto.comment, attachments: dto.attachments?.length ? (dto.attachments as Prisma.InputJsonValue) : undefined, status: dto.status as ReportStatus } });
      await this.done(tx, who, `report.${dto.status}`, `report:${id}`);
    });
    // read after the commit, so the answer shows the new status
    return this.report(who, id);
  }

  replyReport(who: AuthUser, id: string, dto: ReplyDto) {
    if (!dto.text && !dto.attachments?.length) throw DomainError.badRequest('Write something or attach a file.');
    return this.prisma.tx(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id }, include: { _count: { select: { replies: true } } } });
      if (!r) throw DomainError.notFound('That report');
      if (!(await this.access(who, r.employeeId)).read) throw DomainError.forbidden('You do not have access to this report.');
      if (r._count.replies >= 200) throw DomainError.badRequest('This conversation is full; start a new report.');
      await tx.reportReply.create({ data: { reportId: id, at: new Date(), by: who.name, byEmployee: who.employeeId, text: dto.text, attachments: dto.attachments?.length ? (dto.attachments as Prisma.InputJsonValue) : undefined } });
      await this.done(tx, who, 'report.replied', `report:${id}`);
      return { ok: true as const };
    });
  }

  // ================================================================ my work
  /** Only the signed-in person's own rows (docs 04 §4.20 "My work"). */
  async myWork(who: AuthUser) {
    const id = this.me(who);
    const m = todayISO().slice(0, 7);
    const e = await this.prisma.employee.findUnique({ where: { id }, omit: { legacyId: true, nid: true }, include: { history: { orderBy: { date: 'desc' }, take: 50 } } });
    if (!e) throw DomainError.notFound('Your employee record');
    const [posting, days, leave, balance, advances, paid, sales, reports] = await Promise.all([
      this.staff.postingOf(this.prisma, e),
      this.prisma.workDay.findMany({ where: { employeeId: id, date: { gte: toDbDate(`${m}-01`) } }, orderBy: { date: 'asc' } }),
      this.prisma.leaveRequest.findMany({ where: { employeeId: id }, orderBy: { askedAt: 'desc' }, take: 20 }),
      this.leaveBalance(who),
      this.prisma.advance.findMany({ where: { employeeId: id }, orderBy: { date: 'desc' }, take: 20 }),
      this.prisma.payrollLine.findMany({ where: { employeeId: id }, include: { run: { select: { month: true, date: true } } }, orderBy: { run: { date: 'desc' } }, take: 24 }),
      this.prisma.invoice.aggregate({ where: { soldById: id, status: 'final', sample: false, date: { gte: toDbDate(`${m}-01`) } }, _sum: { total: true }, _count: { _all: true } }),
      this.prisma.workReport.findMany({ where: { employeeId: id }, orderBy: { submittedAt: 'desc' }, take: 20, omit: { body: true } }),
    ]);
    const today = days.find((x) => fromDbDate(x.date) === todayISO()) ?? null;
    return { employee: e, posting, today, month: { days, sales: sales._sum.total ?? d(0), bills: sales._count._all, target: e.salesTarget }, leave, balance, advances, payments: paid, reports };
  }
}
