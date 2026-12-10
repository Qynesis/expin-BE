import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../types/auth-context.js';
import { AuthService } from './auth.service.js';

const SA: AuthUser = { sessionId: 's', requestId: 'r', ip: '', userId: 'sa', name: 'Owner', roleId: 'r', roleKey: 'superadmin', perms: {}, see: {}, employeeId: null } as unknown as AuthUser;
const E1 = '11111111-1111-4111-8111-111111111111';

type Emp = { active: boolean; leftOn: Date | null };
function setup(opts: { employees?: Record<string, Emp>; links?: Record<string, string>; current?: string | null } = {}) {
  const employees = opts.employees ?? { [E1]: { active: true, leftOn: null } };
  const links = { ...(opts.links ?? {}) }; // userId → employeeId
  let mine: string | null = opts.current ?? null;
  const audits: string[] = [];
  let bumps = 0;
  const tx = {
    employee: { findUnique: async ({ where }: { where: { id: string } }) => employees[where.id] ?? null },
    user: {
      findFirst: async ({ where }: { where: { employeeId: string } }) => {
        const other = Object.entries(links).find(([, e]) => e === where.employeeId);
        return other ? { name: other[0] } : null;
      },
      findUniqueOrThrow: async () => ({ employeeId: mine }),
      update: async ({ data }: { data: { employeeId?: string | null } }) => {
        if (data.employeeId !== undefined) mine = data.employeeId;
        return { id: 'sa', name: 'Owner', email: 'o@x.bd', phone: null, employeeId: mine, grants: [], role: { key: 'superadmin', perms: {}, see: {} } };
      },
    },
    company: { update: async () => { bumps++; return { id: 1 }; } },
  };
  const prisma = { tx: async (cb: (t: typeof tx) => unknown) => cb(tx) };
  const audit = { inTx: async (_t: unknown, _w: unknown, a: { action: string }) => { audits.push(a.action); } };
  // oxlint-disable-next-line typescript/no-explicit-any
  const svc = new AuthService(prisma as any, {} as any, audit as any, {} as any);
  return { svc, audits, bumps: () => bumps, mine: () => mine };
}

describe('PATCH /me { employeeId } – the Superadmin links their own login (doc 13)', () => {
  it('links, opens My work, bumps the books and audits user.linked', async () => {
    const t = setup();
    const me = await t.svc.updateOwnProfile(SA, { employeeId: E1 });
    expect(t.mine()).toBe(E1);
    expect(me.employeeId).toBe(E1);
    expect(me.access['my-work']).toBe('view');
    expect(t.audits).toEqual(['user.linked']);
    expect(t.bumps()).toBe(1);
  });

  it('null unlinks: My work closes, audit user.unlinked', async () => {
    const t = setup({ current: E1 });
    const me = await t.svc.updateOwnProfile(SA, { employeeId: null });
    expect(t.mine()).toBeNull();
    expect(me.access['my-work']).toBe('none');
    expect(t.audits).toEqual(['user.unlinked']);
  });

  it('refuses an employee linked to another login (409, names it), one who left (400), an unknown one (404)', async () => {
    await expect(setup({ links: { Rina: E1 } }).svc.updateOwnProfile(SA, { employeeId: E1 })).rejects.toMatchObject({ status: 409, message: 'That employee already has a login (Rina).' });
    await expect(setup({ employees: { [E1]: { active: false, leftOn: new Date() } } }).svc.updateOwnProfile(SA, { employeeId: E1 })).rejects.toMatchObject({ status: 400, message: 'That employee has left.' });
    await expect(setup({ employees: {} }).svc.updateOwnProfile(SA, { employeeId: E1 })).rejects.toMatchObject({ status: 404, message: 'That employee was not found.' });
  });

  it('a name change alone audits profile.updated.self, no link entry', async () => {
    const t = setup();
    await t.svc.updateOwnProfile(SA, { name: 'Owner Two' });
    expect(t.audits).toEqual(['profile.updated.self']);
  });
});
