/**
 * Access checks inside services, for rules a route decorator cannot express on its own (the level
 * depends on the record, or one of several screens is enough). Same messages as the guard.
 */
import { DomainError } from './errors/domain.error.js';
import { roleOf, type AuthUser } from '../modules/auth/types/auth-context.js';
import { canReceive, canSee, isAdmin, levelFor, type PageId } from '../modules/roles/domain/permissions.js';

export type Level = 'view' | 'edit';

/**
 * Rights over records that are already saved and posted (payments, expenses, returns, stock
 * adjustments, final bills …): correcting or removing them. The Superadmin always has both; an admin
 * only when the Superadmin gave the grant (PUT /admins/:id/grants); nobody else ever.
 */
export const GRANTS = ['records.edit', 'records.delete', 'subInvoices.approve'] as const;
export type Grant = (typeof GRANTS)[number];

const isSuper = (who: AuthUser): boolean => who.roleKey === 'superadmin';

export function mayCorrect(who: AuthUser, grant: Grant): boolean {
  if (isSuper(who)) return true;
  return isAdmin(roleOf(who)) && (who.grants ?? []).includes(grant);
}

/** 403 unless the Superadmin, or an admin holding `grant`. */
export function requireCorrection(who: AuthUser, grant: Grant): void {
  if (mayCorrect(who, grant)) return;
  const what = grant === 'records.edit' ? 'change' : 'remove';
  throw DomainError.forbidden(
    isAdmin(roleOf(who))
      ? `Only the Superadmin can ${what} a saved record, unless they allow you to. Ask the Superadmin.`
      : `Only the Superadmin, or an admin they allow, can ${what} a saved record.`,
  );
}

const RANK = { none: 0, view: 1, edit: 2 } as const;

/** Highest level the person has on any of `pages`. */
export function bestLevel(who: AuthUser, pages: PageId | readonly PageId[]): 'none' | Level {
  const list = Array.isArray(pages) ? pages : [pages as PageId];
  let best: 'none' | Level = 'none';
  for (const p of list) {
    const l = levelFor(roleOf(who), who.employeeId, p);
    if (RANK[l] > RANK[best]) best = l;
  }
  return best;
}

export function hasLevel(who: AuthUser, pages: PageId | readonly PageId[], level: Level): boolean {
  return RANK[bestLevel(who, pages)] >= RANK[level];
}

/** Throws 403 unless the person has `level` on at least one of `pages`. */
export function requireLevel(who: AuthUser, pages: PageId | readonly PageId[], level: Level): void {
  const have = bestLevel(who, pages);
  if (RANK[have] >= RANK[level]) return;
  throw DomainError.forbidden(level === 'edit' && have === 'view' ? 'Your role is view-only here.' : 'You do not have access to this screen.');
}

export const seesCost = (who: AuthUser): boolean => canSee(roleOf(who), 'cost');
export const seesProfit = (who: AuthUser): boolean => canSee(roleOf(who), 'profit');
export const mayReceive = (who: AuthUser): boolean => canReceive(roleOf(who));
export const isAdminUser = (who: AuthUser): boolean => isAdmin(roleOf(who));

export function requireAdmin(who: AuthUser): void {
  if (!isAdminUser(who)) throw DomainError.forbidden('Only an admin can do that.');
}

/** Removes the named fields for people who may not see costs (docs 04 §4.20: not only hidden in the UI). */
export function maskCost<T extends object, K extends keyof T>(who: AuthUser, row: T, fields: readonly K[]): T | Omit<T, K> {
  if (seesCost(who)) return row;
  const out = { ...row };
  for (const f of fields) delete out[f];
  return out;
}
