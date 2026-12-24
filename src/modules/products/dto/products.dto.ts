import { z } from 'zod';
import { isoDate, name, nonNegativeMoney, note, qty, uuid } from '../../../common/validation.js';

/** gift: items given free to dealers (docs 14) – stocked, bought or ordered, never sold. */
const KINDS = ['finished', 'raw', 'packaging', 'gift'] as const;
const SOURCES = ['supplier', 'import', 'factory', 'workshop'] as const;
const blankToNull = (v: unknown) => (v === '' ? null : v);

export const ProductSchema = z.object({
  code: z.string().trim().max(40).default(''),
  name,
  categoryId: z.preprocess(blankToNull, z.union([z.null(), uuid]).optional()),
  kind: z.enum(KINDS).default('finished'),
  unit: z.string().trim().min(1, 'Required, e.g. pcs, carton, kg').max(20),
  pack: z.string().trim().max(60).default(''),
  cost: nonNegativeMoney.optional(),
  price: nonNegativeMoney.default(0),
  lowAt: qty.refine((n) => n >= 0, 'Cannot be negative').default(0),
  sources: z.array(z.enum(SOURCES)).max(4).default([]),
  /** Leave empty to print the code; use POST /api/v1/barcodes/new for an in-house EAN-13. */
  barcode: z.preprocess(blankToNull, z.union([z.null(), z.string().trim().min(3).max(48).regex(/^[\x21-\x7e]+$/, 'Letters, digits and simple signs only, no spaces or *').refine((s) => !s.includes('*'), 'No * in a barcode')]).optional()),
  perCarton: z.preprocess(blankToNull, z.union([z.null(), qty.refine((n) => n > 0, 'Must be more than 0')]).optional()),
  custom: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
  /** Materials and packaging for ONE unit (fills factory orders and workshop batches). Replaces the whole recipe. */
  recipe: z
    .array(z.object({ productId: uuid, qty: qty.refine((n) => n > 0, 'Must be more than 0') }))
    .max(50, 'At most 50 materials')
    .refine((l) => new Set(l.map((x) => x.productId)).size === l.length, 'A material is listed twice')
    .optional(),
  /** Suppliers we usually buy it from. Replaces the whole list. */
  supplierIds: z.array(uuid).max(50).optional(),
  /** Stock already in the warehouse when the product is added (create only): an "opening" stock move. */
  openingStock: qty.refine((n) => n >= 0, 'Cannot be negative').optional(),
});
export type ProductDto = z.infer<typeof ProductSchema>;
export const UpdateProductSchema = ProductSchema.omit({ openingStock: true }).partial();
export type UpdateProductDto = z.infer<typeof UpdateProductSchema>;

export const ProductListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(100).optional(),
  kind: z.enum(KINDS).optional(),
  categoryId: uuid.optional(),
  archived: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  lowStock: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
export type ProductListQueryDto = z.infer<typeof ProductListQuery>;

/** docs 03 adjustStock: { productId, qty (signed), reason, note, date } */
export const AdjustStockSchema = z.object({
  productId: uuid,
  qty: qty.refine((n) => n !== 0, 'Enter how much to add (+) or take off (−)'),
  reason: z.string().trim().min(2, 'Give a reason').max(200),
  note,
  date: isoDate,
});
export type AdjustStockDto = z.infer<typeof AdjustStockSchema>;
