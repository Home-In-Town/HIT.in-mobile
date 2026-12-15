// Drawer entries and who sees them, extracted from Sidebar.tsx so jest can test it
// (Sidebar is a .tsx component and jest here runs in node with no RN rendering).
//
// Previous behaviour: Marketplace was `roles: ['admin','builder','captain']`, so
// agent, employee and user accounts could never reach listings or the plot map even
// though the server serves them to any logged-in account. It is now visible to every
// role through can(). Icons stay in Sidebar.tsx (keyed by label) to keep this pure.
import { OVERVIEW_ROLES } from './roleRouting';
import { can, type Capability } from './permissions';

export interface NavEntry {
  label: string;
  route: string;
  /** Roles that see the entry; '*' = all. Ignored when `cap` is set. */
  roles: string[];
  /** Permission that decides visibility instead of a role list. */
  cap?: Capability;
}

export const NAV_ENTRIES: NavEntry[] = [
  // D9: user added (OVERVIEW_ROLES). They already land on Overview
  // from app/index.tsx but had no drawer entry to get back to it.
  { label: 'Overview', route: '/(dashboard)/crm', roles: [...OVERVIEW_ROLES] },
  { label: 'Projects', route: '/(dashboard)/projects', roles: [], cap: 'nav.projects' },
  { label: 'Marketplace', route: '/(dashboard)/marketplace', roles: [], cap: 'nav.marketplace' },
  { label: 'Analytics', route: '/(dashboard)/analytics', roles: ['admin', 'builder'] },
  { label: 'Organizations', route: '/(dashboard)/organizations', roles: ['admin', 'builder'] },
  // PRESENTATION ONLY: the real boundary is the server's restrictTo('admin') on
  // GET /users and PUT /users/:id/role.
  { label: 'Users', route: '/(dashboard)/admin-users', roles: ['admin'] },
  // Field Check-in removed — employee role no longer exists after DB migration (employee→agent).
  // { label: 'Field Check-in', route: '/(dashboard)/field', roles: ['employee'] },
  { label: 'My Card', route: '/(dashboard)/my-card', roles: ['*'] },
  { label: 'Meri Quotations', route: '/(dashboard)/quotations', roles: ['*'] },
  { label: 'Notifications', route: '/(dashboard)/notifications', roles: ['*'] },
  { label: 'Profile', route: '/(dashboard)/profile', roles: ['*'] },
];

export function visibleNavItems(role: string): NavEntry[] {
  return NAV_ENTRIES.filter((it) => (
    it.cap ? can({ role }, it.cap) : it.roles.includes('*') || it.roles.includes(role)
  ));
}
