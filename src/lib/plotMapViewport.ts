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
const CROP_KINDS: PlotKind[] = ['plot', 'cp', 'road', 'open', 'other'];

type Geo = { kind: PlotKind; poly: number[][]; labelAt?: number[] };

const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

export function isValidBox(b: unknown): b is Box {
  if (!Array.isArray(b) || b.length !== 4) return false;
  if (!b.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return false;
  const box = b as Box;
  return box[2] > box[0] && box[3] > box[1] && area(box) >= MIN_AREA;
}

export function computeViewport(
  sheetPlots: ReadonlyArray<Pick<Geo, 'kind' | 'poly'>> | null | undefined,
  sheetViewport?: unknown,
  payloadViewport?: unknown,
): Box {
  if (isValidBox(sheetViewport)) return [...sheetViewport] as Box;
  if (isValidBox(payloadViewport)) return [...payloadViewport] as Box;

  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of sheetPlots ?? []) {
    if (!p || !CROP_KINDS.includes(p.kind) || !Array.isArray(p.poly)) continue;
    const pts = p.poly.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]));
    if (pts.length === 0) continue;
    let a0 = Infinity; let b0 = Infinity; let a1 = -Infinity; let b1 = -Infinity;
    for (const [x, y] of pts) {
      if (x < a0) a0 = x; if (x > a1) a1 = x;
      if (y < b0) b0 = y; if (y > b1) b1 = y;
    }
    if (p.kind !== 'plot' && (a1 - a0) * (b1 - b0) > MAX_NON_PLOT_COVER) continue;
    if (a0 < x0) x0 = a0; if (b0 < y0) y0 = b0;
    if (a1 > x1) x1 = a1; if (b1 > y1) y1 = b1;
  }
  if (!(x1 > x0) || !(y1 > y0)) return [...FULL_BOX] as Box;

  const mx = (x1 - x0) * MARGIN;
  const my = (y1 - y0) * MARGIN;
  const box: Box = [
    Math.max(0, x0 - mx), Math.max(0, y0 - my),
    Math.min(1, x1 + mx), Math.min(1, y1 + my),
  ];
  return area(box) >= 0.95 ? ([...FULL_BOX] as Box) : box;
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
