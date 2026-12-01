import { describe, expect, it } from 'vitest';
import { nextRun, slotFor } from './jobs.service.js';

const at = (s: string) => new Date(s); // local time (the process runs in Asia/Dhaka)

describe('job slots', () => {
  it('every 30 minutes: one slot per half hour', () => {
    expect(slotFor({ every: 30 }, at('2026-11-29T10:00:00'))).toBe('2026-11-29T10:00');
    expect(slotFor({ every: 30 }, at('2026-11-29T10:29:59'))).toBe('2026-11-29T10:00');
    expect(slotFor({ every: 30 }, at('2026-11-29T10:30:00'))).toBe('2026-11-29T10:30');
    expect(slotFor({ every: 30 }, at('2026-11-29T23:59:00'))).toBe('2026-11-29T23:30');
  });

  it('daily: due from the time until midnight, one slot per day', () => {
    expect(slotFor({ at: [10, 0] }, at('2026-11-29T09:59:00'))).toBeNull();
    expect(slotFor({ at: [10, 0] }, at('2026-11-29T10:00:00'))).toBe('2026-11-29');
    expect(slotFor({ at: [10, 0] }, at('2026-11-29T18:00:00'))).toBe('2026-11-29'); // server was down at 10:00
    expect(slotFor({ at: [2, 30] }, at('2026-11-30T02:29:00'))).toBeNull();
  });

  it('next run', () => {
    expect(nextRun({ every: 30 }, at('2026-11-29T10:10:00')).getTime()).toBe(at('2026-11-29T10:30:00').getTime());
    expect(nextRun({ every: 30 }, at('2026-11-29T23:45:00')).getTime()).toBe(at('2026-11-30T00:00:00').getTime());
    expect(nextRun({ at: [10, 0] }, at('2026-11-29T09:00:00')).getTime()).toBe(at('2026-11-29T10:00:00').getTime());
    expect(nextRun({ at: [10, 0] }, at('2026-11-29T10:00:00')).getTime()).toBe(at('2026-11-30T10:00:00').getTime());
  });
});
