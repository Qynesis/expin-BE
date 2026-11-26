/**
 * Money is Decimal(14,2) and quantity Decimal(14,3) (docs 02 §2.2). Do arithmetic on Decimal in
 * services; turn it into a JS number only at the edge (the response serializer does that).
 */
import { Prisma } from '@prisma/client';

export type Dec = Prisma.Decimal;
export type DecInput = Prisma.Decimal | number | string;

export const d = (x: DecInput | null | undefined): Dec => new Prisma.Decimal(x ?? 0);

/** Money: round half up to the paisa, as Math.round(x * 100) / 100 does in the app. */
export const round2 = (x: DecInput): Dec => d(x).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Quantity: 3 decimals. */
export const round3 = (x: DecInput): Dec => d(x).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);

export const sumD = <T>(list: readonly T[], f: (x: T) => DecInput | null | undefined): Dec =>
  list.reduce<Dec>((acc, x) => acc.plus(d(f(x))), d(0));

export const isDecimal = (x: unknown): x is Dec => Prisma.Decimal.isDecimal(x);
