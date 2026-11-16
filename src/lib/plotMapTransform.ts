// Pan / zoom math for PlotMapCanvas (plan section 5.3, addendum E-5).
//
// WHY pure math in its own file: react-native-reanimated is not installed, so
// gestures run on the JS thread and the transform is pushed to a wrapper
// Animated.View via setValue. Keeping the maths free of React lets jest prove
// the three things that are easy to get wrong without a device: the point under
// the fingers stays put while pinching, a tap converts back to the right image
// coordinate, and the image can never be flung fully off screen.
//
// Geometry. The image is fitted into the viewport (contain) and centred; that
// fitted box is the wrapper, of size (cw, ch), whose top-left sits at (ox, oy)
// in viewport coordinates. RN applies `translate then scale` about the
// wrapper's own centre, so for a wrapper-local point p:
//   screen = (ox + cw/2 + tx) + scale * (p.x - cw/2)      (same for y)

export type Transform = { scale: number; tx: number; ty: number };

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
/** At least this share of the (scaled) image must stay inside the viewport. */
export const MIN_VISIBLE_FRACTION = 0.2;

export type Fit = { cw: number; ch: number; ox: number; oy: number };

export const IDENTITY: Transform = { scale: 1, tx: 0, ty: 0 };

/** Contain-fit the image into the viewport, centred. */
export function fitContent(vw: number, vh: number, imgW: number, imgH: number): Fit {
  if (!(vw > 0) || !(vh > 0) || !(imgW > 0) || !(imgH > 0)) {
    return { cw: 0, ch: 0, ox: 0, oy: 0 };
  }
  const k = Math.min(vw / imgW, vh / imgH);
  const cw = imgW * k;
  const ch = imgH * k;
  return { cw, ch, ox: (vw - cw) / 2, oy: (vh - ch) / 2 };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// One axis of the "keep 20% on screen" rule. L is the on-screen start of the
// scaled image along this axis; it may range over [minVisible - size, view - minVisible].
function clampAxis(t: number, view: number, offset: number, content: number, scale: number): number {
  const size = content * scale;
  const minVisible = Math.min(MIN_VISIBLE_FRACTION * size, view);
  const start = offset + t + content / 2 - size / 2;
  const lo = minVisible - size;
  const hi = view - minVisible;
  const clamped = clamp(start, Math.min(lo, hi), Math.max(lo, hi));
  return clamped - offset - content / 2 + size / 2;
}

export function clampTransform(t: Transform, vw: number, vh: number, fit: Fit): Transform {
  const scale = clamp(t.scale, MIN_SCALE, MAX_SCALE);
  return {
    scale,
    tx: clampAxis(t.tx, vw, fit.ox, fit.cw, scale),
    ty: clampAxis(t.ty, vh, fit.oy, fit.ch, scale),
  };
}

/**
 * Change the scale while keeping the content point under `focal` (viewport
 * coordinates) where it is. Derivation: with u = focal - wrapperCentre,
 * tx' = u - (s'/s) * (u - tx).
 */
export function zoomAt(
  t: Transform,
  focalX: number,
  focalY: number,
  nextScale: number,
  fit: Fit,
): Transform {
  const s2 = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  const ux = focalX - (fit.ox + fit.cw / 2);
  const uy = focalY - (fit.oy + fit.ch / 2);
  const r = s2 / t.scale;
  return { scale: s2, tx: ux - r * (ux - t.tx), ty: uy - r * (uy - t.ty) };
}

/** Viewport point -> normalised 0..1 image coordinate under the current transform. */
export function viewportToNormalized(
  t: Transform,
  x: number,
  y: number,
  fit: Fit,
): { x: number; y: number } {
  if (!(fit.cw > 0) || !(fit.ch > 0)) return { x: 0, y: 0 };
  const px = fit.cw / 2 + (x - fit.ox - fit.cw / 2 - t.tx) / t.scale;
  const py = fit.ch / 2 + (y - fit.oy - fit.ch / 2 - t.ty) / t.scale;
  return { x: px / fit.cw, y: py / fit.ch };
}

/** Inverse of viewportToNormalized. */
export function normalizedToViewport(
  t: Transform,
  nx: number,
  ny: number,
  fit: Fit,
): { x: number; y: number } {
  const px = nx * fit.cw;
  const py = ny * fit.ch;
  return {
    x: fit.ox + fit.cw / 2 + t.tx + t.scale * (px - fit.cw / 2),
    y: fit.oy + fit.ch / 2 + t.ty + t.scale * (py - fit.ch / 2),
  };
}

/** Transform that centres a normalised point at the given scale (search / deep link). */
export function centerOn(
  nx: number,
  ny: number,
  scale: number,
  vw: number,
  vh: number,
  fit: Fit,
): Transform {
  const s = clamp(scale, MIN_SCALE, MAX_SCALE);
  const px = nx * fit.cw;
  const py = ny * fit.ch;
  // Solve  vw/2 = ox + cw/2 + tx + s*(px - cw/2)  for tx (same for y).
  const tx = vw / 2 - fit.ox - fit.cw / 2 - s * (px - fit.cw / 2);
  const ty = vh / 2 - fit.oy - fit.ch / 2 - s * (py - fit.ch / 2);
  return clampTransform({ scale: s, tx, ty }, vw, vh, fit);
}

/**
 * Label detail level. The canvas re-renders its labels only when this number
 * changes, not on every gesture frame (addendum E-5). 0 = numbers only,
 * 1 = numbers, 2 = number + area, 3 = same, larger text budget.
 */
export const LABEL_LEVEL_STEPS = [1.5, 2.5, 4] as const;

export function labelLevel(scale: number): 0 | 1 | 2 | 3 {
  let level = 0;
  for (const step of LABEL_LEVEL_STEPS) if (scale >= step) level++;
  return level as 0 | 1 | 2 | 3;
}

/** Representative scale of a level, used to size text so it stays readable. */
export function levelScale(level: number): number {
  return level <= 0 ? 1 : LABEL_LEVEL_STEPS[Math.min(level, LABEL_LEVEL_STEPS.length) - 1];
}
