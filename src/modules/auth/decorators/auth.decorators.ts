/**
 * Route rules, read by AuthGuard. Every route is CLOSED unless it says otherwise:
 *
 *   @Public()                         no sign-in (status, login, health)
 *   @SuperadminOnly()                 the Superadmin
 *   @AdminOnly()                      an Admin or the Superadmin
 *   @Access('expenses', 'edit')       anyone whose role has that level on that screen
 *   (none of the above)               anyone signed in
 *
 * @Ctx() gives the signed-in person (AuthUser) to a controller method.
 */
import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.error.js';
import type { AccessLevel, PageId } from '../../roles/domain/permissions.js';
import type { AuthUser } from '../types/auth-context.js';

export const PUBLIC_KEY = 'auth:public';
export const SUPERADMIN_KEY = 'auth:superadmin';
export const ADMIN_KEY = 'auth:admin';
export const ACCESS_KEY = 'auth:access';

export interface AccessRule {
  /** Any one of these screens at the level is enough (e.g. collect: cashbook OR sell). */
  pages: PageId[];
  level: Exclude<AccessLevel, 'none'>;
}

export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const SuperadminOnly = () => SetMetadata(SUPERADMIN_KEY, true);
export const AdminOnly = () => SetMetadata(ADMIN_KEY, true);
export const Access = (page: PageId | PageId[], level: Exclude<AccessLevel, 'none'>) =>
  SetMetadata(ACCESS_KEY, { pages: Array.isArray(page) ? page : [page], level } satisfies AccessRule);

export const Ctx = createParamDecorator((_: unknown, c: ExecutionContext): AuthUser => {
  const user = c.switchToHttp().getRequest<{ user?: AuthUser }>().user;
  if (!user) throw DomainError.unauthorized();
  return user;
});
