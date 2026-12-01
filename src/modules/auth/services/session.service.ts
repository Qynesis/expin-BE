import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import { loadEnv } from '../../../core/config/env.js';
import { newToken, sha256 } from '../../../infra/crypto/tokens.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { parsePerms, parseSee } from '../../roles/domain/permissions.js';
import type { AuthUser } from '../types/auth-context.js';
import { AuthCache, forgetSignedInUsers, onForgetSignedInUsers, type CachedUser } from './auth-cache.js';

const DAY = 24 * 60 * 60 * 1000;

export interface ClientMeta {
  ip: string;
  userAgent: string;
  requestId: string;
}

/**
 * Opaque bearer tokens (docs 05 §5.1): 32 random bytes, stored only as a SHA-256 digest, so a
 * database leak gives no usable tokens. Revocable at once – needed for holds and password resets.
 */
@Injectable()
export class SessionService implements OnModuleDestroy {
  private readonly logger = new Logger('Sessions');
  private readonly env = loadEnv();
  private readonly cache = new AuthCache(this.env.AUTH_CACHE_TTL_MS);
  private readonly unlisten = onForgetSignedInUsers(() => this.cache.clear());

  constructor(private readonly prisma: PrismaService) {}

  onModuleDestroy(): void {
    this.unlisten();
  }

  async create(userId: string, meta: ClientMeta): Promise<string> {
    const token = newToken();
    await this.prisma.session.create({
      data: {
        tokenDigest: sha256(token),
        userId,
        expiresAt: new Date(Date.now() + this.env.SESSION_TTL_DAYS * DAY),
        ip: meta.ip.slice(0, 64),
        userAgent: meta.userAgent.slice(0, 300),
      },
    });
    return token;
  }

  /** Token → the signed-in person. Throws 401/403 with a message the app shows. */
  async resolve(token: string, meta: ClientMeta): Promise<AuthUser> {
    if (!/^[0-9a-f]{64}$/.test(token)) throw DomainError.unauthorized();
    const digest = sha256(token);
    const cached = this.cache.get(digest);
    if (cached) return { ...cached, requestId: meta.requestId, ip: meta.ip };

    // one query: session + user + role (relationJoins)
    const s = await this.prisma.session.findUnique({
      where: { tokenDigest: digest },
      select: {
        id: true,
        expiresAt: true,
        lastSeenAt: true,
        user: { select: { id: true, name: true, status: true, roleId: true, employeeId: true, grants: true, role: { select: { key: true, perms: true, see: true } } } },
      },
    });
    if (!s || s.expiresAt.getTime() < Date.now()) throw DomainError.unauthorized();
    if (s.user.status !== 'active') throw DomainError.forbidden('Your account is on hold. Contact your admin.');

    this.touch(s.id, s.lastSeenAt);

    const user: CachedUser = {
      sessionId: s.id,
      userId: s.user.id,
      name: s.user.name,
      roleId: s.user.roleId,
      roleKey: s.user.role.key,
      perms: parsePerms(s.user.role.perms),
      see: parseSee(s.user.role.see),
      employeeId: s.user.employeeId,
      grants: s.user.grants ?? [],
    };
    this.cache.set(digest, user, s.expiresAt.getTime());
    return { ...user, requestId: meta.requestId, ip: meta.ip };
  }

  /** Slide the expiry once a day of use (not on every request: that would be a write per call). */
  private touch(id: string, lastSeenAt: Date): void {
    if (Date.now() - lastSeenAt.getTime() < DAY) return;
    this.prisma.session
      .update({ where: { id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + this.env.SESSION_TTL_DAYS * DAY) } })
      .catch((err: unknown) => this.logger.warn({ err }, 'Could not slide session'));
  }

  async revoke(sessionId: string): Promise<unknown> {
    const r = await this.prisma.session.deleteMany({ where: { id: sessionId } });
    forgetSignedInUsers();
    return r;
  }

  /** Ends every session of a user (hold, password reset, removal), optionally keeping one. */
  async revokeUser(userId: string, keepSessionId?: string): Promise<number> {
    const r = await this.prisma.session.deleteMany({ where: { userId, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) } });
    forgetSignedInUsers();
    return r.count;
  }

  /** Housekeeping (docs 06 §6.7). */
  async deleteExpired(): Promise<number> {
    const r = await this.prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return r.count;
  }
}
