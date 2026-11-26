import { giveRoleRefusal, manageRefusal } from './users.rules.js';

describe('who may manage whom', () => {
  it('nobody manages the Superadmin account through the API', () => {
    expect(manageRefusal('superadmin', 'superadmin')).toMatch(/cannot be changed/);
    expect(manageRefusal('admin', 'superadmin')).toMatch(/cannot be changed/);
  });

  it('only the Superadmin manages admins', () => {
    expect(manageRefusal('superadmin', 'admin')).toBeNull();
    expect(manageRefusal('admin', 'admin')).toMatch(/Only the Superadmin/);
  });

  it('admins and the Superadmin manage everyone else', () => {
    expect(manageRefusal('admin', 'sales')).toBeNull();
    expect(manageRefusal('superadmin', 'warehouse')).toBeNull();
  });

  it('other roles manage nobody', () => {
    expect(manageRefusal('accountant', 'sales')).toMatch(/Only an admin/);
  });
});

describe('who may give which role', () => {
  it('there is only ever one Superadmin', () => {
    expect(giveRoleRefusal('superadmin', 'superadmin')).toMatch(/only one Superadmin/);
  });

  it('only the Superadmin makes admins', () => {
    expect(giveRoleRefusal('superadmin', 'admin')).toBeNull();
    expect(giveRoleRefusal('admin', 'admin')).toMatch(/Only the Superadmin/);
  });

  it('admins give the other roles', () => {
    expect(giveRoleRefusal('admin', 'accountant')).toBeNull();
    expect(giveRoleRefusal('sales', 'accountant')).toMatch(/Only an admin/);
  });
});
