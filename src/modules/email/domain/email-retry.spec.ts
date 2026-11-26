import { afterFailure, errorSummary, retryDelayMs } from './email-retry.js';

const noJitter = () => 0.5; // 1 + (0.5 * 0.2 - 0.1) = exactly 1

describe('email retry schedule', () => {
  it('waits longer after each failure, up to 6 hours', () => {
    expect([1, 2, 3, 4, 5, 9].map((a) => retryDelayMs(a, noJitter) / 60_000)).toEqual([1, 5, 30, 120, 360, 360]);
  });

  it('spreads retries by at most ±10%', () => {
    expect(retryDelayMs(1, () => 0)).toBe(54_000);
    expect(retryDelayMs(1, () => 1)).toBe(66_000);
  });

  it('gives up after the last attempt, or at once for a permanent error', () => {
    const now = new Date('2026-11-25T10:00:00Z');
    expect(afterFailure(1, 6, false, now, noJitter)).toEqual({ status: 'queued', nextAttemptAt: new Date('2026-11-25T10:01:00Z') });
    expect(afterFailure(6, 6, false, now)).toEqual({ status: 'failed' });
    expect(afterFailure(1, 6, true, now)).toEqual({ status: 'failed' });
  });

  it('keeps error texts short and never leaks SMTP passwords', () => {
    expect(errorSummary(new Error('connect failed smtp://me%40x.com:hunter2@smtp.x.com:587\nstack…'))).toBe('connect failed smtp://me%40x.com:****@smtp.x.com:587');
    expect(errorSummary('x'.repeat(900))).toHaveLength(500);
  });
});
