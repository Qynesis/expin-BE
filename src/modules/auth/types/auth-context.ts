/**
 * The signed-in person. Built by AuthGuard from the session – never from the body or URL.
 * Controllers read it with @Ctx().
 */
import type { Permissions, See } from '../../roles/domain/permissions.js';

export interface AuthUser {
  sessionId: string;
  requestId: string;
  ip: string;
  userId: string;
  name: string;
  roleId: string;
  /** 'superadmin', 'admin', 'accountant', … */
  roleKey: string;
  perms: Permissions;
  /** May this role see costs / profit (docs 04 §4.20). Read with canSee(). */
  see: See;
  employeeId: string | null;
  /** Extra rights the Superadmin gave this admin (common/access.ts GRANTS). Empty or missing: none. */
  grants?: readonly string[];
}

/** The background jobs' actor (jobs.service.ts): not a row in User; audited as actorType 'system'. */
export const SYSTEM_USER_ID = '00000000-0000-4000-8000-00000000005e';

/** The request id pino-http gave the request (a string), or '' – never "[object Object]". */
export const requestIdOf = (id: unknown): string => (typeof id === 'string' || typeof id === 'number' ? String(id) : '');

/** The permissions helpers take a RoleLike; this builds it from the signed-in person. */
export const roleOf = (u: AuthUser) => ({ key: u.roleKey, perms: u.perms, see: u.see });
