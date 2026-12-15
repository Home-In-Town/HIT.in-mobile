// The published test layout (1080x1425 sheet), rebuilt from its measured extents:
// 33 plots spanning x 0.084-0.738 / y 0.020-0.505, 5 roads (largest 0.15 x 0.40) and
// 1 "other". Pins the two things the user saw: the sheet is cropped to the drawing,
// and roads/other are not tappable.
import { hitTest } from '../plotMap';
import { computeViewport, cropPlots } from '../plotMapViewport';
import type { PlotMapPlot } from '../../types/plotmap';

const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const mk = (id: string, kind: PlotMapPlot['kind'], b: number[], number?: string): PlotMapPlot => ({
  id, key: id, kind, poly: sq(b[0], b[1], b[2], b[3]), number, status: kind === 'plot' ? 'available' : undefined,
});

function fixture(): PlotMapPlot[] {
  const out: PlotMapPlot[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 11; c++) {
      const x0 = 0.084 + c * ((0.588 - 0.084) / 11);
      const y0 = 0.02 + r * 0.14;
      out.push(mk(`p${r * 11 + c + 1}`, 'plot', [x0 + 0.002, y0, x0 + (0.588 - 0.084) / 11 - 0.002, y0 + 0.12], String(r * 11 + c + 1)));
    }
  }
  out.push(mk('r1', 'road', [0.588, 0.105, 0.738, 0.505]));
  out.push(mk('r2', 'road', [0.084, 0.43, 0.588, 0.46]));
  out.push(mk('r3', 'road', [0.084, 0.46, 0.3, 0.49]));
  out.push(mk('r4', 'road', [0.3, 0.46, 0.5, 0.49]));
  out.push(mk('r5', 'road', [0.5, 0.46, 0.588, 0.49]));
  out.push(mk('o1', 'other', [0.1, 0.495, 0.2, 0.505]));
  return out;
}

const OPTS = { widthPx: 1080, heightPx: 1425, slopPx: 12 };

describe('published layout fixture', () => {
  const plots = fixture();
  it('has the measured shape', () => {
    expect(plots.filter((p) => p.kind === 'plot')).toHaveLength(33);
    expect(plots.filter((p) => p.kind === 'road')).toHaveLength(5);
    expect(plots.filter((p) => p.kind === 'other')).toHaveLength(1);
  });
  it('crops to well under half of the sheet', () => {
    const [x0, y0, x1, y1] = computeViewport(plots);
    expect((x1 - x0) * (y1 - y0)).toBeLessThan(0.5);
    expect(x0).toBeGreaterThanOrEqual(0);
    expect(y1).toBeLessThanOrEqual(1);
  });
  it('roads and other are not hit by default, plots are', () => {
    expect(hitTest(plots, 0.66, 0.3, OPTS)).toBeNull(); // inside the big road
    expect(hitTest(plots, 0.15, 0.5, OPTS)).toBeNull(); // inside "other"
    expect(hitTest(plots, 0.67, 0.3, { ...OPTS, slopPx: 0 })).toBeNull();
    expect(hitTest(plots, 0.1, 0.05, OPTS)).toBe('p1');
  });
  it('the same holds after the crop is applied', () => {
    const box = computeViewport(plots);
    const cropped = cropPlots(plots, box);
    const n = (x: number, y: number) => [(x - box[0]) / (box[2] - box[0]), (y - box[1]) / (box[3] - box[1])];
    const road = n(0.66, 0.3);
    expect(hitTest(cropped, road[0], road[1], OPTS)).toBeNull();
    const pl = n(0.1, 0.05);
    expect(hitTest(cropped, pl[0], pl[1], OPTS)).toBe('p1');
  });
});
