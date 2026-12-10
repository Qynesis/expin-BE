/**
 * Adds connection settings to a Postgres URL, keeping any already there:
 *   connection_limit  connections this worker may open (DB_POOL_SIZE)
 *   pool_timeout      seconds a query waits for a free connection before failing (→ 503) – 20 s,
 *                     longer than connect_timeout: after a quiet spell every request waits for
 *                     the waking database, and must not give up before the connection opens
 *   connect_timeout   seconds to open a connection – 15 s, because a sleeping Neon database
 *                     takes a few seconds to wake up on the first request
 *   pgbouncer=true    ONLY when asked (DB_PGBOUNCER_MODE=true) and the host is pooled. It wraps
 *                     every single query in BEGIN … DEALLOCATE ALL … COMMIT and turns off the
 *                     prepared-statement cache: ~5 round trips per query instead of 1. Neon's
 *                     pooler (PgBouncer ≥ 1.22) keeps prepared statements, so it is not needed
 *                     there; turn it on only for an old PgBouncer that fails with
 *                     "prepared statement … already exists".
 */
export function withPoolSettings(url: string, poolSize: number, pgbouncerMode = false): string {
  try {
    const u = new URL(url);
    const set = (key: string, value: string) => {
      if (!u.searchParams.has(key)) u.searchParams.set(key, value);
    };
    set('connection_limit', String(poolSize));
    set('pool_timeout', '20');
    set('connect_timeout', '15');
    if (pgbouncerMode && isPooledHost(u.hostname)) set('pgbouncer', 'true');
    return u.toString();
  } catch {
    return url; // not a URL we can parse – Prisma reports the problem on connect
  }
}

/** Neon (and Supabase-style) pooled endpoints carry "-pooler" in the host name. */
export const isPooledHost = (host: string): boolean => /-pooler[.-]/.test(host);
