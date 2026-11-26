import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '../../modules/auth/types/auth-context.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

export interface AuditEntry {
  action: string;
  target?: string;
  detail?: Record<string, unknown>;
}

/** Where a request came from, for entries written before anyone is signed in (sign-in attempts). */
export interface RequestMeta {
  ip: string;
  requestId: string;
}

/**
 * Who did what (docs 05 §5.8). Never store passwords, tokens or full payloads – only ids and the
 * facts needed to answer "who changed this?".
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  private row(who: AuthUser | null, e: AuditEntry, meta?: RequestMeta): Prisma.AuditLogCreateInput {
    return {
      actorType: who ? 'user' : 'system',
      actorId: who?.userId ?? null,
      action: e.action,
      target: e.target ?? '',
      detail: (e.detail ?? {}) as Prisma.InputJsonValue,
      ip: who?.ip ?? meta?.ip ?? '',
      requestId: who?.requestId ?? meta?.requestId ?? '',
    };
  }

  /** Inside a command's transaction: the audit row commits or rolls back with the change. */
  async inTx(tx: Tx, who: AuthUser, e: AuditEntry): Promise<void> {
    await tx.auditLog.create({ data: this.row(who, e) });
  }

  /**
   * Outside a transaction (sign-in, sign-out). An audit failure is logged loudly but never turns
   * a successful action into an error for the person.
   */
  async record(who: AuthUser | null, e: AuditEntry, meta?: RequestMeta): Promise<void> {
    try {
      await this.prisma.auditLog.create({ data: this.row(who, e, meta) });
    } catch (err) {
      this.logger.error({ err, action: e.action, target: e.target }, 'Could not write audit log');
    }
  }
}
