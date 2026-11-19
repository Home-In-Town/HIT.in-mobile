// Real published payload of "DEMARCATED RESIDENTIAL LAYOUT" (1080x1425 sheet), trimmed to
// the fields the viewer uses. The sheet's address block is x>0.74 / y<0.15, the S.No table
// is x 0.36-0.74 / y>0.42 and the title text sits at y~0.56.
import { computeViewport } from '../plotMapViewport';
import fixture from './fixtures/demarcatedPlotmap.json';

const plots = (fixture as any).plots;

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
  it('excludes the address block, the table body and the title', () => {
    expect(x1).toBeLessThan(0.72); // address block and certificate text start at x 0.74
    expect(y1).toBeLessThan(0.56); // "LAYOUT PLAN" title and table rows below
    expect(y0).toBeGreaterThan(0.05); // the 40' road ran to y 0.02 and used to drag the box up
    expect((x1 - x0) * (y1 - y0)).toBeLessThan(0.3);
  });
});
