/**
 * First-start setup, safe to run any number of times (every step checks before it writes):
 *   1. the Company row (id = 1)
 *   2. the system roles Superadmin and Admin (fixed ids) and the default roles
 *   3. the ONE Superadmin, from SUPERADMIN_* in .env – only if there is no Superadmin yet
 *
 * Used by SetupService on every start and by `npm run setup`. It never changes an existing
 * Superadmin: their password is changed from their profile, or with `npm run setup -- --reset-password`.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { normalizeEmail, normalizePhone } from '../../../common/identity.js';
import { hashPassword } from '../../../infra/crypto/password.js';
import { DEFAULT_ROLES, SYSTEM_ROLES } from '../../roles/domain/permissions.js';

export interface SetupInput {
  companyName: string;
  superadmin?: { name: string; email?: string; phone?: string; password?: string };
}

export interface SetupResult {
  companyCreated: boolean;
  rolesCreated: string[];
  superadmin: 'created' | 'exists' | 'missing-credentials';
}

/** Another server process did the same step at the same moment: that is fine. */
const alreadyDone = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

async function once(step: () => Promise<unknown>): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (err) {
    if (alreadyDone(err)) return false;
    throw err;
  }
}

export async function ensureSetup(db: PrismaClient, input: SetupInput): Promise<SetupResult> {
  const result: SetupResult = { companyCreated: false, rolesCreated: [], superadmin: 'exists' };

  if (!(await db.company.findUnique({ where: { id: 1 }, select: { id: true } }))) {
    result.companyCreated = await once(() => db.company.create({ data: { id: 1, name: input.companyName } }));
  }

  const roles = [
    ...Object.values(SYSTEM_ROLES).map((r) => ({ id: r.id, key: r.key, name: r.name, system: true, perms: {}, see: {} })),
    ...DEFAULT_ROLES.map((r) => ({ id: undefined, key: r.key, name: r.name, system: false, perms: r.perms, see: r.see })),
  ];
  for (const r of roles) {
    if (await db.role.findUnique({ where: { key: r.key }, select: { id: true } })) continue;
    const made = await once(() =>
      db.role.create({
        data: { ...(r.id ? { id: r.id } : {}), key: r.key, name: r.name, system: r.system, perms: r.perms as Prisma.InputJsonValue, see: r.see as Prisma.InputJsonValue },
      }),
    );
    if (made) result.rolesCreated.push(r.key);
  }

  const existing = await db.user.findFirst({ where: { roleId: SYSTEM_ROLES.superadmin.id }, select: { id: true } });
  if (existing) return result;

  const sa = input.superadmin;
  const email = sa?.email ? normalizeEmail(sa.email) : null;
  const phone = sa?.phone ? normalizePhone(sa.phone) : null;
  if (sa?.email && !email) throw new Error('SUPERADMIN_EMAIL is not a valid email');
  if (sa?.phone && !phone) throw new Error('SUPERADMIN_PHONE is not a valid phone number');
  if (!sa?.password || (!email && !phone)) {
    result.superadmin = 'missing-credentials';
    return result;
  }

  const passwordHash = await hashPassword(sa.password);
  const created = await once(() =>
    db.user.create({ data: { name: sa.name, email, phone, passwordHash, roleId: SYSTEM_ROLES.superadmin.id } }),
  );
  if (created) {
    result.superadmin = 'created';
    await db.auditLog.create({ data: { actorType: 'system', action: 'superadmin.created', target: email ?? phone ?? '' } });
  }
  return result;
}

/** `npm run setup -- --reset-password`: a new password for the Superadmin; all their sessions end. */
export async function resetSuperadminPassword(db: PrismaClient, password: string): Promise<void> {
  const sa = await db.user.findFirst({ where: { roleId: SYSTEM_ROLES.superadmin.id }, select: { id: true } });
  if (!sa) throw new Error('There is no Superadmin yet. Run `npm run setup` first.');
  await db.user.update({
    where: { id: sa.id },
    data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null },
  });
  const ended = await db.session.deleteMany({ where: { userId: sa.id } });
  await db.auditLog.create({ data: { actorType: 'system', action: 'superadmin.password.reset', target: `user:${sa.id}`, detail: { sessionsEnded: ended.count } } });
}
