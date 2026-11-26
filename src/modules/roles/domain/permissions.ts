/**
 * Who may do what – pure functions, no database (tested in permissions.spec.ts).
 * Screen ids and inheritance match the app's shared/domain/permissions.ts.
 *
 *   superadmin  ONE person. Everything, and the only one who creates people and roles and
 *               manages admins.
 *   admin       Any number. Operates the whole app: every screen, company settings; sees people
 *               and roles and can set passwords, hold, release and unlock staff accounts.
 *   other roles Per-screen access set by the Superadmin: none / view / edit, plus "see costs/profit".
 */
export type AccessLevel = 'none' | 'view' | 'edit';
export type SeeKey = 'cost' | 'profit';

export const PAGES = [
  ['dashboard', 'Dashboard'],
  ['factory-orders', 'Factory orders'],
  ['suppliers', 'Suppliers'],
  ['imports', 'Shipments (LC)'],
  ['trade', 'Import and export'],
  ['customs', 'Customs clearance'],
  ['products', 'Products and stock'],
  ['raw-materials', 'Raw materials'],
  ['warehouse', 'Warehouse (receiving and sources)'],
  ['transport', 'Transport'],
  ['courier', 'Courier'],
  ['deliveries', 'Delivery and returns'],
  ['messages', 'Messages (WhatsApp and SMS)'],
  ['sell', 'Sell to dealer'],
  ['dealers', 'Dealers'],
  ['sales-analytics', 'Sales analytics'],
  ['insights', 'Business insights and decisions'],
  ['cashbook', 'Cashbook and dues'],
  ['employees', 'Employees'],
  ['attendance', 'Attendance (see and correct)'],
  ['staff-reports', 'Employee reports (read and review)'],
  ['expenses', 'Expenses (one-time and regular)'],
  ['accounts', 'Accounts, tax and VAT'],
  ['fixed-assets', 'Fixed assets'],
  ['investors', 'Investors and profit sharing'],
  ['reports', 'Reports'],
  ['settings', 'Users, roles and settings (admins only)'],
] as const;

export type PageId = (typeof PAGES)[number][0] | 'my-work';
/** Screens an admin can give a role. 'settings' is not one of them: it belongs to admins. */
export const ROLE_PAGES = PAGES.map(([id]) => id).filter((id) => id !== 'settings') as readonly Exclude<PageId, 'my-work' | 'settings'>[];

export type Permissions = Partial<Record<PageId, AccessLevel>>;
export type See = Partial<Record<SeeKey, boolean>>;

/** The two system roles. Fixed ids: the database allows exactly one user with the Superadmin id. */
export const SYSTEM_ROLES = {
  superadmin: { id: '00000000-0000-4000-8000-000000000001', key: 'superadmin', name: 'Superadmin' },
  admin: { id: '00000000-0000-4000-8000-000000000002', key: 'admin', name: 'Admin' },
} as const;

/** Screens added later take the best access of the screens they grew out of. */
const INHERITS: Partial<Record<PageId, PageId[]>> = {
  attendance: ['employees'],
  'staff-reports': ['employees'],
  trade: ['imports'],
  'raw-materials': ['products'],
  warehouse: ['products', 'raw-materials'],
  'sales-analytics': ['reports'],
  insights: ['reports'],
  transport: ['products', 'cashbook'],
  courier: ['sell', 'transport'],
  deliveries: ['sell', 'products', 'transport'],
  messages: ['sell', 'cashbook'],
  'fixed-assets': ['cashbook'],
  expenses: ['cashbook'],
  accounts: ['cashbook', 'reports'],
  investors: ['reports'],
};

export interface RoleLike {
  key: string;
  perms: Permissions;
  see?: See;
}

export const isSuperadmin = (role: Pick<RoleLike, 'key'>): boolean => role.key === SYSTEM_ROLES.superadmin.key;
/** Admin-level: the Superadmin or an Admin. */
export const isAdmin = (role: Pick<RoleLike, 'key'>): boolean => isSuperadmin(role) || role.key === SYSTEM_ROLES.admin.key;

/** A role's access to one screen, as set in the role editor (with inheritance). */
export function roleLevel(perms: Permissions, page: PageId): AccessLevel {
  const set = perms[page];
  if (set) return set;
  const from = (INHERITS[page] ?? []).map((p) => perms[p] ?? 'none');
  return from.includes('edit') ? 'edit' : from.includes('view') ? 'view' : 'none';
}

/** What a user may do on a screen. */
export function levelFor(role: RoleLike, employeeId: string | null, page: PageId): AccessLevel {
  if (page === 'my-work') return employeeId ? 'view' : 'none';
  if (isAdmin(role)) return 'edit';
  if (page === 'settings') return 'none';
  return roleLevel(role.perms, page);
}

/** "Editor": edit on at least one screen (may upload files, book couriers, send messages). */
export const isEditor = (role: RoleLike): boolean => isAdmin(role) || ROLE_PAGES.some((p) => roleLevel(role.perms, p) === 'edit');

/** May confirm goods into stock: an admin, or edit on Warehouse (docs 04 §4.24). */
export const canReceive = (role: RoleLike): boolean => isAdmin(role) || levelFor(role, null, 'warehouse') === 'edit';

/** May see costs / profit. Admins always; otherwise the role's setting, defaulting to the accountant. */
export function canSee(role: RoleLike, key: SeeKey): boolean {
  if (isAdmin(role)) return true;
  return role.see?.[key] ?? role.key === 'accountant';
}

/** Every screen's level – sent to the app with /api/v1/me so menus match the server. */
export const levelsFor = (role: RoleLike, employeeId: string | null): Record<PageId, AccessLevel> =>
  Object.fromEntries([...PAGES.map(([id]) => id), 'my-work' as const].map((p) => [p, levelFor(role, employeeId, p)])) as Record<PageId, AccessLevel>;

const perms = (edit: PageId[], view: PageId[] = []): Permissions =>
  Object.fromEntries([...edit.map((p) => [p, 'edit']), ...view.map((p) => [p, 'view'])]);

/** Roles created on first start, besides the two system roles (same as the app's defaultRoles()). */
export const DEFAULT_ROLES: { key: string; name: string; perms: Permissions; see: See }[] = [
  { key: 'accountant', name: 'Accountant', perms: perms(['suppliers', 'cashbook', 'employees', 'customs'], ['dashboard', 'dealers', 'reports', 'imports', 'factory-orders', 'raw-materials']), see: { cost: true, profit: true } },
  { key: 'sales', name: 'Sales', perms: perms(['sell', 'dealers'], ['products']), see: { cost: false, profit: false } },
  { key: 'warehouse', name: 'Warehouse', perms: perms(['warehouse', 'factory-orders', 'products', 'raw-materials', 'deliveries', 'suppliers'], ['imports', 'customs']), see: { cost: false, profit: false } },
  { key: 'staff', name: 'Employee (own profile only)', perms: {}, see: { cost: false, profit: false } },
];

/** Reads Role.perms JSON safely: unknown screens, 'settings' and bad values are dropped. */
export function parsePerms(raw: unknown): Permissions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Permissions = {};
  for (const [k, v] of Object.entries(raw)) {
    if ((ROLE_PAGES as readonly string[]).includes(k) && (v === 'none' || v === 'view' || v === 'edit')) out[k as PageId] = v;
  }
  return out;
}

export function parseSee(raw: unknown): See {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: See = {};
  if (typeof r.cost === 'boolean') out.cost = r.cost;
  if (typeof r.profit === 'boolean') out.profit = r.profit;
  return out;
}
