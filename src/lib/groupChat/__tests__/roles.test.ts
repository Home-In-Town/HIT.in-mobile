import { GROUP_ROLE_OPTIONS, groupRoleLabel, membersWithRole } from '../roles';

const m = (id: string, groupRole?: string | null) => ({ user: { id }, groupRole });

describe('GROUP_ROLE_OPTIONS', () => {
  it('uses the exact backend strings', () => {
    expect(GROUP_ROLE_OPTIONS.map(o => o.role)).toEqual(['sales_manager', 'picker/site_visit', 'support_team', 'legal_team', 'banking_team']);
    expect(GROUP_ROLE_OPTIONS.map(o => o.role)).not.toContain('picker_site_visit');
  });
});

describe('membersWithRole', () => {
  it('uses the server groupRole when there is no override', () => {
    const list = [m('a', 'legal_team'), m('b', 'support_team'), m('c', null), m('d')];
    expect(membersWithRole(list, {}, 'legal_team').map(x => x.user.id)).toEqual(['a']);
  });
  it('lets an optimistic override win, including a cleared (null) role', () => {
    const list = [m('a', 'legal_team'), m('b', 'support_team')];
    expect(membersWithRole(list, { a: null, b: 'legal_team' }, 'legal_team').map(x => x.user.id)).toEqual(['b']);
  });
});

describe('groupRoleLabel', () => {
  it('labels known roles and falls back for unknown ones', () => {
    expect(groupRoleLabel('picker/site_visit')).toBe('Picker / Site Visit');
    expect(groupRoleLabel('legal_team')).toBe('Legal Team');
    expect(groupRoleLabel('banking_team')).toBe('Banking Team');
    expect(groupRoleLabel('some_role')).toBe('some role');
  });
});