// Show/hide logic of the Plot Layout card on the property detail sheet.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => null), set: jest.fn(), clear: jest.fn() } }));

import { buildPlotLayoutPreview, loadPlotLayoutPreview, resetPlotLayoutCardCache } from '../plotLayoutCard';
import { PlotMapError } from '../plotMapApi';

const sq = (x: number, y: number): number[][] => [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1]];
const payload = (over: any = {}): any => ({
  layoutId: 'l1', version: 1, seq: 1,
  project: { name: 'P', city: 'C' },
  image: { url: 'https://img/x.png', w: 1000, h: 1400 },
  plots: [
    { id: 'a', kind: 'plot', number: '1', poly: sq(0.2, 0.3), status: 'available' },
    { id: 'b', kind: 'plot', number: '2', poly: sq(0.4, 0.3), status: 'booked' },
    { id: 'r', kind: 'road', poly: sq(0.2, 0.5) },
  ],
  counts: { plots: 2, available: 1, booked: 1, sold: 0 },
  ...over,
});
const notFound = () => new PlotMapError('nf', 404, 'PLOTMAP_NOT_AVAILABLE', null, null);

describe('buildPlotLayoutPreview', () => {
  it('returns the cropped drawing and counts', () => {
    const p = buildPlotLayoutPreview(payload())!;
    expect(p.counts).toEqual({ available: 1, booked: 1, sold: 0, total: 2 });
    expect(p.imageUrl).toBe('https://img/x.png');
    expect(p.viewport[0]).toBeGreaterThan(0); // cropped to the drawing, not the full sheet
    expect(p.viewport[2]).toBeLessThan(1);
  });

  it('hides when there is no image, no plots, or a bad size', () => {
    expect(buildPlotLayoutPreview(null)).toBeNull();
    expect(buildPlotLayoutPreview(payload({ image: undefined }))).toBeNull();
    expect(buildPlotLayoutPreview(payload({ image: { url: '', w: 1, h: 1 } }))).toBeNull();
    expect(buildPlotLayoutPreview(payload({ image: { url: 'u', w: 0, h: 10 } }))).toBeNull();
    expect(buildPlotLayoutPreview(payload({ plots: [] }))).toBeNull();
    expect(buildPlotLayoutPreview(payload({ plots: [{ id: 'r', kind: 'road', poly: sq(0, 0) }] }))).toBeNull();
  });

  it('draws sheet 0 only', () => {
    const p = buildPlotLayoutPreview(payload({
      plots: [
        { id: 'a', kind: 'plot', number: '1', poly: sq(0.2, 0.3), sheet: 0 },
        { id: 'z', kind: 'plot', number: '9', poly: sq(0.6, 0.6), sheet: 1 },
      ],
    }))!;
    expect(p.plots.map((x) => x.id)).toEqual(['a']);
  });
});

describe('loadPlotLayoutPreview', () => {
  beforeEach(() => resetPlotLayoutCardCache());

  it('shows for a plot project with a published map', async () => {
    const f = jest.fn(async () => payload());
    expect(await loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f)).not.toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('non-plot project: hidden and never fetches', async () => {
    const f = jest.fn(async () => payload());
    expect(await loadPlotLayoutPreview('s', 'Apartment', 'flat', f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('missing slug: hidden, no fetch', async () => {
    const f = jest.fn(async () => payload());
    expect(await loadPlotLayoutPreview('', 'Residential Plot', 'plot', f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('404 PLOTMAP_NOT_AVAILABLE: hidden silently and cached', async () => {
    const f = jest.fn(async () => { throw notFound(); });
    expect(await loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f)).toBeNull();
    expect(await loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f)).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('other errors: hidden, resolves (no throw), and retried next time', async () => {
    const f = jest.fn(async () => { throw new PlotMapError('x', 500, null, null, null); });
    expect(await loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f)).toBeNull();
    await loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('a fetcher that throws synchronously or rejects with a non-Error is still hidden', async () => {
    const sync = jest.fn(() => { throw new TypeError('undefined is not a function'); });
    expect(await loadPlotLayoutPreview('s1', 'Residential Plot', 'plot', sync as any)).toBeNull();
    const odd = jest.fn(() => Promise.reject('nope'));
    expect(await loadPlotLayoutPreview('s2', 'Residential Plot', 'plot', odd as any)).toBeNull();
  });

  it('one request per slug', async () => {
    const f = jest.fn(async () => payload());
    await Promise.all([
      loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f),
      loadPlotLayoutPreview('s', 'Residential Plot', 'plot', f),
    ]);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
