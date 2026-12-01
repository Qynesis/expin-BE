/**
 * Bodies for correcting saved records (corrections.service.ts). Every edit names only the fields it
 * changes (at least one) and says why; every removal says why (?reason=). The reason goes to the
 * audit log with the values before and after.
 */
import { z } from 'zod';
import { payMethod } from '../../../common/ledger.js';
import { isoDate, month, note, positiveMoney, uuid } from '../../../common/validation.js';

export const reason = z.string().trim().min(3, 'Say why (at least 3 characters)').max(500, 'At most 500 characters');
const nullableId = z.union([uuid, z.null()]);
const text = (max: number) => z.string().trim().max(max, `At most ${max} characters`);

const atLeastOne = <T extends z.ZodRawShape>(shape: T) =>
  z
    .object({ ...shape, reason })
    .refine((o) => Object.keys(o).some((k) => k !== 'reason' && (o as Record<string, unknown>)[k] !== undefined), 'Change at least one field.');

export const CollectionEditSchema = atLeastOne({
  date: isoDate.optional(), amount: positiveMoney.optional(), method: payMethod.optional(),
  invoiceId: nullableId.optional(), collectedById: nullableId.optional(),
});
export const SupplierPaymentEditSchema = atLeastOne({
  date: isoDate.optional(), amount: positiveMoney.optional(), method: payMethod.optional(), note: note.optional(), purchaseId: nullableId.optional(),
});
export const FactoryPaymentEditSchema = atLeastOne({
  date: isoDate.optional(), amount: positiveMoney.optional(), method: payMethod.optional(), note: note.optional(),
});
export const FactoryBillEditSchema = atLeastOne({
  date: isoDate.optional(), billNo: text(60).optional(), amount: positiveMoney.optional(), receiptId: nullableId.optional(),
});
export const ExpenseEditSchema = atLeastOne({
  date: isoDate.optional(), head: z.string().trim().min(1, 'Choose the expense head').max(80).optional(), details: text(500).optional(),
  amount: positiveMoney.optional(), method: payMethod.optional(),
});
export const AdvanceEditSchema = atLeastOne({ date: isoDate.optional(), amount: positiveMoney.optional(), method: payMethod.optional() });
export const TaxPaymentEditSchema = atLeastOne({
  date: isoDate.optional(), kind: z.enum(['vat', 'gst', 'sales', 'sd', 'withholding', 'income', 'other']).optional(), period: month.optional(),
  amount: positiveMoney.optional(), method: payMethod.optional(), ref: text(80).optional(), note: text(500).optional(),
});
export const TransferEditSchema = atLeastOne({
  date: isoDate.optional(), from: payMethod.optional(), to: payMethod.optional(), amount: positiveMoney.optional(), note: text(500).optional(),
});
export const PayrollRunEditSchema = atLeastOne({ date: isoDate.optional(), method: payMethod.optional() });

export const RemoveQuery = z.object({ reason });

export type CollectionEditDto = z.infer<typeof CollectionEditSchema>;
export type SupplierPaymentEditDto = z.infer<typeof SupplierPaymentEditSchema>;
export type FactoryPaymentEditDto = z.infer<typeof FactoryPaymentEditSchema>;
export type FactoryBillEditDto = z.infer<typeof FactoryBillEditSchema>;
export type ExpenseEditDto = z.infer<typeof ExpenseEditSchema>;
export type AdvanceEditDto = z.infer<typeof AdvanceEditSchema>;
export type TaxPaymentEditDto = z.infer<typeof TaxPaymentEditSchema>;
export type TransferEditDto = z.infer<typeof TransferEditSchema>;
export type PayrollRunEditDto = z.infer<typeof PayrollRunEditSchema>;
export type RemoveQueryDto = z.infer<typeof RemoveQuery>;
