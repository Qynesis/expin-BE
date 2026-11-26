/**
 * When to try a failed email again. Pure, tested in email-retry.spec.ts.
 *
 *   after try 1 → 1 min, 2 → 5 min, 3 → 30 min, 4 → 2 h, 5+ → 6 h  (± up to 10% so a backlog spreads out)
 *
 * A "permanent" failure (bad address, rejected by the provider, unknown template) is not retried:
 * trying again would fail the same way.
 */
const STEPS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];

export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = STEPS_MS[Math.min(Math.max(attempt, 1), STEPS_MS.length) - 1];
  return Math.round(base * (1 + (random() * 0.2 - 0.1)));
}

export type NextStep = { status: 'queued'; nextAttemptAt: Date } | { status: 'failed' };

export function afterFailure(attempts: number, maxAttempts: number, permanent: boolean, now: Date = new Date(), random?: () => number): NextStep {
  if (permanent || attempts >= maxAttempts) return { status: 'failed' };
  return { status: 'queued', nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts, random)) };
}

/** A short, safe error text for the log: first line only, no credentials from SMTP URLs. */
export function errorSummary(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.split('\n')[0].replace(/(smtps?:\/\/[^:]+:)[^@]+@/gi, '$1****@').slice(0, 500);
}
