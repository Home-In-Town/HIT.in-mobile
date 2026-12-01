// Real published payload of "DEMARCATED RESIDENTIAL LAYOUT" (1080x1425 sheet), trimmed to
// the fields the viewer uses. The sheet's address block is x>0.74 / y<0.15, the S.No table
// is x 0.36-0.74 / y>0.42 and the title text sits at y~0.56.
//
// A rectangle cannot separate plots (down to y 0.505) from the table (from y 0.425), so the
// rectangle is asserted to contain the plots and the MASK is asserted to hide the table.
import { computeViewport, cropAspect, cropImageStyle, insideMask, maskShapes } from '../plotMapViewport';
import { clampTransform, fitContent, IDENTITY, MIN_SCALE, zoomAt } from '../plotMapTransform';
import fixture from './fixtures/demarcatedPlotmap.json';

const plots = (fixture as any).plots;
const IW = 1080;
const IH = 1425;

describe('computeViewport on the real published sheet', () => {
  const [x0, y0, x1, y1] = computeViewport(plots);
  it('has the expected shape', () => {
    expect(plots.filter((p: any) => p.kind === 'plot')).toHaveLength(33);
    expect(plots.filter((p: any) => p.kind === 'road')).toHaveLength(5);
  });
  it('contains all 33 plots', () => {
    for (const p of plots.filter((q: any) => q.kind === 'plot')) {
      for (const [x, y] of p.poly) {
        expect(x).toBeGreaterThanOrEqual(x0); expect(x).toBeLessThanOrEqual(x1);
        expect(y).toBeGreaterThanOrEqual(y0); expect(y).toBeLessThanOrEqual(y1);
      }
    }
  });
  it('stays off the address block and the sheet top', () => {
    expect(x1).toBeLessThan(0.74); // address block and certificate text start at x 0.74
    expect(y0).toBeGreaterThan(0.05); // the 40' road ran to y 0.02 and used to drag the box up
    expect((x1 - x0) * (y1 - y0)).toBeLessThan(0.3);
  });
});

describe('drawing mask on the real published sheet', () => {
  const shapes = maskShapes(plots);
  const shown = (x: number, y: number) => insideMask(shapes, x, y, IW, IH);
  it('shows every plot centroid and label point', () => {
    for (const p of plots.filter((q: any) => q.kind === 'plot')) {
      const cx = p.poly.reduce((a: number, q: number[]) => a + q[0], 0) / p.poly.length;
      const cy = p.poly.reduce((a: number, q: number[]) => a + q[1], 0) / p.poly.length;
      expect(shown(cx, cy)).toBe(true);
      if (p.labelAt) expect(shown(p.labelAt[0], p.labelAt[1])).toBe(true);
    }
  });
  it('hides the table body, header sample points and the title', () => {
    expect(shown(0.5, 0.47)).toBe(false);
    expect(shown(0.65, 0.6)).toBe(false);
    expect(shown(0.5, 0.56)).toBe(false); // "LAYOUT PLAN" title
    expect(shown(0.9, 0.1)).toBe(false); // address block
  });
  it('hides the table strip that lies inside the crop rectangle', () => {
    const [x0, , x1, y1] = computeViewport(plots);
    let visible = 0; let total = 0;
    for (let x = Math.max(x0, 0.36); x <= x1; x += 0.01) {
      for (let y = 0.44; y <= y1; y += 0.01) { total++; if (shown(x, y)) visible++; }
    }
    // Plots/roads touching this strip stay visible; the table rows must not.
    expect(visible / total).toBeLessThan(0.5);
  });
});

describe('pan / zoom-out cannot reveal anything outside the crop', () => {
  const box = computeViewport(plots);
  const crop = cropAspect(box, IW, IH);
  const fit = fitContent(360, 480, crop.w, crop.h);
  it('fits the crop, not the sheet', () => {
    expect(fit.cw / fit.ch).toBeCloseTo(crop.w / crop.h, 5);
  });
  it('places exactly the crop rectangle inside the clip box', () => {
    const st = cropImageStyle(box, fit.cw, fit.ch);
    expect(st.left + box[0] * st.width).toBeCloseTo(0, 5);
    expect(st.top + box[1] * st.height).toBeCloseTo(0, 5);
    expect(st.left + box[2] * st.width).toBeCloseTo(fit.cw, 5);
    expect(st.top + box[3] * st.height).toBeCloseTo(fit.ch, 5);
  });
  it('zoom-out stops at the crop fit and never shrinks below it', () => {
    const z = zoomAt(IDENTITY, 100, 100, 0.2, fit);
    expect(z.scale).toBe(MIN_SCALE);
    const c = clampTransform({ scale: 0.1, tx: 9999, ty: -9999 }, 360, 480, fit);
    expect(c.scale).toBe(MIN_SCALE);
    // At least 20% of the crop stays on screen: the view cannot be flung away.
    expect(c.tx).toBeLessThanOrEqual(360 - 0.2 * fit.cw - fit.ox + 1e-6);
  });
});
