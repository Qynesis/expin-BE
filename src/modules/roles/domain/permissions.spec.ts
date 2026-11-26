import { canReceive, canSee, DEFAULT_ROLES, isAdmin, isEditor, isSuperadmin, levelFor, parsePerms, roleLevel, SYSTEM_ROLES } from './permissions.js';

const role = (key: string) => {
  const r = DEFAULT_ROLES.find((x) => x.key === key);
  return r ? { key: r.key, perms: r.perms, see: r.see } : { key, perms: {} };
};

describe('permissions', () => {
  it('Superadmin and Admin can do everything and see costs', () => {
    for (const key of ['superadmin', 'admin']) {
      expect(levelFor(role(key), null, 'settings')).toBe('edit');
      expect(levelFor(role(key), null, 'investors')).toBe('edit');
      expect(isAdmin(role(key))).toBe(true);
      expect(canSee(role(key), 'cost')).toBe(true);
    }
    expect(isSuperadmin(role('superadmin'))).toBe(true);
    expect(isSuperadmin(role('admin'))).toBe(false);
  });

  it('system roles have fixed, different ids', () => {
    expect(SYSTEM_ROLES.superadmin.id).not.toBe(SYSTEM_ROLES.admin.id);
  });

  it('sales: sells, sees products, no settings, no costs', () => {
    expect(levelFor(role('sales'), null, 'sell')).toBe('edit');
    expect(levelFor(role('sales'), null, 'products')).toBe('view');
    expect(levelFor(role('sales'), null, 'cashbook')).toBe('none');
    expect(levelFor(role('sales'), null, 'settings')).toBe('none');
    expect(isAdmin(role('sales'))).toBe(false);
    expect(canSee(role('sales'), 'cost')).toBe(false);
  });

  it('settings can never be given to a role – it belongs to admins', () => {
    expect(levelFor({ key: 'x', perms: { settings: 'edit' } }, null, 'settings')).toBe('none');
    expect(parsePerms({ settings: 'edit', sell: 'view' })).toEqual({ sell: 'view' });
  });

  it('screens inherit from their parents: deliveries from sell', () => {
    expect(levelFor(role('sales'), null, 'deliveries')).toBe('edit');
    expect(roleLevel({ cashbook: 'view' }, 'expenses')).toBe('view');
    expect(roleLevel({ cashbook: 'view', expenses: 'none' }, 'expenses')).toBe('none');
  });

  it('warehouse can receive goods; the accountant cannot but sees profit', () => {
    expect(canReceive(role('warehouse'))).toBe(true);
    expect(canReceive(role('accountant'))).toBe(false);
    expect(canSee(role('accountant'), 'profit')).toBe(true);
  });

  it('my-work follows the employee link only', () => {
    expect(levelFor(role('staff'), 'emp-1', 'my-work')).toBe('view');
    expect(levelFor(role('staff'), null, 'my-work')).toBe('none');
    expect(isEditor(role('staff'))).toBe(false);
  });

  it('parsePerms drops unknown screens and levels from the database', () => {
    expect(parsePerms({ sell: 'edit', hack: 'edit', cashbook: 'root', products: 'view' })).toEqual({ sell: 'edit', products: 'view' });
    expect(parsePerms(null)).toEqual({});
    expect(parsePerms(['edit'])).toEqual({});
  });
});
