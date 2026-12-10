import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { loadEnv } from '../../core/config/env.js';
import { withPoolSettings } from './pool-url.js';
import { sqlStateOf } from './prisma-errors.js';
import { flushFinish, openFinish } from './tx-finish.js';

/** A transaction client, handed to service code inside prisma.tx(). */
export type Tx = Prisma.TransactionClient;

const RETRYABLE = new Set(['P2034']); // write conflict or deadlock: safe to run the whole command again
const RETRYABLE_SQL = new Set(['40001', '40P01']); // the same, raised inside raw SQL (FOR UPDATE locks)

/** A deadlock or serialization failure: Postgres rolled back, so the whole command can run again. */
export function isRetryableTxError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (RETRYABLE.has(err.code)) return true;
  const state = sqlStateOf(err);
  return state !== undefined && RETRYABLE_SQL.has(state);
}

/**
 * The database. Services use it in two ways:
 *   this.prisma.product.findMany(...)          simple reads
 *   this.prisma.tx(async (tx) => { ... })      every change: one transaction, all or nothing
 */
@Injectable()
export class PrismaService
  extends PrismaClient<Prisma.PrismaClientOptions, 'warn' | 'error' | 'query'>
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger('Prisma');
  private readonly txTimeout: number;
  /** false until start-up confirms it, so the safe explicit form is used when unsure. */
  private defaultIsReadCommitted = false;

  constructor() {
    const env = loadEnv();
    super({
      datasourceUrl: withPoolSettings(env.DATABASE_URL, env.DB_POOL_SIZE, env.DB_PGBOUNCER_MODE),
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });
    this.txTimeout = env.DB_TX_TIMEOUT_MS;
    this.$on('warn', (e) => this.logger.warn(e.message));
    // a warning only: the error filter logs what really failed (a 500 or a 503), while expected
    // refusals – such as a duplicate email answered with 409 – are not errors of the server
    this.$on('error', (e) => this.logger.warn(e.message));
    // slow queries: the SQL text only, never the parameter values (they hold personal data)
    this.$on('query', (e) => {
      if (e.duration >= env.DB_SLOW_QUERY_MS) this.logger.warn({ durationMs: e.duration, query: e.query.slice(0, 1000) }, `Slow database query: ${e.duration} ms`);
    });
  }

  /**
   * Connect early to warm the pool, but never crash when the database is down: requests answer
   * 503 and /api/v1/health/ready reports it until the database comes back.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
      const [row] = await this.$queryRaw<{ iso: string }[]>`SELECT current_setting('default_transaction_isolation') AS iso`;
      this.defaultIsReadCommitted = row?.iso === 'read committed';
    } catch (err) {
      this.logger.error({ err }, 'Database not reachable at startup – will retry on first query');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Run `fn` in one transaction (READ COMMITTED). Retries twice on deadlock / write conflict.
   *
   * Postgres already runs READ COMMITTED by default, so the isolation level is only sent when the
   * server says otherwise (checked once at start-up): naming it costs one extra round trip per
   * change. The books-version bump and the audit rows go out as one statement before COMMIT
   * (tx-finish.ts).
   */
  async tx<T>(fn: (tx: Tx) => Promise<T>, opts: { timeout?: number } = {}): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.$transaction(
          async (tx) => {
            openFinish(tx);
            const out = await fn(tx);
            await flushFinish(tx);
            return out;
          },
          {
            ...(this.defaultIsReadCommitted ? {} : { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }),
            timeout: opts.timeout ?? this.txTimeout,
            maxWait: 5_000,
          },
        );
      } catch (err) {
        if (attempt >= 3 || !isRetryableTxError(err)) throw err;
        const { code } = err as Prisma.PrismaClientKnownRequestError;
        this.logger.warn({ code, sqlState: sqlStateOf(err), attempt }, 'Retrying transaction after a write conflict');
        // jitter so two clashing commands don't collide again on the same beat
        await new Promise((r) => setTimeout(r, 50 * attempt + Math.floor(Math.random() * 50)));
      }
    }
  }
}
