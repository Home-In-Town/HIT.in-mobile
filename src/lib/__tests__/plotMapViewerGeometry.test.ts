// Viewer geometry: the polygons of the VIRAMGAM-like layout must land exactly on
// the rendered image for any container size, and every plot must be tappable.
import viramgam from '../fixtures/viramgam-plots.json';
import { hitTest } from '../plotMap';
import {
  fitContent, normalizedToViewport, viewportToNormalized, IDENTITY, zoomAt, clampTransform,
} from '../plotMapTransform';

const V: any = viramgam;
const plots: any[] = V.plots;
const IMG = V.image as { w: number; h: number };
const SIZES: Array<[number, number]> = [[400, 800], [900, 450], [1000, 1000], [360, 640]];

const centroid = (poly: number[][]) => {
  let x = 0, y = 0;
  poly.forEach((p) => { x += p[0]; y += p[1]; });
  return [x / poly.length, y / poly.length];
};

describe('fixture sanity', () => {
  it('has 62 numbered plots and 3 C.P. areas', () => {
    expect(plots.filter((p) => p.kind === 'plot')).toHaveLength(62);
    expect(plots.filter((p) => p.kind === 'cp')).toHaveLength(3);
  });
});

describe.each(SIZES)('container %ix%i', (vw, vh) => {
  const fit = fitContent(vw, vh, IMG.w, IMG.h);
  it('shows the WHOLE image at its own aspect ratio, centred, never stretched', () => {
    expect(fit.cw / fit.ch).toBeCloseTo(IMG.w / IMG.h, 6);
    expect(fit.cw).toBeLessThanOrEqual(vw + 1e-6);
    expect(fit.ch).toBeLessThanOrEqual(vh + 1e-6);
    expect(Math.abs(fit.cw - vw) < 1e-6 || Math.abs(fit.ch - vh) < 1e-6).toBe(true); // fills one axis
    expect(fit.ox).toBeCloseTo((vw - fit.cw) / 2, 6);
    expect(fit.oy).toBeCloseTo((vh - fit.ch) / 2, 6);
  });
  it('every polygon bounding box lands inside the image rect and matches within 1 px', () => {
    for (const p of plots) {
      const pts = p.poly.map(([nx, ny]: number[]) => normalizedToViewport(IDENTITY, nx, ny, fit));
      const xs = pts.map((q: any) => q.x), ys = pts.map((q: any) => q.y);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(fit.ox - 0.5);
      expect(Math.max(...xs)).toBeLessThanOrEqual(fit.ox + fit.cw + 0.5);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(fit.oy - 0.5);
      expect(Math.max(...ys)).toBeLessThanOrEqual(fit.oy + fit.ch + 0.5);
      const nxs = p.poly.map((q: number[]) => q[0]), nys = p.poly.map((q: number[]) => q[1]);
      expect(Math.abs(Math.min(...xs) - (fit.ox + Math.min(...nxs) * fit.cw))).toBeLessThanOrEqual(1);
      expect(Math.abs(Math.max(...xs) - (fit.ox + Math.max(...nxs) * fit.cw))).toBeLessThanOrEqual(1);
      expect(Math.abs(Math.min(...ys) - (fit.oy + Math.min(...nys) * fit.ch))).toBeLessThanOrEqual(1);
      expect(Math.abs(Math.max(...ys) - (fit.oy + Math.max(...nys) * fit.ch))).toBeLessThanOrEqual(1);
    }
  });
  it('initial fit-whole-layout overview: identity transform keeps all plots on screen', () => {
    for (const p of plots) {
      for (const [nx, ny] of p.poly) {
        const q = normalizedToViewport(IDENTITY, nx, ny, fit);
        expect(q.x).toBeGreaterThanOrEqual(-0.5);
        expect(q.x).toBeLessThanOrEqual(vw + 0.5);
        expect(q.y).toBeGreaterThanOrEqual(-0.5);
        expect(q.y).toBeLessThanOrEqual(vh + 0.5);
      }
    }
  });
  it('tapping the centroid of every plot (screen coords -> hit test) returns that plot', () => {
    for (const p of plots) {
      const [cx, cy] = centroid(p.poly);
      const s = normalizedToViewport(IDENTITY, cx, cy, fit);
      const n = viewportToNormalized(IDENTITY, s.x, s.y, fit);
      expect(hitTest(plots, n.x, n.y, { widthPx: fit.cw, heightPx: fit.ch, slopPx: 12, kinds: ['plot', 'cp', 'road', 'open', 'other'] })).toBe(p.id);
    }
  });
  it('still hits after zoom and pan (point under the finger stays put)', () => {
    const t = clampTransform(zoomAt(IDENTITY, vw / 2, vh / 2, 3, fit), vw, vh, fit);
    for (const p of plots.slice(0, 20)) {
      const [cx, cy] = centroid(p.poly);
      const s = normalizedToViewport(t, cx, cy, fit);
      const n = viewportToNormalized(t, s.x, s.y, fit);
      expect(n.x).toBeCloseTo(cx, 6);
      expect(n.y).toBeCloseTo(cy, 6);
      expect(hitTest(plots, n.x, n.y, { widthPx: fit.cw * t.scale, heightPx: fit.ch * t.scale, slopPx: 12 })).toBe(p.id);
    }
  });
});

describe('small plots stay tappable', () => {
  it('a tap 8 px outside a tiny plot edge still selects it (slop), 40 px away selects nothing', () => {
    const tiny = { id: 'tiny', kind: 'plot', poly: [[0.5, 0.5], [0.505, 0.5], [0.505, 0.505], [0.5, 0.505]] } as any;
    const fit = fitContent(400, 800, IMG.w, IMG.h);
    const near = 0.505 + 8 / fit.cw;
    expect(hitTest([tiny], near, 0.5025, { widthPx: fit.cw, heightPx: fit.ch, slopPx: 12 })).toBe('tiny');
    const far = 0.505 + 40 / fit.cw;
    expect(hitTest([tiny], far, 0.5025, { widthPx: fit.cw, heightPx: fit.ch, slopPx: 12 })).toBeNull();
  });
});