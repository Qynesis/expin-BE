import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainError } from '../../../common/errors/domain.error.js';
import { isAdmin, isSuperadmin, levelFor } from '../../roles/domain/permissions.js';
import { requestIdOf, roleOf, type AuthUser } from '../types/auth-context.js';
import { ACCESS_KEY, ADMIN_KEY, PUBLIC_KEY, SUPERADMIN_KEY, type AccessRule } from '../decorators/auth.decorators.js';
import { SessionService } from '../services/session.service.js';

interface Req {
  id?: unknown;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  user?: AuthUser;
}

/**
 * The single gate in front of every route (registered as APP_GUARD, after the rate limiter):
 * who are you → are you allowed here. Fails closed: a route without a decorator needs a sign-in.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T>(key, [context.getHandler(), context.getClass()]);
    if (meta<boolean>(PUBLIC_KEY)) return true;

    const req = context.switchToHttp().getRequest<Req>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw DomainError.unauthorized();

    const ua = req.headers['user-agent'];
    const user = await this.sessions.resolve(token, {
      ip: req.ip ?? '',
      userAgent: typeof ua === 'string' ? ua : '',
      requestId: requestIdOf(req.id),
    });
    req.user = user;
    const role = roleOf(user);

    if (meta<boolean>(SUPERADMIN_KEY) && !isSuperadmin(role)) throw DomainError.forbidden('Only the Superadmin can do that.');
    if (meta<boolean>(ADMIN_KEY) && !isAdmin(role)) throw DomainError.forbidden('Only an admin can do that.');

    const rule = meta<AccessRule>(ACCESS_KEY);
    if (rule) {
      const levels = rule.pages.map((p) => levelFor(role, user.employeeId, p));
      const ok = rule.level === 'view' ? levels.some((l) => l !== 'none') : levels.includes('edit');
      if (!ok) {
        throw DomainError.forbidden(rule.level === 'edit' && levels.includes('view') ? 'Your role is view-only here.' : 'You do not have access to this screen.');
      }
    }
    return true;
  }
}
