// plotLayout.ts — Mobile port of web layoutTools.mjs + plotViewer.mjs helpers.
//
// WHY THIS FILE EXISTS: The web app has these helpers in .mjs files; mobile
// needs a TypeScript port because:
//   1. The bundler (Metro + Hermes) handles TS natively, not Node ESM.
//   2. Tests use jest (node env), which can import TS directly via babel-jest.
//   3. We want cross-repo golden tests that assert identical output for the same
//      input vectors, mirrored from the web's plot-panel-fixture.json.
//
// All maths mirror web layoutTools.mjs exactly (same constants, same formulas).
// All formatting mirrors web plotViewer.mjs exactly (same guards, same locale).

import type { LayoutPlot, PublicLayout, PanelLines } from '../types/plots';

// ─── Constants ────────────────────────────────────────────────────────────────

/** Earth mean radius in metres — same value as web layoutTools.mjs */
export const R = 6371008.8;

/** Conversion factor: 1 sq m = 10.7639 sq ft */
export const SQFT_PER_SQM = 10.7639;

/**
 * The public API field that carries a plot's area (m²).
 * Internal DB model uses 'area'; PlotLayoutService.toPublicPlot renames it to
 * 'areaSqm' before serving. Mobile always reads from the public API.
 */
export const CONFIRMED_AREA_FIELD = 'areaSqm' as const;

// ─── Geo ↔ Image transforms (Phase 1 — mirrors layoutTools.mjs) ──────────────

export type GeoPoint = { lat: number; lng: number };
export type ImagePoint = { x: number; y: number };

type OverlayCorners = {
  topLeft: GeoPoint;
  topRight: GeoPoint;
  bottomRight: GeoPoint;
  bottomLeft: GeoPoint;
};

/**
 * Convert image pixel coordinates to geographic coordinates.
 * Mirrors imageToGeo() in web layoutTools.mjs.
 * Uses equirectangular approximation — valid for sub-km plots.
 */
export function imageToGeo(
  px: ImagePoint,
  imgW: number,
  imgH: number,
  transform: { center: GeoPoint; bearing: number; widthM: number; heightM: number },
): GeoPoint {
  // Translate pixel to metres relative to image centre
  const dx = ((px.x / imgW) - 0.5) * transform.widthM;
  const dy = (0.5 - (px.y / imgH)) * transform.heightM;

  // Rotate by bearing
  const rad = (transform.bearing * Math.PI) / 180;
  const ex = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ey = dx * Math.sin(rad) + dy * Math.cos(rad);

  // Convert metres offset to degrees
  const dLat = ey / R;
  const dLng = ex / (R * Math.cos((transform.center.lat * Math.PI) / 180));

  return {
    lat: transform.center.lat + (dLat * 180) / Math.PI,
    lng: transform.center.lng + (dLng * 180) / Math.PI,
  };
}

/**
 * Convert geographic coordinates to image pixel coordinates.
 * Mirrors geoToImage() in web layoutTools.mjs.
 */
export function geoToImage(
  geo: GeoPoint,
  imgW: number,
  imgH: number,
  transform: { center: GeoPoint; bearing: number; widthM: number; heightM: number },
): ImagePoint {
  const dLat = ((geo.lat - transform.center.lat) * Math.PI) / 180;
  const dLng = ((geo.lng - transform.center.lng) * Math.PI) / 180;

  const ey = dLat * R;
  const ex = dLng * R * Math.cos((transform.center.lat * Math.PI) / 180);

  // Un-rotate
  const rad = (transform.bearing * Math.PI) / 180;
  const dx = ex * Math.cos(rad) + ey * Math.sin(rad);
  const dy = -ex * Math.sin(rad) + ey * Math.cos(rad);

  return {
    x: (dx / transform.widthM + 0.5) * imgW,
    y: (0.5 - dy / transform.heightM) * imgH,
  };
}

/**
 * Compute the four geo corners of an overlay from its transform.
 * Mirrors corners() in web layoutTools.mjs.
 */
export function corners(
  transform: { center: GeoPoint; bearing: number; widthM: number; heightM: number },
): OverlayCorners {
  const rad = (transform.bearing * Math.PI) / 180;
  const hw = transform.widthM / 2;
  const hh = transform.heightM / 2;

  function offset(dx: number, dy: number): GeoPoint {
    const ex = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ey = dx * Math.sin(rad) + dy * Math.cos(rad);
    const dLat = ey / R;
    const dLng = ex / (R * Math.cos((transform.center.lat * Math.PI) / 180));
    return {
      lat: transform.center.lat + (dLat * 180) / Math.PI,
      lng: transform.center.lng + (dLng * 180) / Math.PI,
    };
  }

  return {
    topLeft: offset(-hw, hh),
    topRight: offset(hw, hh),
    bottomRight: offset(hw, -hh),
    bottomLeft: offset(-hw, -hh),
  };
}

/**
 * Convert corners to react-native-maps OverlayComponent props.
 * Returns `{ bounds: [[north, west], [south, east]], bearing }`.
 * Mirrors cornersToGroundOverlay() in web layoutTools.mjs.
 */
export function cornersToGroundOverlay(c: OverlayCorners): {
  bounds: [[number, number], [number, number]];
  bearing: number;
} {
  const lats = [c.topLeft.lat, c.topRight.lat, c.bottomRight.lat, c.bottomLeft.lat];
  const lngs = [c.topLeft.lng, c.topRight.lng, c.bottomRight.lng, c.bottomLeft.lng];
  const north = Math.max(...lats);
  const south = Math.min(...lats);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);

  // Bearing: angle from north to the top-right corner of the image
  const dLat = c.topRight.lat - c.topLeft.lat;
  const dLng = c.topRight.lng - c.topLeft.lng;
  const bearing = (Math.atan2(dLng, dLat) * 180) / Math.PI;

  return { bounds: [[north, west], [south, east]], bearing };
}

// ─── Image selection (Phase 1 — mirrors plotViewer.mjs chooseOverlayImage) ───

export type OverlayImageSet = {
  url?: string | null;
  previewUrl?: string | null;
  detailUrl?: string | null;
};

/**
 * Choose which image URL to load for the overlay at a given zoom level.
 * - Zoomed out (< 18): prefer previewUrl (smaller, loads faster).
 * - Zoomed in (>= 18): prefer detailUrl (higher resolution).
 * - Never returns image.url — that field is the original upload which may be
 *   very large; preview and detail are the processed copies.
 * - Falls back through available copies; returns null only when both are absent.
 *
 * Matches R21.7 fallback rules from the Phase 1 spec.
 */
export function chooseOverlayImage(
  image: OverlayImageSet,
  zoomLevel: number,
): string | null {
  if (zoomLevel >= 18) {
    return image.detailUrl ?? image.previewUrl ?? null;
  }
  return image.previewUrl ?? image.detailUrl ?? null;
}

// ─── Share URL (Phase 1) ──────────────────────────────────────────────────────

/**
 * Build the public shareable URL for a plot layout.
 * Mirrors plotPageUrl() in web plotViewer.mjs.
 */
export function plotLayoutUrl(slug: string): string {
  return 'https://homeintown.in/plots/' + encodeURIComponent(slug);
}

// ─── Status labels + colours (mirrors layoutTools.mjs PLOT_STATUS_LABELS / COLORS) ─

export const PLOT_STATUS_LABELS: Record<string, string> = {
  available: 'Available',
  booked: 'Booked',
  sold: 'Sold',
  'on-hold': 'On Hold',
};

export const PLOT_STATUS_COLORS: Record<string, { fill: string; stroke: string }> = {
  available: { fill: '#22c55e', stroke: '#16a34a' },
  booked: { fill: '#ef4444', stroke: '#dc2626' },
  // Sold used to share booked's red, so the editor legend/fills could not tell the two
  // apart. Slate matches unitColors.sold and stays clear of the brand green chrome.
  sold: { fill: '#64748b', stroke: '#475569' },
  'on-hold': { fill: '#f59e0b', stroke: '#d97706' },
};

// ─── Area + price formatters (Phase 2 — mirrors plotViewer.mjs) ───────────────

/**
 * Format area in square feet.
 * Returns null for 0, negative, null, undefined, or values so small that they
 * produce "0.xx sq ft" (< 1 sq m ≈ 10.76 sq ft, well below any real plot).
 * The '0 sq ft' guard (R19.5) is a substring check; "0.97 sq ft" would match,
 * so we reject anything that would produce a string starting with "0.".
 */
export function formatAreaSqFt(areaSqm: number | null | undefined): string | null {
  if (!areaSqm || areaSqm < 1) return null;
  return (areaSqm * SQFT_PER_SQM).toFixed(2) + ' sq ft';
}

/**
 * Format area in square metres.
 * Returns null for 0, negative, null, undefined, or values < 1 sq m.
 */
export function formatAreaSqM(areaSqm: number | null | undefined): string | null {
  if (!areaSqm || areaSqm < 1) return null;
  return areaSqm.toFixed(2) + ' m²';
}

/**
 * Format the price line for a plot based on the layout's pricing mode.
 *
 * Finding 4 fix (design review): `areaSqft` MUST be derived inside this function
 * from `plot[CONFIRMED_AREA_FIELD]`. Previous spec omitted this derivation, which
 * would have left `areaSqft` undefined and produced a NaN price.
 */
export function formatPriceLine(plot: LayoutPlot, layout: PublicLayout): string | null {
  // Derive sq ft from the confirmed API field — guards against NaN via ?? 0
  const areaSqft = (plot[CONFIRMED_AREA_FIELD] ?? 0) * SQFT_PER_SQM;
  const priceMode = layout.priceMode ?? 'hidden';

  if (priceMode === 'per-plot' && plot.price && plot.price > 0) {
    return '\u20b9 ' + plot.price.toLocaleString('en-IN');
  }
  if (
    priceMode === 'per-sqft' &&
    (layout.pricePerSqFt ?? 0) > 0 &&
    areaSqft >= 1  // matches formatAreaSqFt threshold (areaSqm >= 1 → areaSqft >= 10.76)
  ) {
    const total = (layout.pricePerSqFt as number) * areaSqft;
    return '\u20b9 ' + total.toLocaleString('en-IN') + ' (indicative)';
  }
  return null;
}

/**
 * Build the WhatsApp enquiry text for a plot.
 * Identical to formatWhatsAppText() in web plotViewer.mjs.
 * Always starts with 'Namaste, ' (R19.8 / D8).
 */
export function formatWhatsAppText(projectName: string, plotNumber: string): string {
  return (
    'Namaste, mujhe ' +
    projectName +
    ' ka Plot ' +
    plotNumber +
    ' ke baare me jaankari chahiye.'
  );
}

/**
 * Assemble all panel display lines for a plot.
 * Returns null for any missing / zero / invalid field so the UI never renders
 * '0 sq ft', 'undefined', 'null', or 'NaN' (R19.5).
 */
export function formatPanelLines(plot: LayoutPlot, layout: PublicLayout): PanelLines {
  return {
    number: plot.plotNumber || null,
    status: PLOT_STATUS_LABELS[plot.status] ?? null,
    facing: plot.facing ?? null,
    areaSqFt: formatAreaSqFt(plot.areaSqm),
    areaSqM: formatAreaSqM(plot.areaSqm),
    priceLine: formatPriceLine(plot, layout),
    unitCorner: plot.unit?.corner ?? null,
    unitDimensions: plot.unit?.dimensions ?? null,
    whatsapp: layout.cta?.whatsappNumber
      ? formatWhatsAppText(layout.projectName, plot.plotNumber)
      : null,
  };
}

// ─── Plot number normalisation (mirrors layoutTools.mjs normalisePlotNumber) ──

/**
 * Normalise a raw plot number string.
 * - Trims whitespace, uppercases, strips all chars outside [A-Z0-9/-].
 * - Empty string → returns '' (clears the plot number, allowed).
 * - 1–20 chars → returns the normalised string.
 * - > 20 chars → returns null (caller keeps previous value).
 * - null/undefined → returns null.
 *
 * "none" maps to '' (absence of a number) in the same way the web layoutTools.mjs
 * allows empty. The 20-char cap prevents garbage data from reaching the DB.
 */
export function normalisePlotNumber(raw: string): string | null {
  if (raw == null) return null;
  const upper = raw.trim().toUpperCase().replace(/[^A-Z0-9\/-]/g, '');
  if (upper.length === 0) return '';
  if (upper.length > 20) return null;
  return upper;
}

// ─── Plot search (Phase 2 — mirrors plotViewer.mjs searchPlots) ───────────────

/**
 * Filter plots by a search query.
 *
 * Finding 8 fix (design review): guard on the NORMALISED query, not on the raw
 * query string. A query of '   ' normalises to '' and returns []. An all-symbol
 * query like '!!!' normalises to '' and returns [].
 *
 * Returns [] when query is empty or normalises to empty/null — no highlight shown.
 * Returns [] when no plots match — 'No plot found' shown by the UI.
 */
export function searchPlots(plots: LayoutPlot[], query: string): LayoutPlot[] {
  const q = normalisePlotNumber((query ?? '').trim());
  if (!q) return [];
  return plots.filter((p) => {
    const pn = normalisePlotNumber(p.plotNumber ?? '');
    return pn && pn.startsWith(q);
  });
}
