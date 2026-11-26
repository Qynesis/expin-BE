import { z } from 'zod';
import { attachments, boolQuery, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, month, nonNegativeMoney, positiveMoney, uuid } from '../../../common/validation.js';

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optUuid = z.preprocess(blankToUndef, uuid.optional());
const optDate = z.preprocess(blankToUndef, isoDate.optional());
const text = (max: number) => z.string().trim().max(max).default('');
const hhmm = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Times look like 09:05');

export const EmployeeSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the name').max(200),
    phone: text(40), jobTitle: text(120), department: text(120),
    kind: z.enum(['staff', 'worker']).default('staff'),
    payType: z.enum(['salary', 'sales', 'daily', 'contract']).default('salary'),
    salary: nonNegativeMoney.default(0),
    /** Commission percent for payType "sales". */
    rate: z.number().min(0).max(100).default(0),
    commissionOn: z.enum(['sales', 'collection']).default('sales'),
    dailyRate: nonNegativeMoney.optional(),
    contract: z.object({ amount: positiveMoney, start: isoDate, end: isoDate, work: text(500) }).optional(),
    joined: isoDate,
    salesTarget: nonNegativeMoney.nullable().optional(),
    address: text(500), nid: text(40), emergency: text(200), note: text(2000),
    placeId: optUuid, managerId: optUuid,
    extra: z.array(z.object({ label: z.string().trim().max(60), value: z.string().trim().max(500) })).max(30).default([]),
    custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
  })
  .refine((e) => e.payType !== 'daily' || (e.dailyRate ?? 0) > 0, { message: 'Enter the daily wage', path: ['dailyRate'] })
  .refine((e) => e.payType !== 'contract' || !!e.contract, { message: 'Enter the contract amount', path: ['contract'] })
  .refine((e) => !e.contract || e.contract.end >= e.contract.start, { message: 'The contract ends before it starts', path: ['contract'] });
export type EmployeeDto = z.infer<typeof EmployeeSchema>;

export const EmployeeListQuery = z.object({ ...pageFields, active: boolQuery.optional(), kind: z.enum(['staff', 'worker']).optional(), payType: z.enum(['salary', 'sales', 'daily', 'contract']).optional(), placeId: uuid.optional() });
export type EmployeeListQueryDto = z.infer<typeof EmployeeListQuery>;

export const JobEventSchema = z.object({ date: isoDate, kind: z.enum(['role', 'pay', 'department', 'contract', 'note', 'transfer']).default('note'), text: z.string().trim().min(1, 'Write what happened').max(1000) });
export type JobEventDto = z.infer<typeof JobEventSchema>;
export const StatusSchema = z.object({ left: z.boolean(), date: isoDate, reason: z.string().trim().max(500).optional() });
export type StatusDto = z.infer<typeof StatusSchema>;

export const AdvanceSchema = z.object({ employeeId: uuid, date: isoDate, amount: positiveMoney, method: payMethod, attachments });
export type AdvanceDto = z.infer<typeof AdvanceSchema>;
export const AdvanceListQuery = z.object({ ...pageFields, ...dateRange, employeeId: uuid.optional() });
export type AdvanceListQueryDto = z.infer<typeof AdvanceListQuery>;

export const PayrollQuery = z.object({ month });
export const PaySchema = z.object({
  month, date: isoDate, method: payMethod,
  lines: z.array(z.object({ employeeId: uuid, kind: z.enum(['salary', 'commission', 'wage', 'contract']), amount: positiveMoney })).min(1, 'Pick at least one person').max(500),
});
export type PayDto = z.infer<typeof PaySchema>;
export const TargetsSchema = z.object({ company: nonNegativeMoney.default(0), staff: z.record(z.uuid(), nonNegativeMoney).default({}) });
export type TargetsDto = z.infer<typeof TargetsSchema>;

// ------------------------------------------------------------------ workplaces and transfers
export const PlaceSchema = z.object({
  name: z.string().trim().min(1, 'Name the place, e.g. Head office, Dhaka North region').max(200),
  kind: z.enum(['office', 'warehouse', 'factory', 'region', 'branch', 'other']).default('office'),
  region: text(120), area: text(500), address: text(500), headId: optUuid, headName: z.string().trim().max(200).optional(), phone: text(40), hours: text(120), note: text(2000),
  siteId: optUuid,
  lat: z.number().min(-90).max(90).nullable().optional(), lng: z.number().min(-180).max(180).nullable().optional(), radius: z.number().int().min(10).max(50_000).nullable().optional(),
  startTime: hhmm.nullable().optional(), graceMin: z.number().int().min(0).max(240).nullable().optional(),
});
export type PlaceDto = z.infer<typeof PlaceSchema>;
export const TransferSchema = z.object({
  employeeId: uuid, toId: uuid, date: isoDate, orderNo: text(60), reason: z.string().trim().min(1, 'Write why they are moved').max(500),
  newRole: z.string().trim().max(120).optional(), allowance: nonNegativeMoney.optional(), note: text(1000),
});
export type TransferDto = z.infer<typeof TransferSchema>;
export const TransferListQuery = z.object({ ...pageFields, ...dateRange, employeeId: uuid.optional(), placeId: uuid.optional() });
export type TransferListQueryDto = z.infer<typeof TransferListQuery>;

// ------------------------------------------------------------------ attendance, leave, reports
export const RegisterSchema = z.object({
  date: isoDate,
  rows: z.array(z.object({ employeeId: uuid, status: z.enum(['present', 'half', 'absent', 'leave']), work: text(500), output: z.number().min(0).optional(), note: z.string().trim().max(500).optional(), hours: z.number().min(0).max(24).optional() })).min(1).max(1000),
});
export type RegisterDto = z.infer<typeof RegisterSchema>;
export const DayEditSchema = z.object({
  employeeId: uuid, date: isoDate, status: z.enum(['present', 'half', 'absent', 'leave', '']),
  inAt: hhmm.or(z.literal('')).default(''), outAt: hhmm.or(z.literal('')).default(''), work: text(500), output: z.number().min(0).optional(), note: text(500),
});
export type DayEditDto = z.infer<typeof DayEditSchema>;
export const AttendanceQuery = z.object({ ...dateRange, date: optDate, month: month.optional(), employeeId: uuid.optional(), placeId: uuid.optional() });
export type AttendanceQueryDto = z.infer<typeof AttendanceQuery>;

/** Self check-in / out (docs 04 §4.20): the server stamps the time; `tz` is the device's getTimezoneOffset(). */
export const CheckSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('in'), tz: z.number().int().min(-840).max(720).default(-360), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }),
  z.object({ op: z.literal('out'), tz: z.number().int().min(-840).max(720).default(-360), work: text(500), output: z.number().min(0).optional() }),
]);
export type CheckDto = z.infer<typeof CheckSchema>;

export const LeaveRequestSchema = z
  .object({ kind: z.enum(['casual', 'sick', 'annual', 'unpaid', 'other']), from: isoDate, to: isoDate, half: z.boolean().default(false), reason: z.string().trim().min(1, 'Write a reason').max(500), employeeId: optUuid })
  .refine((r) => r.to >= r.from, { message: 'The leave ends before it starts', path: ['to'] })
  .refine((r) => !r.half || r.from === r.to, { message: 'A half day is one day only', path: ['half'] });
export type LeaveRequestDto = z.infer<typeof LeaveRequestSchema>;
export const LeaveDecisionSchema = z.object({ approve: z.boolean(), answer: z.string().trim().max(500).default('') });
export type LeaveDecisionDto = z.infer<typeof LeaveDecisionSchema>;
export const LeaveListQuery = z.object({ ...pageFields, employeeId: uuid.optional(), pending: boolQuery.optional() });
export type LeaveListQueryDto = z.infer<typeof LeaveListQuery>;
export const QuotaSchema = z.record(z.enum(['casual', 'sick', 'annual', 'unpaid', 'other']), z.number().min(0).max(366));
export type QuotaDto = z.infer<typeof QuotaSchema>;

const fileList = attachments;
export const ReportSchema = z
  .object({
    kind: z.enum(['daily', 'weekly', 'monthly', 'incident', 'other']).default('daily'),
    from: isoDate, to: isoDate,
    title: z.string().trim().min(1, 'Give the report a title').max(200),
    body: z.string().trim().min(10, 'Write the report (at least a sentence)').max(20_000, 'The report is too long; attach a file instead'),
    attachments: fileList.default([]),
  })
  .refine((r) => r.to >= r.from, { message: 'The period ends before it starts', path: ['to'] });
export type ReportDto = z.infer<typeof ReportSchema>;
export const ReviewSchema = z.object({ status: z.enum(['reviewed', 'approved', 'changes']), comment: z.string().trim().max(5000).default(''), attachments: fileList });
export type ReviewDto = z.infer<typeof ReviewSchema>;
export const ReplySchema = z.object({ text: z.string().trim().max(5000).default(''), attachments: fileList });
export type ReplyDto = z.infer<typeof ReplySchema>;
export const ReportListQuery = z.object({ ...pageFields, ...dateRange, employeeId: uuid.optional(), status: z.enum(['submitted', 'reviewed', 'approved', 'changes', 'withdrawn']).optional(), mine: boolQuery.optional() });
export type ReportListQueryDto = z.infer<typeof ReportListQuery>;
