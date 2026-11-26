/**
 * Adds connection settings to a Postgres URL, keeping any already there:
 *   connection_limit  connections this worker may open (DB_POOL_SIZE)
 *   pool_timeout      seconds a query waits for a free connection before failing (→ 503)
 *   connect_timeout   seconds to open a connection – 15 s, because a sleeping Neon database
 *                     takes a few seconds to wake up on the first request
 *   pgbouncer=true    only for a pooled address (Neon's "-pooler" host): turns off the
 *                     prepared-statement cache that a transaction pooler cannot keep
 */
export function withPoolSettings(url: string, poolSize: number): string {
  try {
    const u = new URL(url);
    const set = (key: string, value: string) => {
      if (!u.searchParams.has(key)) u.searchParams.set(key, value);
    };
    set('connection_limit', String(poolSize));
    set('pool_timeout', '10');
    set('connect_timeout', '15');
    if (isPooledHost(u.hostname)) set('pgbouncer', 'true');
    return u.toString();
  } catch {
    return url; // not a URL we can parse – Prisma reports the problem on connect
  }
}

/** Neon (and Supabase-style) pooled endpoints carry "-pooler" in the host name. */
export const isPooledHost = (host: string): boolean => /-pooler[.-]/.test(host);
