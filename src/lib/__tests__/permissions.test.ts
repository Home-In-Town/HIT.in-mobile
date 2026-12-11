import { can, POLICY, projectCtx, type Capability } from '../permissions';
import { ROLE_ORDER } from '../adminUsers';

const ALL: Capability[] = [
  'nav.marketplace', 'nav.projects', 'projectTab.view', 'project.view', 'plotmap.view',
  'plotmap.request', 'plotmap.decide', 'layout.edit', 'project.edit', 'project.analytics',
  'project.create', 'listing.create', 'lead.upload', 'project.assignCaptain', 'project.assignAgent',
  'groupChat.requirement', 'groupChat.inventory',
];

// Role-only answers (no project context). Scoped caps are false without ctx except for admin.
const TABLE: Record<string, Capability[]> = {
  admin: ['nav.marketplace', 'nav.projects', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.decide', 'layout.edit', 'project.edit', 'project.analytics', 'project.create', 'listing.create', 'lead.upload', 'project.assignCaptain', 'groupChat.requirement', 'groupChat.inventory'],
  builder: ['nav.marketplace', 'nav.projects', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request', 'project.create', 'listing.create', 'lead.upload', 'groupChat.inventory'],
  captain: ['nav.marketplace', 'nav.projects', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request', 'project.create', 'listing.create', 'lead.upload', 'project.assignAgent', 'groupChat.requirement', 'groupChat.inventory'],
  agent: ['nav.marketplace', 'nav.projects', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request', 'lead.upload', 'groupChat.requirement', 'groupChat.inventory'],
  employee: ['nav.marketplace', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request'],
  user: ['nav.marketplace', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request'],
  unassigned: ['nav.marketplace', 'projectTab.view', 'project.view', 'plotmap.view', 'plotmap.request'],
};

describe('can(): role x capability', () => {
  for (const role of ROLE_ORDER) {
    it(`${role}`, () => {
      const got = ALL.filter((c) => can({ id: 'u1', role }, c));
      expect(got.sort()).toEqual([...TABLE[role]].sort());
    });
  }
  it('every role sees marketplace, project and plot map', () => {
    for (const role of ROLE_ORDER) {
      for (const c of ['nav.marketplace', 'project.view', 'plotmap.view'] as Capability[]) {
        expect(can({ role }, c)).toBe(true);
      }
    }
  });
  it('null user and unknown role', () => {
    expect(ALL.some((c) => can(null, c))).toBe(false);
    expect(ALL.some((c) => can(undefined, c))).toBe(false);
    expect(ALL.filter((c) => can({ role: 'wizard' }, c)).sort()).toEqual([...TABLE.unassigned].sort());
    expect(can({ role: ' Admin ' }, 'project.create')).toBe(true);
  });
  it('captain can create a project (canCreateProject); agent, employee, user, unassigned still cannot', () => {
    expect(can({ role: 'captain' }, 'project.create')).toBe(true);
    for (const role of ['agent', 'employee', 'user', 'unassigned']) {
      expect(can({ role }, 'project.create')).toBe(false);
    }
  });
  it('captain edits only own / co-captain projects', () => {
    expect(can({ id: 'c1', role: 'captain' }, 'project.edit', { ownerSide: true })).toBe(true);
    expect(can({ id: 'c1', role: 'captain' }, 'project.edit', { ownerSide: false })).toBe(false);
  });
  it('policy switches are on in v1', () => {    expect(POLICY.marketplaceForAll).toBe(true);
    expect(POLICY.requestForAll).toBe(true);
  });
  // BUG-18: group-chat capabilities were inline arrays; now centralized.
  it('groupChat.requirement: admin, captain, agent true; builder, employee, user false', () => {
    for (const role of ['admin', 'captain', 'agent'] as const) {
      expect(can({ role }, 'groupChat.requirement')).toBe(true);
    }
    for (const role of ['builder', 'employee', 'user', 'unassigned'] as const) {
      expect(can({ role }, 'groupChat.requirement')).toBe(false);
    }
  });
  it('groupChat.inventory: admin, builder, captain, agent true; employee, user false', () => {
    for (const role of ['admin', 'builder', 'captain', 'agent'] as const) {
      expect(can({ role }, 'groupChat.inventory')).toBe(true);
    }
    for (const role of ['employee', 'user', 'unassigned'] as const) {
      expect(can({ role }, 'groupChat.inventory')).toBe(false);
    }
  });
  // BUG-38: agent nav.marketplace was policy-only; now explicit in ROLE_CAPS so
  // it stays true even if POLICY.marketplaceForAll is flipped false.
  it('agent nav.marketplace is true even with marketplaceForAll false', () => {
    const saved = (POLICY as any).marketplaceForAll;
    (POLICY as any).marketplaceForAll = false;
    try {
      expect(can({ role: 'agent' }, 'nav.marketplace')).toBe(true);
    } finally {
      (POLICY as any).marketplaceForAll = saved;
    }
  });
});

describe('project-scoped capabilities', () => {
  const owner = { id: 'o1', role: 'builder' };
  const ctxOwner = { ownerSide: true };
  it('owner side may decide, edit layout, edit, see analytics', () => {
    for (const c of ['plotmap.decide', 'layout.edit', 'project.edit', 'project.analytics'] as Capability[]) {
      expect(can(owner, c, ctxOwner)).toBe(true);
      expect(can(owner, c, { ownerSide: false })).toBe(false);
      expect(can(owner, c)).toBe(false);
    }
  });
  it('owner side cannot request on its own project, admin never can', () => {
    expect(can(owner, 'plotmap.request', ctxOwner)).toBe(false);
    expect(can(owner, 'plotmap.request', { ownerSide: false })).toBe(true);
    expect(can({ role: 'admin' }, 'plotmap.request')).toBe(false);
  });
  it('employee with ctx.assigned: analytics and edit true, layout and decide false', () => {
    const emp = { id: 'e1', role: 'employee' };
    const ctx = { assigned: true };
    expect(can(emp, 'project.analytics', ctx)).toBe(true);
    expect(can(emp, 'project.edit', ctx)).toBe(true);
    expect(can(emp, 'layout.edit', ctx)).toBe(false);
    expect(can(emp, 'plotmap.decide', ctx)).toBe(false);
  });
});

describe('projectCtx', () => {
  const project = { owner: { id: 'o1' }, coCaptains: ['c1', 'c2'], assignedAgent: { id: 'a1' } };
  it('owner', () => expect(projectCtx({ id: 'o1', role: 'captain' }, project)).toEqual({ ownerSide: true, assigned: false }));
  it('builder who is the owner', () => expect(projectCtx({ id: 'o1', role: 'builder' }, project).ownerSide).toBe(true));
  it('builder who is not the owner', () => expect(projectCtx({ id: 'b9', role: 'builder' }, project).ownerSide).toBe(false));
  it('co-captain', () => expect(projectCtx({ id: 'c2', role: 'captain' }, project).ownerSide).toBe(true));
  it('employee assigned to the project', () => {
    expect(projectCtx({ id: 'a1', role: 'employee' }, project)).toEqual({ ownerSide: false, assigned: true });
  });
  it('stranger', () => expect(projectCtx({ id: 'x', role: 'agent' }, project)).toEqual({ ownerSide: false, assigned: false }));
  it('admin is owner side everywhere', () => expect(projectCtx({ id: 'ad', role: 'admin' }, project).ownerSide).toBe(true));
  it('missing project or user', () => {
    expect(projectCtx({ id: 'o1', role: 'builder' }, null)).toEqual({ ownerSide: false, assigned: false });
    expect(projectCtx(null, project)).toEqual({ ownerSide: false, assigned: false });
  });
});
