// Card image mode and tap routing for plot / land cards (lib/plotCardImage.ts).
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => null), set: jest.fn(), clear: jest.fn() } }));
import {
  cardImageMode, cardImageTarget, canEditLayoutOf, isPlotCard, previewChipText, throttledFetchPlotMap,
} from '../plotCardImage';
import { buildPlotLayoutPreview } from '../plotLayoutCard';

const sq = (x: number, y: number): number[][] => [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1]];
const payload: any = {
  layoutId: 'l1', version: 1, seq: 1, project: { name: 'P', city: 'C' },
  image: { url: 'https://img/x.png', w: 1000, h: 1400 },
  plots: [{ id: 'a', kind: 'plot', number: '1', poly: sq(0.2, 0.3), status: 'available' }],
  counts: { plots: 1, available: 1, booked: 0, sold: 0 },
};
const preview = buildPlotLayoutPreview(payload);

describe('cardImageMode', () => {
  it('plot with a published layout shows the preview', () => {
    expect(cardImageMode({ plotLike: true, loading: false, preview })).toBe('preview');
  });
  it('plot without a layout keeps the cover and gets the tag', () => {
    expect(cardImageMode({ plotLike: true, loading: false, preview: null })).toBe('cover-tag');
  });
  it('plot shows a skeleton while loading', () => {
    expect(cardImageMode({ plotLike: true, loading: true, preview: null })).toBe('loading');
  });
  it('flat keeps the cover whatever the lookup says', () => {
    expect(cardImageMode({ plotLike: false, loading: false, preview: null })).toBe('cover');
    expect(cardImageMode({ plotLike: false, loading: true, preview })).toBe('cover');
  });
});

describe('isPlotCard (propertyType wins, projectType alone is not trusted for flats)', () => {
  it('classifies', () => {
    expect(isPlotCard({ propertyType: 'Residential Plot', projectType: 'flat' })).toBe(true);
    expect(isPlotCard({ propertyType: 'Apartment', projectType: 'flat' })).toBe(false);
    expect(isPlotCard({})).toBe(false);
  });
});

describe('cardImageTarget', () => {
  const base = { slug: 'demarcated-residential-layout', projectId: 'p1', name: 'Demarcated' };
  it('preview opens the Plot Map', () => {
    expect(cardImageTarget('preview', base)).toEqual({
      pathname: '/(dashboard)/plot-map', params: { slug: 'demarcated-residential-layout', projectId: 'p1' },
    });
  });
  it('no layout, normal viewer: Plot Map (its not-available state)', () => {
    expect(cardImageTarget('cover-tag', base)?.pathname).toBe('/(dashboard)/plot-map');
  });
  it('no layout, owner / editor: Layout Editor', () => {
    expect(cardImageTarget('cover-tag', { ...base, canEditLayout: true })).toEqual({
      pathname: '/(dashboard)/layout-editor', params: { projectId: 'p1', name: 'Demarcated' },
    });
  });
  it('owner with a published layout still goes to the Plot Map', () => {
    expect(cardImageTarget('preview', { ...base, canEditLayout: true })?.pathname).toBe('/(dashboard)/plot-map');
  });
  it('flat and loading cards have no image target (tap falls through to the card)', () => {
    expect(cardImageTarget('cover', base)).toBeNull();
    expect(cardImageTarget('loading', base)).toBeNull();
  });
  it('nothing to open without slug and id', () => {
    expect(cardImageTarget('cover-tag', {})).toBeNull();
  });
  it('works with the project id only', () => {
    expect(cardImageTarget('cover-tag', { projectId: 'p1' })).toEqual({ pathname: '/(dashboard)/plot-map', params: { projectId: 'p1' } });
  });
});

describe('canEditLayoutOf', () => {
  it('admin, owner and co-captain may; others may not', () => {
    expect(canEditLayoutOf({ id: 'u1', role: 'admin' }, null)).toBe(true);
    expect(canEditLayoutOf({ id: 'u1', role: 'builder' }, { owner: { id: 'u1' } })).toBe(true);
    // co-captain (builder role after migration)
    expect(canEditLayoutOf({ id: 'u1', role: 'builder' }, { coCaptains: ['u1'] })).toBe(true);
    expect(canEditLayoutOf({ id: 'u2', role: 'agent' }, { owner: { id: 'u1' } })).toBe(false);
    expect(canEditLayoutOf(null, { owner: { id: 'u1' } })).toBe(false);
  });
});

describe('previewChipText', () => {
  it('full and compact', () => {
    expect(previewChipText({ available: 33, total: 33 })).toBe('Available 33 / 33');
    expect(previewChipText({ available: 33, total: 33 }, true)).toBe('33/33 avail.');
  });
});

describe('throttledFetchPlotMap', () => {
  it('runs at most 3 requests at once and finishes all', async () => {
    let active = 0; let peak = 0;
    const resolvers: Array<() => void> = [];
    const fetcher = jest.fn(() => new Promise<any>((res) => {
      active += 1; peak = Math.max(peak, active);
      resolvers.push(() => { active -= 1; res(payload); });
    }));
    const all = Promise.all(['a', 'b', 'c', 'd', 'e'].map((s) => throttledFetchPlotMap(s, fetcher)));
    await Promise.resolve(); await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(3);
    while (resolvers.length) {
      resolvers.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    await all;
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
