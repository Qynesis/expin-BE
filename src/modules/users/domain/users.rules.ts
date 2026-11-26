/**
 * Who may manage whom – pure functions, tested in users.rules.spec.ts.
 * Each returns null when allowed, or the message to show when not.
 *
 *   Superadmin account   nobody through the API (they change their own password from their profile)
 *   Admin accounts       only the Superadmin
 *   everyone else        any Admin, and the Superadmin
 */
import { SYSTEM_ROLES } from '../../roles/domain/permissions.js';

const SUPERADMIN = SYSTEM_ROLES.superadmin.key;
const ADMIN = SYSTEM_ROLES.admin.key;

/** May `actorRole` change, hold, reset or remove an account whose role is `targetRole`? */
export function manageRefusal(actorRole: string, targetRole: string): string | null {
  if (targetRole === SUPERADMIN) return 'The Superadmin account cannot be changed here. The Superadmin changes their own password from their profile.';
  if (targetRole === ADMIN && actorRole !== SUPERADMIN) return 'Only the Superadmin can change an admin account.';
  if (actorRole !== SUPERADMIN && actorRole !== ADMIN) return 'Only an admin can do that.';
  return null;
}

/** May `actorRole` give someone the role `roleKey`? */
export function giveRoleRefusal(actorRole: string, roleKey: string): string | null {
  if (roleKey === SUPERADMIN) return 'There is only one Superadmin.';
  if (roleKey === ADMIN && actorRole !== SUPERADMIN) return 'Only the Superadmin can make someone an admin.';
  if (actorRole !== SUPERADMIN && actorRole !== ADMIN) return 'Only an admin can do that.';
  return null;
}
