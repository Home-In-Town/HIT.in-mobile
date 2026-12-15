import { visibleNavItems } from '../navItems';
import { ROLE_ORDER } from '../adminUsers';

const labels = (role: string) => visibleNavItems(role).map((i) => i.label);

// DB migration (roles): captain→builder, employee→agent, unassigned→user.
// 4 roles remain: admin, builder, agent, user.
describe('visibleNavItems', () => {
  it('every role sees Marketplace', () => {
    for (const role of ROLE_ORDER) expect(labels(role)).toContain('Marketplace');
  });
  it('only admin, builder and agent see Projects', () => {
    for (const role of ROLE_ORDER) {
      expect(labels(role).includes('Projects')).toBe(['admin', 'builder', 'agent'].includes(role));
    }
  });
  it('Field Check-in is not in the nav for any role (employee role removed)', () => {
    for (const role of ROLE_ORDER) {
      expect(labels(role)).not.toContain('Field Check-in');
    }
  });
  it('admin-only and shared entries are unchanged', () => {
    expect(labels('admin')).toEqual(expect.arrayContaining(['Users', 'Analytics', 'Organizations']));
    expect(labels('user')).not.toContain('Users');
    expect(labels('user')).toEqual(expect.arrayContaining(['Overview', 'Marketplace', 'My Card', 'Profile']));
  });
});
