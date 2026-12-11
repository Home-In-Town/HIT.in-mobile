// Central permissions table (design 15.1). Pure, so jest can pin it.
//
// WHY: role checks were scattered (`['admin','builder','captain'].includes(user.role)`
// in marketplace/crm/projects/Sidebar, plus owner checks in plot-map). Each copy
// drifted: the Marketplace entry was hidden from agent/employee/user although the
// server lets any logged-in account read it. Now one table decides, and tightening
// later means editing ROLE_CAPS / POLICY, nothing else.
//
// PRESENTATION ONLY. The server (restrictTo, rolesFor, authorizeProjectAccess) is
// the real boundary; a row hidden wrongly here is a UX gap, never a security gap.
import { normaliseRole } from './adminUsers';

export type Capability =
  | 'nav.marketplace' | 'nav.projects' | 'projectTab.view' | 'project.view' | 'plotmap.view'
  | 'plotmap.request' | 'plotmap.decide' | 'layout.edit' | 'project.edit' | 'project.analytics'
  | 'project.create' | 'listing.create' | 'lead.upload'
  // Two extra rows of the projects menu that used to compare user.role inline
  // (admin picks a captain / co-captain, captain picks an agent).
  | 'project.assignCaptain' | 'project.assignAgent'
  // BUG-18: group-chat capability checks used inline arrays; now centralized.
  | 'groupChat.requirement' | 'groupChat.inventory';

export type PermUser = { id?: string; role?: string | null } | null | undefined;
export type ProjectCtx = { ownerSide?: boolean; assigned?: boolean };

/** v1 policy switches. Flip one to false to tighten that area without touching the table. */
export const POLICY = {
  // Marketplace is visible to every role (was admin/builder/captain only).
  marketplaceForAll: true,
  // Any logged-in non-owner may send a Book request. Advisory: the Book button
  // itself follows the server's viewer.canRequest.
  requestForAll: true,
} as const;

const VIEW_CAPS: Capability[] = ['projectTab.view', 'project.view', 'plotmap.view'];

type Role = 'admin' | 'builder' | 'captain' | 'agent' | 'employee' | 'user' | 'unassigned';

// Role-only capabilities. Project-scoped ones (decide, layout, edit, analytics)
// are not here: they depend on the project, see can().
const ROLE_CAPS: Record<Role, ReadonlySet<Capability>> = {
  admin: new Set<Capability>([...VIEW_CAPS, 'nav.marketplace', 'nav.projects', 'project.create', 'listing.create', 'lead.upload', 'project.assignCaptain', 'groupChat.requirement', 'groupChat.inventory']),
  builder: new Set<Capability>([...VIEW_CAPS, 'nav.marketplace', 'nav.projects', 'plotmap.request', 'project.create', 'listing.create', 'lead.upload', 'groupChat.inventory']),
  captain: new Set<Capability>([...VIEW_CAPS, 'nav.marketplace', 'nav.projects', 'plotmap.request', 'project.create', 'listing.create', 'lead.upload', 'project.assignAgent', 'groupChat.requirement', 'groupChat.inventory']),
  agent: new Set<Capability>([...VIEW_CAPS, 'nav.marketplace', 'nav.projects', 'plotmap.request', 'lead.upload', 'groupChat.requirement', 'groupChat.inventory']),
  employee: new Set<Capability>([...VIEW_CAPS]),
  user: new Set<Capability>([...VIEW_CAPS]),
  unassigned: new Set<Capability>([...VIEW_CAPS]),
};

const ROLE_KEYS = Object.keys(ROLE_CAPS) as Role[];

/** Unknown or missing role gets the most restricted row, never an error. */
function roleRow(user: PermUser): { role: Role; caps: ReadonlySet<Capability> } {
  const r = normaliseRole(user?.role) as Role;
  const role: Role = ROLE_KEYS.includes(r) ? r : 'unassigned';
  return { role, caps: ROLE_CAPS[role] };
}

const SCOPED = new Set<Capability>(['plotmap.decide', 'layout.edit', 'project.edit', 'project.analytics']);

export function can(user: PermUser, cap: Capability, ctx?: ProjectCtx): boolean {
  if (!user) return false;
  const { role, caps } = roleRow(user);

  if (SCOPED.has(cap)) {
    if (role === 'admin' || ctx?.ownerSide) return true;
    // The assigned agent (an employee-role user) is not owner side, but the server's
    // authorizeProjectAccess lets them edit and read analytics. Nothing else.
    return !!ctx?.assigned && (cap === 'project.edit' || cap === 'project.analytics');
  }
  if (cap === 'nav.marketplace') return POLICY.marketplaceForAll || caps.has(cap);
  if (cap === 'plotmap.request') {
    // Owner side can never request on its own project (server: OWNER_SIDE_CANNOT_REQUEST).
    if (role === 'admin' || ctx?.ownerSide) return false;
    return POLICY.requestForAll || caps.has(cap);
  }
  return caps.has(cap);
}

export type ProjectLike = {
  owner?: { id?: string } | null;
  coCaptains?: string[] | null;
  assignedAgent?: { id?: string } | null;
} | null | undefined;

/**
 * Per-project relations from the mobile Project mapper. The mapper has no builder
 * id, so owner side is admin, owner, or co-captain; GET /projects already limits a
 * builder/captain/agent to projects they own or co-captain.
 */
export function projectCtx(user: PermUser, project: ProjectLike): ProjectCtx {
  const id = user?.id ? String(user.id) : '';
  const admin = normaliseRole(user?.role) === 'admin';
  const ownerSide = admin
    || (!!id && !!project?.owner?.id && String(project.owner.id) === id)
    || (!!id && (project?.coCaptains ?? []).map(String).includes(id));
  const assigned = !!id && !!project?.assignedAgent?.id && String(project.assignedAgent.id) === id;
  return { ownerSide, assigned };
}
