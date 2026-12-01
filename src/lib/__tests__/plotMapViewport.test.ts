import {
  computeViewport, cropAspect, cropImageStyle, cropPlots, frozenViewport, isValidBox, viewportEquals,
  type Box,
} from '../plotMapViewport';

const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const plot = (kind: any, x0: number, y0: number, x1: number, y1: number) => ({ kind, poly: sq(x0, y0, x1, y1) });

describe('isValidBox', () => {
  it('accepts a sane box', () => expect(isValidBox([0.1, 0.1, 0.9, 0.9])).toBe(true));
  it.each([
    [[0.5, 0.1, 0.4, 0.9]], [[0, 0, 0.1, 0.1]], [[-0.1, 0, 1, 1]], [[0, 0, 1.1, 1]],
    [[0, 0, NaN, 1]], [[0, 0, 1]], [null], ['x'],
  ])('rejects %j', (b) => expect(isValidBox(b)).toBe(false));
});

describe('computeViewport', () => {
  it('uses a valid sheet box, then payload box', () => {
    expect(computeViewport([plot('plot', 0.2, 0.2, 0.3, 0.3)], [0.1, 0.1, 0.9, 0.9], [0, 0, 0.5, 0.5])).toEqual([0.1, 0.1, 0.9, 0.9]);
    expect(computeViewport([], undefined, [0, 0, 0.5, 0.5])).toEqual([0, 0, 0.5, 0.5]);
  });
  it('ignores an invalid backend box and falls back to the polygons', () => {
    const b = computeViewport([plot('plot', 0.2, 0.2, 0.4, 0.4)], [0.9, 0.9, 0.1, 0.1]);
    expect(b[0]).toBeCloseTo(0.2 - 0.2 * 0.04);
    expect(b[3]).toBeCloseTo(0.4 + 0.2 * 0.04);
  });
  it('bbox of plot+cp, with a 4% margin, clamped', () => {
    const b = computeViewport([plot('plot', 0.1, 0.1, 0.2, 0.2), plot('cp', 0.3, 0.1, 0.4, 0.2)]);
    expect(b[0]).toBeCloseTo(0.1 - 0.3 * 0.04);
    expect(b[2]).toBeCloseTo(0.4 + 0.3 * 0.04);
    expect(b[1]).toBeCloseTo(0.1 - 0.1 * 0.04);
    expect(computeViewport([plot('plot', 0, 0, 0.5, 0.5)])[0]).toBe(0);
  });
  it('clips a road that runs far past the plots to the plot bbox + 8%', () => {
    // plots 0.2..0.4 square; the road runs from the plots to the sheet top edge.
    const b = computeViewport([plot('plot', 0.2, 0.4, 0.4, 0.6), plot('road', 0.45, 0, 0.5, 0.5)]);
    expect(b[1]).toBeGreaterThan(0.4 - 0.2 * 0.08 - 0.2 * 0.04 - 1e-9);
  });
  it('counts a road inside the reach, and `other` only when it touches', () => {
    const near = computeViewport([plot('plot', 0.2, 0.2, 0.4, 0.4), plot('road', 0.4, 0.2, 0.42, 0.4), plot('other', 0.41, 0.3, 0.44, 0.35)]);
    expect(near[2]).toBeGreaterThan(0.41); // the road's clipped edge plus margin, past the plots' 0.4
    const far = computeViewport([plot('plot', 0.2, 0.2, 0.4, 0.4), plot('other', 0.7, 0.7, 0.8, 0.8)]);
    expect(far[2]).toBeLessThan(0.5);
  });  it('skips a non-plot polygon that covers more than 85% of the sheet', () => {
    const b = computeViewport([plot('plot', 0.2, 0.2, 0.4, 0.4), plot('other', 0, 0, 1, 1)]);
    expect(b[2]).toBeLessThan(0.5);
  });
  it('does not skip a big plot (only non-plot kinds are guarded)', () => {
    expect(computeViewport([plot('plot', 0, 0, 1, 1)])).toEqual([0, 0, 1, 1]);
  });
  it('full image when there is nothing usable or the crop is ~full', () => {
    expect(computeViewport([])).toEqual([0, 0, 1, 1]);
    expect(computeViewport(null)).toEqual([0, 0, 1, 1]);
    expect(computeViewport([{ kind: 'plot', poly: [] }])).toEqual([0, 0, 1, 1]);
    expect(computeViewport([plot('plot', 0.01, 0.01, 0.99, 0.99)])).toEqual([0, 0, 1, 1]);
  });
});

describe('crop helpers', () => {
  const box: Box = [0.2, 0.1, 0.6, 0.5];
  it('cropPlots maps poly and labelAt, keeps ids, and returns the same array for a full box', () => {
    const p = { id: 'a', poly: sq(0.2, 0.1, 0.6, 0.5), labelAt: [0.4, 0.3] };
    const [c] = cropPlots([p], box);
    expect(c.id).toBe('a');
    expect(c.poly[0]).toEqual([0, 0]);
    expect(c.poly[2][0]).toBeCloseTo(1);
    expect(c.labelAt![0]).toBeCloseTo(0.5);
    expect(p.poly[0]).toEqual([0.2, 0.1]);
    const arr = [p];
    expect(cropPlots(arr, [0, 0, 1, 1])).toBe(arr);
  });
  it('cropAspect is the visible crop in source pixels', () => {
    const a = cropAspect(box, 1000, 2000);
    expect(a.w).toBeCloseTo(400);
    expect(a.h).toBeCloseTo(800);
  });
  it('cropImageStyle sizes and offsets the stretched image', () => {
    const st = cropImageStyle(box, 400, 800);
    expect(st.width).toBeCloseTo(1000);
    expect(st.height).toBeCloseTo(2000);
    expect(st.left).toBeCloseTo(-200);
    expect(st.top).toBeCloseTo(-200);
  });
  it('viewportEquals compares by value', () => {
    expect(viewportEquals([0, 0, 1, 1], [0, 0, 1, 1])).toBe(true);
    expect(viewportEquals([0, 0, 1, 1], [0, 0, 1, 0.9])).toBe(false);
    expect(viewportEquals(undefined, null)).toBe(true);
    expect(viewportEquals([0, 0, 1, 1], undefined)).toBe(false);
  });
});

describe('frozenViewport', () => {
  it('keeps the box while the key is unchanged, even if the plots change', () => {
    let plots = [plot('plot', 0.2, 0.2, 0.8, 0.8)];
    const first = frozenViewport(null, 'L:0:1', () => computeViewport(plots));
    plots = [plot('plot', 0.4, 0.4, 0.5, 0.5)]; // extremal polygon deleted
    const again = frozenViewport(first, 'L:0:1', () => computeViewport(plots));
    expect(again).toBe(first);
    const next = frozenViewport(first, 'L:0:2', () => computeViewport(plots));
    expect(next.box).not.toEqual(first.box);
  });
});
