import { z } from 'zod';

/** ?days=30|90|180|365 – the window insights look at (and the same length before it, to compare). */
export const WindowQuery = z.object({ days: z.coerce.number().pipe(z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)])).default(90) });
export type WindowQueryDto = z.infer<typeof WindowQuery>;

export const MonthsQuery = z.object({ months: z.coerce.number().int().min(1).max(36).default(12) });
export const ForecastQuery = z.object({ ahead: z.coerce.number().int().min(1).max(12).default(3) });
