/**
 * Safe retries for every change (docs 03 §3.2). Networks drop requests; the app then sends the same
 * request again with the same `Idempotency-Key`. The first answer is stored for 24 hours and a retry
 * gets that answer back instead of creating a second invoice, payment or delivery.
 *
 *   key           per signed-in person (one person's key can never replay another's answer)
 *   fingerprint   method + route + body hash: the same key with a different request is refused (422)
 *   in flight     a placeholder row claims the key first, so two copies arriving at once cannot both
 *                 run; the second gets 409 "still being processed" and the app retries a moment later
 *   failure       a refused or failed request releases the key, so a corrected retry can run
 *   time-out      the change keeps running after the client got 504 TIMEOUT and its answer is still
 *                 stored, so the retry gets that answer instead of saving the change a second time
 *
 * Only for signed-in POST/PUT/PATCH/DELETE with the header; everything else passes straight through.
 */
import { createHash } from 'node:crypto';
import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { from, lastValueFrom, Observable, of, switchMap } from 'rxjs';
import { DomainError } from '../../common/errors/domain.error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../modules/auth/types/auth-context.js';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const KEY = /^[A-Za-z0-9_.:-]{8,100}$/;
const KEEP_HOURS = 24;
/** A claim older than this is a crashed request: the key may be used again. */
const STALE_CLAIM_MS = 2 * 60_000;
const IN_FLIGHT = -1;

interface Req {
  method: string;
  originalUrl?: string;
  url: string;
  route?: { path?: string };
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  user?: AuthUser;
}

/** Stable JSON: the same body always hashes the same, whatever order the keys came in. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
}

export function fingerprint(method: string, path: string, body: unknown): string {
  const hash = createHash('sha256').update(stableJson(body)).digest('hex').slice(0, 32);
  return `${method} ${path} #${hash}`;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Idempotency');
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    // hourly clean-up; unref so it never keeps the process alive at shutdown
    this.timer = setInterval(() => void this.purge(), 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async purge(): Promise<void> {
    try {
      await this.prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_HOURS * 3_600_000) } } });
    } catch (err) {
      this.logger.warn({ err }, 'Could not clear old idempotency keys');
    }
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Req>();
    const raw = req.headers['idempotency-key'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (!header || !WRITE.has(req.method) || !req.user) return next.handle();
    if (!KEY.test(header)) throw DomainError.badRequest('Idempotency-Key must be 8–100 letters, digits or - _ . :');

    const key = `${req.user.userId}:${header}`;
    const command = fingerprint(req.method, req.route?.path ?? (req.originalUrl ?? req.url).split('?')[0], req.body);

    return from(this.claim(key, command)).pipe(
      switchMap((stored) => (stored !== null ? of(stored) : from(this.runAndRemember(key, next)))),
    );
  }

  /**
   * Runs the handler to the end on its own promise. If the client side is cancelled (the timeout
   * interceptor gave up, or the client hung up) the change still finishes and its answer is stored,
   * so the key never stays "in flight" while the change was in fact saved.
   */
  private async runAndRemember(key: string, next: CallHandler): Promise<unknown> {
    let body: unknown;
    try {
      body = await lastValueFrom(next.handle(), { defaultValue: undefined });
    } catch (err) {
      await this.release(key);
      throw err;
    }
    await this.save(key, body);
    return body;
  }

  /** null = this request owns the key now and should run; otherwise the stored first answer. */
  private async claim(key: string, command: string): Promise<unknown> {
    const inserted = await this.prisma.$executeRaw`
      INSERT INTO "IdempotencyKey" (key, command, status, response, "createdAt")
      VALUES (${key}, ${command}, ${IN_FLIGHT}, 'null'::jsonb, now())
      ON CONFLICT (key) DO NOTHING`;
    if (inserted === 1) return null;

    const row = await this.prisma.idempotencyKey.findUnique({ where: { key } });
    if (!row) return this.claim(key, command); // released in between: try again
    if (row.command !== command) {
      throw new DomainError(422, 'This Idempotency-Key was already used for a different request. Send a new key for a new change.', undefined, 'IDEMPOTENCY_MISMATCH');
    }
    if (row.status === IN_FLIGHT) {
      if (Date.now() - row.createdAt.getTime() > STALE_CLAIM_MS) {
        // the first attempt died without an answer: take the key over
        const taken = await this.prisma.idempotencyKey.updateMany({ where: { key, status: IN_FLIGHT, createdAt: row.createdAt }, data: { createdAt: new Date() } });
        if (taken.count === 1) return null;
      }
      throw DomainError.conflict('The same change is still being saved. Wait a moment and try again.', undefined, 'IN_PROGRESS');
    }
    return row.response;
  }

  private async save(key: string, body: unknown): Promise<void> {
    try {
      await this.prisma.idempotencyKey.update({
        where: { key },
        data: { status: 200, response: body === undefined || body === null ? Prisma.JsonNull : (body as Prisma.InputJsonValue) },
      });
    } catch (err) {
      // the change itself succeeded; failing to remember the answer must not turn it into an error
      this.logger.warn({ err }, 'Could not store the idempotent answer');
    }
  }

  private async release(key: string): Promise<void> {
    try {
      await this.prisma.idempotencyKey.deleteMany({ where: { key, status: IN_FLIGHT } });
    } catch (err) {
      this.logger.warn({ err }, 'Could not release an idempotency key');
    }
  }
}
