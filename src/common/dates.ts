/**
 * Business days are 'YYYY-MM-DD' strings in the API and @db.Date in Postgres. Prisma reads and
 * writes a DATE as a JS Date at 00:00 UTC, so we always build and read them in UTC.
 * "Today" is the day in Asia/Dhaka (docs 01 §1.7), never the server's clock zone.
 */
export type ISODate = string;

export const BUSINESS_TZ = 'Asia/Dhaka';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's business day in Asia/Dhaka. */
export const todayISO = (now: Date = new Date()): ISODate => dayFmt.format(now);

/** 'YYYY-MM-DD' → Date at 00:00 UTC, for a @db.Date column. */
export const toDbDate = (day: ISODate): Date => {
  const dt = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== day) throw new RangeError(`Not a real date: ${day}`);
  return dt;
};

/** @db.Date value → 'YYYY-MM-DD'. */
export const fromDbDate = (dt: Date): ISODate => dt.toISOString().slice(0, 10);

export const addDays = (day: ISODate, n: number): ISODate => {
  const dt = toDbDate(day);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromDbDate(dt);
};

/** 'YYYY-MM' + n months. */
export const addMonths = (month: string, n: number): string => {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

export const isFutureDay = (day: ISODate): boolean => day > todayISO();
