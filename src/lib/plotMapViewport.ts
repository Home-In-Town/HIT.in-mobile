// Layout viewport: crop the map to the drawing (design 8.1).
//
// Previous behaviour: PlotMapCanvas fitted the whole sheet, so the address block,
// the S.No/Plot/Area table and stamps took screen space and made plots small. The
// crop is a normalised box over the image; nothing here needs the backend.
import type { PlotKind } from '../types/plotmap';

/** [x0, y0, x1, y1], normalised 0..1 of the full image. */
export type Box = [number, number, number, number];

export const FULL_BOX: Box = [0, 0, 1, 1];

const MIN_AREA = 0.05;
const MARGIN = 0.04;
// A non-plot polygon whose bbox covers more than this share of the sheet would
// defeat the crop (an "other" region spanning the page), so it is ignored.
const MAX_NON_PLOT_COVER = 0.85;
const ROAD_REACH = 0.08;
const CROP_KINDS: PlotKind[] = ['plot', 'cp', 'road', 'open', 'other'];

type Geo = { kind: PlotKind; poly: number[][]; labelAt?: number[] };

const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

export function isValidBox(b: unknown): b is Box {
  if (!Array.isArray(b) || b.length !== 4) return false;
  if (!b.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return false;
  const box = b as Box;
  return box[2] > box[0] && box[3] > box[1] && area(box) >= MIN_AREA;
}

type Bb = [number, number, number, number];
const bbOf = (poly: number[][]): Bb | null => {
  const pts = (Array.isArray(poly) ? poly : []).filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (pts.length === 0) return null;
  let a0 = Infinity; let b0 = Infinity; let a1 = -Infinity; let b1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < a0) a0 = x; if (x > a1) a1 = x;
    if (y < b0) b0 = y; if (y > b1) b1 = y;
  }
  return [a0, b0, a1, b1];
};
const union = (u: Bb | null, b: Bb): Bb => (u ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])] : [...b] as Bb);
const touches = (a: Bb, b: Bb) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const clipTo = (b: Bb, c: Bb): Bb | null => {
  const r: Bb = [Math.max(b[0], c[0]), Math.max(b[1], c[1]), Math.min(b[2], c[2]), Math.min(b[3], c[3])];
  return r[2] > r[0] && r[3] > r[1] ? r : null;
};

/**
 * Crop box of the drawing. Order: valid backend box, else the bbox of plot + cp
 * polygons; roads/open areas count only inside that bbox grown by ROAD_REACH (a road
 * that runs to the sheet edge, like the 40' road, used to drag the box up to the
 * address block); `other` shapes count only if they touch the result so far.
 */
export function computeViewport(
  sheetPlots: ReadonlyArray<Pick<Geo, 'kind' | 'poly'>> | null | undefined,
  sheetViewport?: unknown,
  payloadViewport?: unknown,
): Box {
  if (isValidBox(sheetViewport)) return [...sheetViewport] as Box;
  if (isValidBox(payloadViewport)) return [...payloadViewport] as Box;
  const items = (sheetPlots ?? [])
    .filter((p) => p && CROP_KINDS.includes(p.kind))
    .map((p) => ({ kind: p.kind, bb: bbOf(p.poly) }))
    .filter((p): p is { kind: PlotKind; bb: Bb } => !!p.bb)
    // A non-plot polygon spanning the sheet would defeat the crop.
    .filter((p) => p.kind === 'plot' || (p.bb[2] - p.bb[0]) * (p.bb[3] - p.bb[1]) <= MAX_NON_PLOT_COVER);
  let anchor: Bb | null = null;
  for (const p of items) if (p.kind === 'plot' || p.kind === 'cp') anchor = union(anchor, p.bb);
  let u: Bb | null = anchor;
  if (anchor) {
    const rx = (anchor[2] - anchor[0]) * ROAD_REACH;
    const ry = (anchor[3] - anchor[1]) * ROAD_REACH;
    const reach: Bb = [anchor[0] - rx, anchor[1] - ry, anchor[2] + rx, anchor[3] + ry];
    for (const p of items) {
      if (p.kind !== 'road' && p.kind !== 'open') continue;
      const c = clipTo(p.bb, reach);
      if (c) u = union(u, c);
    }
    const base = u as Bb;
    for (const p of items) {
      if (p.kind !== 'other' || !touches(p.bb, base)) continue;
      const c = clipTo(p.bb, reach);
      if (c) u = union(u, c);
    }
  } else {
    // No plots or cp (odd data): fall back to everything there is.
    for (const p of items) u = union(u, p.bb);
  }
  if (!u || !(u[2] > u[0]) || !(u[3] > u[1])) return [...FULL_BOX] as Box;
  const mx = (u[2] - u[0]) * MARGIN;
  const my = (u[3] - u[1]) * MARGIN;
  const box: Box = [
    Math.max(0, u[0] - mx), Math.max(0, u[1] - my),
    Math.min(1, u[2] + mx), Math.min(1, u[3] + my),
  ];
  return area(box) >= 0.95 ? ([...FULL_BOX] as Box) : box;
}
// Drawing mask. A rectangle cannot separate the plots from the table on sheets where
// the two overlap in y (real sheet: plots reach y 0.505, the table starts at 0.425), so
// inside the crop the image is shown only near a shape polygon; the rest is painted with
// the canvas background. Dilation keeps plot borders and road labels from being cut.
export const MASK_DILATE_PLOT = 0.0125; // plot / cp, share of image width
export const MASK_DILATE_OTHER = 0.005; // road / open / other: a road ending at the table must not pull its header in
const MASK_KINDS: PlotKind[] = ['plot', 'cp', 'road', 'open', 'other'];

/** Polygons that make up the visible drawing, each with its own dilation (share of image width). */
export function maskShapes<T extends { kind: PlotKind; poly: number[][] }>(plots: ReadonlyArray<T> | null | undefined): Array<{ poly: number[][]; dilate: number }> {
  const out: Array<{ poly: number[][]; dilate: number }> = [];
  for (const p of plots ?? []) {
    if (!p || !MASK_KINDS.includes(p.kind) || !Array.isArray(p.poly) || p.poly.length < 3) continue;
    const bb = bbOf(p.poly);
    if (!bb) continue;
    if (p.kind !== 'plot' && (bb[2] - bb[0]) * (bb[3] - bb[1]) > MAX_NON_PLOT_COVER) continue;
    out.push({ poly: p.poly, dilate: p.kind === 'plot' || p.kind === 'cp' ? MASK_DILATE_PLOT : MASK_DILATE_OTHER });
  }
  return out;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax; const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** True when the normalised point (x, y) of the full image is shown by the mask (inside a polygon or within its dilation). */
export function insideMask(
  shapes: ReadonlyArray<{ poly: number[][]; dilate: number }>,
  x: number, y: number, imageW: number, imageH: number,
): boolean {
  const px = x * imageW; const py = y * imageH;
  for (const sh of shapes) {
    const pts = sh.poly.map(([a, b]) => [a * imageW, b * imageH]);
    let inside = false;
    let near = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]; const [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      near = Math.min(near, segDist(px, py, xj, yj, xi, yi));
    }
    if (inside || near <= sh.dilate * imageW) return true;
  }
  return false;
}

const isFull = (b: Box) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 1;

/** Plots re-expressed in the crop's own 0..1 space. Ids and payload data are untouched. */
export function cropPlots<T extends { poly: number[][]; labelAt?: number[] }>(plots: T[], box: Box): T[] {
  if (isFull(box)) return plots;
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  const map = ([x, y]: number[]) => [(x - box[0]) / w, (y - box[1]) / h];
  return plots.map((p) => ({
    ...p,
    poly: Array.isArray(p.poly) ? p.poly.map(map) : p.poly,
    labelAt: p.labelAt && p.labelAt.length === 2 ? map(p.labelAt) : p.labelAt,
  }));
}

/** Size of the visible crop in source pixels; the canvas fits this, not the whole sheet. */
export function cropAspect(box: Box, imageW: number, imageH: number): { w: number; h: number } {
  return { w: imageW * (box[2] - box[0]), h: imageH * (box[3] - box[1]) };
}

/** Style for the stretched <Image> so only the crop shows inside a cw x ch clip. */
export function cropImageStyle(box: Box, cw: number, ch: number) {
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  return {
    position: 'absolute' as const,
    width: cw / w,
    height: ch / h,
    left: (-box[0] / w) * cw,
    top: (-box[1] / h) * ch,
  };
}

export function viewportEquals(a?: Box | null, b?: Box | null): boolean {
  if (!a || !b) return !a && !b;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/**
 * Keeps the box computed for `key` until the key changes. Previous behaviour:
 * the box was recomputed from live plots on every render, so deleting an extremal
 * polygon changed the fit and snapped the user's zoom back.
 */
export function frozenViewport(
  prev: { key: string; box: Box } | null | undefined,
  key: string,
  compute: () => Box,
): { key: string; box: Box } {
  return prev && prev.key === key ? prev : { key, box: compute() };
}
