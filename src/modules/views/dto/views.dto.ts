import { z } from 'zod';
import { isoDate, month, uuid } from '../../../common/validation.js';

export const InboundQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** supplier, factory, import, return or workshop */
  kind: z.enum(['supplier', 'factory', 'import', 'return', 'workshop']).optional(),
  /** a month, like the app's "Month" picker */
  month: month.optional(),
  siteId: uuid.optional(),
  q: z.string().trim().max(100).optional(),
});
export type InboundQueryDto = z.infer<typeof InboundQuery>;

export const SourcesQuery = z.object({ kind: z.enum(['supplier', 'factory', 'import']).optional(), q: z.string().trim().max(100).optional() });
export type SourcesQueryDto = z.infer<typeof SourcesQuery>;

export const SourceKindParam = z.enum(['supplier', 'factory', 'import']);
/** a supplier/factory uuid, or for imports the overseas supplier's name */
export const SourceIdParam = z.string().trim().min(1).max(200);

export const ProductOverviewQuery = z.object({ kind: z.enum(['finished', 'raw', 'packaging', 'gift', 'materials']).optional(), days: z.coerce.number().int().min(7).max(365).default(90) });
export type ProductOverviewQueryDto = z.infer<typeof ProductOverviewQuery>;

export const MonthQuery = z.object({ month: month.optional() });
export const RangeQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });
export type RangeQueryDto = z.infer<typeof RangeQuery>;

export const SalesOverviewQuery = z.object({
  grain: z.enum(['day', 'month', 'year']).default('day'),
  /** 'YYYY-MM' for days, 'YYYY' for months, '' for years; default: the current one */
  anchor: z.string().trim().regex(/^(\d{4}(-\d{2})?)?$/, 'Use 2026-11 for days, 2026 for months').optional(),
});
export type SalesOverviewQueryDto = z.infer<typeof SalesOverviewQuery>;

export const DayQuery = z.object({ date: isoDate.optional() });

/** the window for returns by dealer and product: 30, 90 or 365 days */
export const ReturnsWindowQuery = z.object({ days: z.coerce.number().int().refine((n) => [30, 90, 365].includes(n), 'Use 30, 90 or 365').default(90) });

/** GET /raw-materials/overview – the Raw materials screen: the same filters the screen offers. */
export const RawMaterialsQuery = z.object({
  kind: z.enum(['all', 'raw', 'packaging', 'gift', 'low', 'archived']).default('all'),
  source: z.enum(['import', 'supplier', 'factory', 'workshop']).optional(),
  categoryId: z.string().trim().max(60).optional(),
  q: z.string().trim().max(100).optional(),
});
export type RawMaterialsQueryDto = z.infer<typeof RawMaterialsQuery>;

/** GET /customs/overview – shipments at customs; open = not released yet (default), all = every import. */
export const CustomsQuery = z.object({ show: z.enum(['open', 'all']).default('open'), q: z.string().trim().max(100).optional() });
export type CustomsQueryDto = z.infer<typeof CustomsQuery>;

/** GET /capital/split?amount= – how a distribution of `amount` would be shared today (nothing is saved). */
export const SplitQuery = z.object({ amount: z.coerce.number().positive('Amount must be more than 0').max(1e11) });
export type SplitQueryDto = z.infer<typeof SplitQuery>;
