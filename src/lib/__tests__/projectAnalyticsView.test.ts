import { buildProjectAnalyticsView, formatDuration } from '../projectAnalyticsView';

// Shaped like the real documents from AnalyticsService.getProjectStats.
const raw = {
  totalVisits: 12,
  uniqueLeads: 4,
  totalTimeSpent: 125,
  ctaClicks: [
    { _id: 'a1', ctaType: 'call' },
    { _id: 'a2', ctaType: 'call' },
    { _id: 'a3', ctaType: 'whatsapp' },
    { _id: 'a4', ctaType: 'brochure' },
    { _id: 'a5' },
  ],
  recentVisits: [
    { _id: 'v1', timestamp: '2026-10-20T10:30:00.000Z', duration: 75 },
    { _id: 'v2' },
  ],
};

describe('buildProjectAnalyticsView', () => {
  it('groups ctaType into call / whatsapp / form / Other (unknown and missing -> Other)', () => {
    const v = buildProjectAnalyticsView(raw);
    const by = Object.fromEntries(v.bars.map((b) => [b.key, b.count]));
    expect(by).toEqual({ call: 2, whatsapp: 1, form: 0, other: 2 });
    expect(v.ctaTotal).toBe(5);
  });

  it('bar width is count / max, and the largest bar is 100', () => {
    const v = buildProjectAnalyticsView(raw);
    const by = Object.fromEntries(v.bars.map((b) => [b.key, b.widthPct]));
    expect(by).toEqual({ call: 100, whatsapp: 50, form: 0, other: 100 });
  });

  it('max 0 gives width 0 and no NaN', () => {
    const v = buildProjectAnalyticsView({ totalVisits: 1, ctaClicks: [] });
    expect(v.bars.every((b) => b.widthPct === 0 && b.count === 0)).toBe(true);
  });

  it('formats time as Xm Ys', () => {
    expect(buildProjectAnalyticsView(raw).timeSpent).toBe('2m 5s');
    expect(formatDuration(0)).toBe('0m 0s');
    expect(formatDuration(59)).toBe('0m 59s');
    expect(formatDuration(-4)).toBe('0m 0s');
  });

  it('recent visits: missing timestamp shows "-", missing duration is 0, missing _id gets a stable key', () => {
    const v = buildProjectAnalyticsView(raw);
    expect(v.recent[0].key).toBe('v1');
    expect(v.recent[0].when).not.toBe('-');
    expect(v.recent[0].duration).toBe('1m 15s');
    expect(v.recent[1]).toEqual({ key: 'v2', when: '-', duration: '0m 0s' });
  });

  it('missing _id falls back to an index key', () => {
    const v = buildProjectAnalyticsView({ recentVisits: [{ timestamp: 'nonsense' }] });
    expect(v.recent[0]).toEqual({ key: 'v0', when: '-', duration: '0m 0s' });
  });

  it('empty arrays and zero totals -> isEmpty', () => {
    const v = buildProjectAnalyticsView({ totalVisits: 0, uniqueLeads: 0, totalTimeSpent: 0, ctaClicks: [], recentVisits: [] });
    expect(v.isEmpty).toBe(true);
    expect(v.recent).toEqual([]);
  });

  it('non-array lists become [] and non-numeric totals become 0', () => {
    const v = buildProjectAnalyticsView({ totalVisits: '12', uniqueLeads: null, totalTimeSpent: NaN, ctaClicks: 'x', recentVisits: {} });
    expect(v.visits).toBe(0);
    expect(v.uniqueLeads).toBe(0);
    expect(v.timeSpent).toBe('0m 0s');
    expect(v.ctaTotal).toBe(0);
    expect(v.recent).toEqual([]);
  });

  it('null / non-object input does not throw', () => {
    expect(buildProjectAnalyticsView(null).isEmpty).toBe(true);
    expect(buildProjectAnalyticsView('x').isEmpty).toBe(true);
  });
});
