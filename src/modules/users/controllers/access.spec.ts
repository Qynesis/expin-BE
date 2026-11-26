import { describe, expect, it } from 'vitest';
import { ADMIN_KEY, SUPERADMIN_KEY } from '../../auth/decorators/auth.decorators.js';
import { RolesController } from '../../roles/controllers/roles.controller.js';
import { UsersController } from './users.controller.js';

/** Who may call what: admins run the app; only the Superadmin creates people and roles. */
const superadminOnly = (cls: { prototype: object }, method: string) =>
  Reflect.getMetadata(SUPERADMIN_KEY, (cls.prototype as Record<string, object>)[method]) === true;

describe('people and roles: who may change them', () => {
  it('both controllers are closed to non-admins', () => {
    expect(Reflect.getMetadata(ADMIN_KEY, UsersController)).toBe(true);
    expect(Reflect.getMetadata(ADMIN_KEY, RolesController)).toBe(true);
  });

  it.each(['create', 'update', 'remove'])('users.%s is Superadmin only', (m) => {
    expect(superadminOnly(UsersController, m)).toBe(true);
  });

  it.each(['create', 'update', 'remove'])('roles.%s is Superadmin only', (m) => {
    expect(superadminOnly(RolesController, m)).toBe(true);
  });

  it.each(['list', 'get', 'setPassword', 'hold', 'release', 'unlock'])('users.%s stays open to admins', (m) => {
    expect(superadminOnly(UsersController, m)).toBe(false);
  });

  it.each(['list', 'pages'])('roles.%s stays open to admins', (m) => {
    expect(superadminOnly(RolesController, m)).toBe(false);
  });
});
