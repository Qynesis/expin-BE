import { addDays, addMonths, fromDbDate, todayISO, toDbDate } from './dates.js';

describe('business days', () => {
  it('today is the day in Dhaka, not UTC', () => {
    // 20:00 UTC on 24 Nov is 02:00 on 25 Nov in Dhaka (UTC+6)
    expect(todayISO(new Date('2026-11-24T20:00:00Z'))).toBe('2026-11-25');
  });

  it('round-trips a @db.Date', () => {
    expect(fromDbDate(toDbDate('2026-02-28'))).toBe('2026-02-28');
  });

  it('refuses impossible dates', () => {
    expect(() => toDbDate('2026-02-30')).toThrow();
    expect(() => toDbDate('nope')).toThrow();
  });

  it('adds days and months across year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });
});
