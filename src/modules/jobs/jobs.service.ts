/**
 * Background jobs (docs 06 §6.7), without a scheduler package: one timer ticks every minute and
 * runs whichever job is due. Times are Asia/Dhaka (the process runs in that zone, timezone.ts).
 *
 *   courier-poll   every 30 min   ask the couriers about every parcel still on its way
 *   stock-check    daily 02:00    SUM(StockMove) = Product.stock for every item; logs any difference
 *   cleanup        daily 02:30    delete expired sessions
 *   reminders      daily 10:00    due reminders to overdue dealers (only with JOB_REMINDERS)
 *
 * One run per slot, even with several processes or servers: a run first claims the row
 * "job:<name>:<slot>" in IdempotencyKey (INSERT … ON CONFLICT DO NOTHING). Only the process whose
 * insert went in runs it; the row then keeps the outcome, and the hourly clean-up of idempotency keys
 * drops it after 24 hours. A failed run gives its claim back and is tried again after 10 minutes.
 *
 * Not here on purpose: auto-booking couriers and the automatic invoice/payment/delivery messages.
 * The app does those itself right after the change (sales/index.tsx, useMessaging.ts); a server
 * copy would book and message twice.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.error.js';
import { loadEnv } from '../../core/config/env.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { SessionService } from '../auth/services/session.service.js';
import { SYSTEM_USER_ID, type AuthUser } from '../auth/types/auth-context.js';
import { CourierService } from '../integrations/services/courier.service.js';
import { MessagingService } from '../integrations/services/messaging.service.js';
import { ProductsService } from '../products/services/products.service.js';
import { SYSTEM_ROLES } from '../roles/domain/permissions.js';

/** Who a job acts as: full access, written to the audit log as 'system'. Not a row in User. */
export const SYSTEM_ACTOR: AuthUser = {
  sessionId: '',
  requestId: 'job',
  ip: '',
  userId: SYSTEM_USER_ID,
  name: 'System',
  roleId: SYSTEM_ROLES.superadmin.id,
  roleKey: SYSTEM_ROLES.superadmin.key,
  perms: {},
  see: { cost: true, profit: true },
  employeeId: null,
};

export type JobName = 'courier-poll' | 'stock-check' | 'cleanup' | 'reminders';

interface JobDef {
  name: JobName;
  what: string;
  /** every N minutes, or once a day at HH:MM */
  every?: number;
  at?: [number, number];
  enabled: () => boolean;
  run: () => Promise<unknown>;
}

export interface JobState {
  name: JobName;
  what: string;
  schedule: string;
  enabled: boolean;
  running: boolean;
  lastRun: { slot: string; startedAt: string; ms: number; ok: boolean; result?: unknown; error?: string } | null;
  next: string | null;
}

const RETRY_AFTER_MS = 10 * 60_000;
const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The slot a job is due for at `now`, or null when it is not due (exported for tests). */
export function slotFor(def: Pick<JobDef, 'every' | 'at'>, now: Date): string | null {
  if (def.every) {
    const mins = Math.floor((now.getHours() * 60 + now.getMinutes()) / def.every) * def.every;
    return `${localDay(now)}T${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  if (def.at) {
    const [h, m] = def.at;
    // due from HH:MM until midnight, so a server that was down at that moment still runs it today
    return now.getHours() * 60 + now.getMinutes() >= h * 60 + m ? localDay(now) : null;
  }
  return null;
}

/** When a job is due next after `now` (for the status screen). */
export function nextRun(def: Pick<JobDef, 'every' | 'at'>, now: Date): Date {
  const d = new Date(now);
  d.setSeconds(0, 0);
  if (def.every) {
    const mins = now.getHours() * 60 + now.getMinutes();
    const nextMins = (Math.floor(mins / def.every) + 1) * def.every;
    d.setHours(0, nextMins, 0, 0);
    return d;
  }
  const [h, m] = def.at!;
  d.setHours(h, m, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Jobs');
  private readonly env = loadEnv();
  private timer?: NodeJS.Timeout;
  private readonly running = new Set<JobName>();
  private readonly failedAt = new Map<JobName, number>();
  private readonly last = new Map<JobName, JobState['lastRun']>();
  private readonly jobs: JobDef[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly courier: CourierService,
    private readonly messaging: MessagingService,
    private readonly products: ProductsService,
    private readonly sessions: SessionService,
  ) {
    const on = () => this.env.JOBS_ENABLED;
    this.jobs = [
      { name: 'courier-poll', what: 'Ask the couriers about every parcel still on its way', every: 30, enabled: on, run: () => this.courier.refreshAll(SYSTEM_ACTOR) },
      {
        name: 'stock-check', what: 'Check that stock equals the stock history for every item', at: [2, 0], enabled: on,
        run: async () => {
          const r = await this.products.stockCheck(SYSTEM_ACTOR);
          if (!r.ok) this.logger.error({ differences: r.differences.length, items: r.differences.slice(0, 20).map((x) => x.code || x.name) }, 'Stock check: stock differs from the stock history');
          return { ok: r.ok, checked: r.checked, differences: r.differences.length };
        },
      },
      { name: 'cleanup', what: 'Delete expired sessions', at: [2, 30], enabled: on, run: async () => ({ sessions: await this.sessions.deleteExpired() }) },
      {
        name: 'reminders', what: 'Send due reminders to overdue dealers', at: [10, 0], enabled: () => this.env.JOBS_ENABLED && this.env.JOB_REMINDERS,
        run: async () => {
          try {
            const r = await this.messaging.reminders(SYSTEM_ACTOR, false);
            return { sent: r.sent, failed: r.failed, dealers: r.items.length, channels: r.channels };
          } catch (e) {
            // no channel sends by itself: nothing to do, not a failure
            if (e instanceof DomainError && e.status === 400) return { skipped: e.message };
            throw e;
          }
        },
      },
    ];
  }

  onApplicationBootstrap(): void {
    if (!this.jobs.some((j) => j.enabled())) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
    this.logger.log(`Background jobs on: ${this.jobs.filter((j) => j.enabled()).map((j) => j.name).join(', ')}`);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Runs every due job once (exported behaviour for tests: call it with a fixed `now`). */
  async tick(now = new Date()): Promise<void> {
    for (const def of this.jobs) {
      if (!def.enabled() || this.running.has(def.name)) continue;
      if (Date.now() - (this.failedAt.get(def.name) ?? 0) < RETRY_AFTER_MS) continue;
      const slot = slotFor(def, now);
      if (slot) await this.runSlot(def, slot);
    }
  }

  /** "Run now" from the status screen: its own slot, so it never blocks the scheduled run. */
  async runNow(name: JobName): Promise<JobState> {
    const def = this.jobs.find((j) => j.name === name);
    if (!def) throw DomainError.notFound('That job');
    if (this.running.has(name)) throw DomainError.conflict('That job is running now. Wait a moment and look again.', undefined, 'IN_PROGRESS');
    const ran = await this.runSlot(def, `manual-${new Date().toISOString()}`, true);
    if (!ran) throw DomainError.conflict('That job is running on another server now.', undefined, 'IN_PROGRESS');
    return this.state(def);
  }

  list(): JobState[] {
    return this.jobs.map((d) => this.state(d));
  }

  private state(def: JobDef): JobState {
    return {
      name: def.name,
      what: def.what,
      schedule: def.every ? `every ${def.every} minutes` : `daily at ${pad(def.at![0])}:${pad(def.at![1])} (Asia/Dhaka)`,
      enabled: def.enabled(),
      running: this.running.has(def.name),
      lastRun: this.last.get(def.name) ?? null,
      next: def.enabled() ? nextRun(def, new Date()).toISOString() : null,
    };
  }

  /** true when this process claimed and ran the slot. */
  private async runSlot(def: JobDef, slot: string, manual = false): Promise<boolean> {
    const key = `job:${def.name}:${slot}`;
    let claimed: number;
    try {
      claimed = await this.prisma.$executeRaw`
        INSERT INTO "IdempotencyKey" (key, command, status, response, "createdAt")
        VALUES (${key}, 'job', -1, 'null'::jsonb, now())
        ON CONFLICT (key) DO NOTHING`;
    } catch (err) {
      this.logger.warn({ err, job: def.name }, 'Could not claim a job run (database?)');
      this.failedAt.set(def.name, Date.now());
      return false;
    }
    if (claimed !== 1) return false; // another process has it

    this.running.add(def.name);
    const started = Date.now();
    try {
      const result = await def.run();
      const ms = Date.now() - started;
      this.last.set(def.name, { slot, startedAt: new Date(started).toISOString(), ms, ok: true, result });
      this.failedAt.delete(def.name);
      await this.prisma.idempotencyKey
        .update({ where: { key }, data: { status: 200, response: (result ?? null) as Prisma.InputJsonValue } })
        .catch(() => undefined);
      this.logger.log({ job: def.name, slot, ms, result, manual }, `Job ${def.name} done`);
    } catch (err) {
      const ms = Date.now() - started;
      const error = err instanceof Error ? err.message : 'Failed';
      this.last.set(def.name, { slot, startedAt: new Date(started).toISOString(), ms, ok: false, error });
      this.failedAt.set(def.name, Date.now());
      // give the slot back so the next try (after RETRY_AFTER_MS) can run it
      await this.prisma.idempotencyKey.deleteMany({ where: { key, status: -1 } }).catch(() => undefined);
      this.logger.error({ err, job: def.name, slot, ms }, `Job ${def.name} failed`);
    } finally {
      this.running.delete(def.name);
    }
    return true;
  }
}
