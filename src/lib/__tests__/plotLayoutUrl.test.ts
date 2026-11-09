// plotLayoutUrl (R9.23): the share link is always the homeintown.in
// Public_Plot_Page path, with the slug percent-encoded.
import { plotLayoutUrl } from '../plotLayout';

describe('plotLayoutUrl', () => {
  it('builds https://homeintown.in/plots/<slug>', () => {
    expect(plotLayoutUrl('green-valley')).toBe('https://homeintown.in/plots/green-valley');
  });

  it('percent-encodes the slug so it cannot break out of the path', () => {
    expect(plotLayoutUrl('green valley')).toBe('https://homeintown.in/plots/green%20valley');
    expect(plotLayoutUrl('a/b?c=d#e')).toBe('https://homeintown.in/plots/a%2Fb%3Fc%3Dd%23e');
  });

  it('never uses the homeintown.ai host', () => {
    expect(plotLayoutUrl('x')).not.toContain('homeintown.ai');
  });

  it('a missing slug still yields the base path without throwing', () => {
    expect(plotLayoutUrl(undefined as any)).toBe('https://homeintown.in/plots/');
  });
});
