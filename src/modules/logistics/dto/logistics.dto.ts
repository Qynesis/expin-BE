import { z } from 'zod';
import { boolQuery, dateRange, pageFields, payMethod } from '../../../common/ledger.js';
import { isoDate, nonNegativeMoney, positiveMoney, uuid } from '../../../common/validation.js';

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v);
const optUuid = z.preprocess(blankToUndef, uuid.optional());
const optDate = z.preprocess(blankToUndef, isoDate.optional());
const text = (max: number) => z.string().trim().max(max).default('');

/** The app sends the labels ("Fuel", "Hire charge"…); the database keeps short keys. */
export const COST_KINDS = {
  Fuel: 'fuel', 'Hire charge': 'hire_charge', 'Freight to warehouse': 'freight_warehouse', 'Vehicle rent': 'vehicle_rent', 'Driver allowance': 'driver_allowance',
  'Loading and unloading': 'loading', 'Toll and parking': 'toll_parking', Repair: 'repair', Servicing: 'servicing', 'Tyres and parts': 'tyres_parts',
  'Papers and tax': 'papers_tax', Insurance: 'insurance', Other: 'other',
} as const;
export type CostKindLabel = keyof typeof COST_KINDS;
export const costKind = z.enum(Object.keys(COST_KINDS) as [CostKindLabel, ...CostKindLabel[]]);

// ------------------------------------------------------------------ vehicles
export const VehicleSchema = z.object({
  name: z.string().trim().min(1, 'Name the vehicle').max(120),
  regNo: text(40),
  type: z.enum(['truck', 'covered_van', 'pickup', 'van', 'motorcycle', 'boat', 'other']).default('truck'),
  capacity: text(60),
  ownership: z.enum(['own', 'rented']).default('own'),
  owner: text(200),
  monthlyRent: nonNegativeMoney.default(0),
  driverId: optUuid,
  driverName: text(120),
  driverPhone: text(40),
  phone: text(40),
  serviceKm: z.number().int().positive().max(1_000_000).nullable().optional(),
  serviceDays: z.number().int().positive().max(3650).nullable().optional(),
  note: text(2000),
  papers: z.object({ fitness: optDate, taxToken: optDate, insurance: optDate, routePermit: optDate, license: optDate }).partial().default({}),
});
export type VehicleDto = z.infer<typeof VehicleSchema>;
export const VehicleListQuery = z.object({ ...pageFields, archived: boolQuery.optional() });
export type VehicleListQueryDto = z.infer<typeof VehicleListQuery>;
export const StatsQuery = z.object({ ...dateRange });
export type StatsQueryDto = z.infer<typeof StatsQuery>;

// ------------------------------------------------------------------ trips
const TripCost = z.object({ kind: costKind, amount: positiveMoney, method: payMethod });
export const TripSchema = z
  .object({
    date: isoDate,
    purpose: z.enum(['delivery', 'pickup', 'transfer', 'other']).default('delivery'),
    vehicleId: optUuid,
    hire: z.object({ transporter: text(200), vehicleNo: text(40), driver: text(120), phone: text(40), fare: nonNegativeMoney.default(0) }).optional(),
    from: text(200), to: text(200),
    dealerId: optUuid, invoiceId: optUuid, factoryOrderId: optUuid, shipmentId: optUuid,
    load: text(500),
    kmStart: z.number().int().min(0).nullable().optional(),
    kmEnd: z.number().int().min(0).nullable().optional(),
    note: text(2000),
    /** Paid when the trip is booked: each becomes a Transport expense. */
    costs: z.array(TripCost).max(20).default([]),
  })
  .refine((t) => !!t.vehicleId !== !!t.hire, { message: 'Pick one of our vehicles or enter a hired one', path: ['vehicleId'] })
  .refine((t) => t.kmStart == null || t.kmEnd == null || t.kmEnd >= t.kmStart, { message: 'The end reading is below the start', path: ['kmEnd'] });
export type TripDto = z.infer<typeof TripSchema>;
export const TripStatusSchema = z.object({
  status: z.enum(['planned', 'on_the_way', 'done', 'cancelled']),
  date: isoDate,
  receivedBy: z.string().trim().max(200).optional(),
  deliveryNote: z.string().trim().max(500).optional(),
});
export type TripStatusDto = z.infer<typeof TripStatusSchema>;
export const TripListQuery = z.object({ ...pageFields, ...dateRange, status: z.enum(['planned', 'on_the_way', 'done', 'cancelled']).optional(), vehicleId: uuid.optional(), dealerId: uuid.optional() });
export type TripListQueryDto = z.infer<typeof TripListQuery>;

export const TransportCostSchema = z.object({
  date: isoDate, amount: positiveMoney, method: payMethod, kind: costKind, details: text(500),
  vehicleId: optUuid, tripId: optUuid, transporter: z.string().trim().max(200).optional(), odometer: z.number().int().min(0).max(10_000_000).optional(),
});
export type TransportCostDto = z.infer<typeof TransportCostSchema>;
export const CostListQuery = z.object({ ...pageFields, ...dateRange, vehicleId: uuid.optional(), tripId: uuid.optional(), kind: costKind.optional() });
export type CostListQueryDto = z.infer<typeof CostListQuery>;

// ------------------------------------------------------------------ parcels and messages
export const ParcelSchema = z.object({
  date: isoDate,
  invoiceId: optUuid, dealerId: optUuid,
  provider: z.enum(['steadfast', 'pathao', 'redx', 'manual', 'demo']).default('manual'),
  consignmentId: text(80), trackingCode: text(80), trackingUrl: z.string().trim().max(500).url().or(z.literal('')).default(''),
  status: z.string().trim().min(1).max(60).default('pending'),
  cod: nonNegativeMoney.default(0),
  recipientName: z.string().trim().min(1, 'Who receives it?').max(200),
  phone: z.string().trim().min(6, 'Enter the phone number').max(40),
  address: z.string().trim().min(3, 'Enter the address').max(500),
  note: text(500), weight: z.number().positive().max(10_000).optional(), areaName: z.string().trim().max(120).optional(),
  charge: nonNegativeMoney.optional(), reference: z.string().trim().max(80).optional(),
});
export type ParcelDto = z.infer<typeof ParcelSchema>;
export const ParcelStatusSchema = z.object({ status: z.string().trim().min(1).max(60), date: isoDate });
export type ParcelStatusDto = z.infer<typeof ParcelStatusSchema>;
export const ParcelListQuery = z.object({ ...pageFields, ...dateRange, status: z.string().max(60).optional(), provider: z.string().max(20).optional(), dealerId: uuid.optional(), test: boolQuery.optional() });
export type ParcelListQueryDto = z.infer<typeof ParcelListQuery>;

export const MessageSchema = z.object({
  date: isoDate,
  kind: z.enum(['estimate', 'invoice', 'payment', 'reminder', 'occasional', 'delivery']),
  channel: z.enum(['whatsapp', 'sms']),
  to: z.string().trim().min(6).max(40),
  dealerId: optUuid,
  name: z.string().trim().max(200).optional(),
  text: z.string().trim().min(1).max(4000),
  status: z.enum(['queued', 'sent', 'opened', 'failed']).default('sent'),
  error: z.string().trim().max(500).optional(),
  ref: z.string().trim().max(80).optional(),
  test: z.boolean().default(false),
});
export type MessageDto = z.infer<typeof MessageSchema>;
export const MessageListQuery = z.object({ ...pageFields, ...dateRange, channel: z.enum(['whatsapp', 'sms']).optional(), kind: z.string().max(20).optional(), dealerId: uuid.optional() });
export type MessageListQueryDto = z.infer<typeof MessageListQuery>;
