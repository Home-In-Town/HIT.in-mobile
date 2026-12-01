import { visibleNavItems } from '../navItems';
import { ROLE_ORDER } from '../adminUsers';

const labels = (role: string) => visibleNavItems(role).map((i) => i.label);

describe('visibleNavItems', () => {
  it('every role sees Marketplace (was admin/builder/captain only)', () => {
    for (const role of ROLE_ORDER) expect(labels(role)).toContain('Marketplace');
  });
  it('only admin, builder, captain and agent see Projects', () => {
    for (const role of ROLE_ORDER) {
      expect(labels(role).includes('Projects')).toBe(['admin', 'builder', 'captain', 'agent'].includes(role));
    }
  });
  it('employee still gets Field Check-in and no Overview', () => {
    expect(labels('employee')).toContain('Field Check-in');
    expect(labels('employee')).not.toContain('Overview');
    expect(labels('agent')).not.toContain('Field Check-in');
  });
  it('admin-only and shared entries are unchanged', () => {
    expect(labels('admin')).toEqual(expect.arrayContaining(['Users', 'Analytics', 'Organizations']));
    expect(labels('user')).not.toContain('Users');
    expect(labels('user')).toEqual(expect.arrayContaining(['Overview', 'Marketplace', 'My Card', 'Profile']));
  });
});
