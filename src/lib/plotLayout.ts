// Pure helpers behind the plot-layout viewer (app/(dashboard)/plot-layout.tsx).
//
// WHY a separate file: the same maths ships twice — here (jest) and as
// homeintown.ai's src/lib/plotGeometry.mjs (node --test). Both keep the SAME
// function names, the SAME behaviour and the SAME fixture (RECT_16x9 below),
// so a plot shows one area / one side length on the phone and on the web.
// Keep this file free of React / react-native imports and of npm deps; the
// only import is the haversine the Project tab's measure tool already uses, so
// the two map features agree on distances.
//
// Before this feature the app had no plot geometry at all: the web Layout
// Editor computed `area` with google.maps.geometry and AI-generated plots were
// saved with NO area, so a client cannot rely on the stored value and must be
// able to compute it from the path.

import { haversineMeters } from './mapLayers';
// Pure, dependency-free placeholder filter ('undefined' / 'null' / 'NaN' → '')
// shared with the listing cards; used only by the detail-sheet view model.
import { priceOrEmpty } from './displayText';

export interface LatLngLit { lat: number; lng: number }

export type PlotStatus = 'available' | 'booked' | 'sold' | 'on-hold';
export const PLOT_STATUSES: PlotStatus[] = ['available', 'booked', 'sold', 'on-hold'];

// Same radius as mapLayers.haversineMeters, so area and sides use one sphere.
const EARTH_RADIUS_M = 6371008.8;
const SQFT_PER_SQM = 10.7639104;
const toRad = (d: number) => (d * Math.PI) / 180;

/**
 * Shared fixture (identical in plotGeometry.test.mjs on the web).
 * 16 m east-west x 9 m north-south rectangle in Nagpur, R = 6371008.8 m.
 * Expected: sides ≈ [16, 9, 16, 9] (±0.05 m), areaSqm ≈ 144 (±0.5),
 * areaSqFt ≈ 1550 (±5), centroid ≈ {lat: 21.14584047, lng: 79.08827714}.
 */
export const RECT_16x9: LatLngLit[] = [
  { lat: 21.1458, lng: 79.0882 },
  { lat: 21.1458, lng: 79.08835428 },
  { lat: 21.14588094, lng: 79.08835428 },
  { lat: 21.14588094, lng: 79.0882 },
];

const isPoint = (p: any): p is LatLngLit =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// The ring without a repeated closing vertex: counting it would add a
// zero-length "side". The editor saves open rings; imports may not.
function openRing(path: LatLngLit[] | null | undefined): LatLngLit[] {
  const pts = (path || []).filter(isPoint);
  if (pts.length > 1) {
    const a = pts[0];
    const z = pts[pts.length - 1];
    if (a.lat === z.lat && a.lng === z.lng) return pts.slice(0, -1);
  }
  return pts;
}
/**
 * Polygon centroid, area-weighted so an L-shaped plot's label lands inside the
 * plot rather than at the vertex average. Degenerate rings (< 3 points or zero
 * area) fall back to the vertex mean. null for an empty path.
 */
export function centroid(path: LatLngLit[] | null | undefined): LatLngLit | null {
  const pts = openRing(path);
  if (!pts.length) return null;
  const mean = {
    lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
    lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length,
  };
  if (pts.length < 3) return mean;
  // Shoelace in degree space: the lng scale factor cancels in the ratio, and
  // plots are tens of metres, so curvature does not matter.
  let a = 0, cx = 0, cy = 0;
  const lat0 = pts[0].lat;
  const lng0 = pts[0].lng;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const x1 = p.lng - lng0, y1 = p.lat - lat0;
    const x2 = q.lng - lng0, y2 = q.lat - lat0;
    const cross = x1 * y2 - x2 * y1;
    a += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(a) < 1e-18) return mean;
  return { lat: lat0 + cy / (3 * a), lng: lng0 + cx / (3 * a) };
}

/** Length of every side of the CLOSED ring, in metres (haversine). */
export function sideLengthsM(path: LatLngLit[] | null | undefined): number[] {
  const pts = openRing(path);
  if (pts.length < 2) return [];
  // A 2-point "ring" is one segment; closing it would only repeat it.
  const n = pts.length === 2 ? 1 : pts.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push(haversineMeters([
      { latitude: a.lat, longitude: a.lng },
      { latitude: b.lat, longitude: b.lng },
    ]));
  }
  return out;
}
/**
 * Area in m²: local projection around the ring's mean latitude (x scaled by
 * cos(lat), so it is equal-area at plot scale) + shoelace. 0 below 3 points.
 */
export function areaSqm(path: LatLngLit[] | null | undefined): number {
  const pts = openRing(path);
  if (pts.length < 3) return 0;
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const lng0 = pts[0].lng;
  const k = Math.cos(toRad(lat0));
  const xy = pts.map(p => ({
    x: EARTH_RADIUS_M * toRad(p.lng - lng0) * k,
    y: EARTH_RADIUS_M * toRad(p.lat - lat0),
  }));
  let s = 0;
  for (let i = 0; i < xy.length; i++) {
    const p = xy[i];
    const q = xy[(i + 1) % xy.length];
    s += p.x * q.y - q.x * p.y;
  }
  return Math.abs(s) / 2;
}

export function sqmToSqft(m2: number): number {
  return m2 * SQFT_PER_SQM;
}

/** [0, 360). NaN/Infinity → 0, same as the server's rotation normalisation. */
export function normalizeBearing(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

export interface OverlayInput {
  center: LatLngLit;
  widthM: number;
  heightM: number;
  rotationDeg?: number | null;
}

export interface OverlayGeometry {
  /** NW, NE, SE, SW of the ROTATED image, clockwise from north. */
  corners: LatLngLit[];
  /** The UNROTATED footprint; a ground overlay is placed here and turned by `bearing`. */
  bounds: { south: number; west: number; north: number; east: number };
  bearing: number;
}
/**
 * Rotated layout-image rectangle. react-native-maps' Android Overlay (a Google
 * Maps GroundOverlay underneath: MapOverlay.java positionFromBounds + bearing)
 * takes the UNROTATED bounds and rotates around the centre, so `bounds` is NOT
 * the bbox of the rotated corners — it is the image's footprint before
 * rotation. `corners` is for clients that position the image themselves (web).
 */
export function overlayGeometry(o: OverlayInput): OverlayGeometry {
  const bearing = normalizeBearing(Number(o.rotationDeg) || 0);
  const halfW = Math.max(0, Number(o.widthM) || 0) / 2;
  const halfH = Math.max(0, Number(o.heightM) || 0) / 2;
  const lat = o.center.lat;
  const lng = o.center.lng;
  const mPerDegLat = (Math.PI / 180) * EARTH_RADIUS_M;
  const mPerDegLng = mPerDegLat * Math.cos(toRad(lat));
  const dLat = (m: number) => m / mPerDegLat;
  const dLng = (m: number) => (mPerDegLng ? m / mPerDegLng : 0);
  const t = toRad(bearing);
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  // (dx east, dy north) turned CLOCKWISE by the bearing: north (0,1) at 90° → east.
  const at = (dx: number, dy: number): LatLngLit => {
    const x = dx * cos + dy * sin;
    const y = -dx * sin + dy * cos;
    return { lat: lat + dLat(y), lng: lng + dLng(x) };
  };
  return {
    corners: [at(-halfW, halfH), at(halfW, halfH), at(halfW, -halfH), at(-halfW, -halfH)],
    bounds: {
      south: lat - dLat(halfH),
      north: lat + dLat(halfH),
      west: lng - dLng(halfW),
      east: lng + dLng(halfW),
    },
    bearing,
  };
}

// ── Shared Overlay_Transform (design 7.3) ────────────────────────────────
//
// The SAME maths as HIT_Backend/services/overlayTransform.js and the
// HIT_Frontend layoutTools.mjs port, pinned by one golden fixture
// (src/lib/__tests__/fixtures/*.json, R23.9). Written here so the mobile
// viewer places a layout corner within ~1e-9° of the web editor. The operand
// order matches the backend bit-for-bit (the overlayGeometry above already
// uses the same model, so stored overlays keep their position, R23.3); keep
// them identical. imageToGeo/geoToImage/solveTwoPoint are not used by the
// Phase 1 viewer itself, but they are the shared contract the golden test
// asserts, and 15.3 ships them so a later task does not re-derive the maths.

// Metres per degree of latitude — same expression order as the backend so the
// double is bit-identical.
const M_PER_DEG_LAT = (Math.PI / 180) * EARTH_RADIUS_M;
// R6.3 refusal limits (shared with the backend solver).
const MIN_IMAGE_SEPARATION_PX = 20;
const MIN_GEO_SEPARATION_M = 2;
const OVERLAY_MIN_M = 1;
const OVERLAY_MAX_M = 5000;
const MAX_RECENTRE_PASSES = 5;
const RECENTRE_TOLERANCE_M = 1e-6;

const toDeg = (r: number): number => (r * 180) / Math.PI;
const isFiniteNumber = (v: any): v is number => typeof v === 'number' && Number.isFinite(v);

export interface Transform {
  center: LatLngLit;
  widthM: number;
  heightM: number;
  rotationDeg?: number | null;
}
export interface ImageSize { width: number; height: number }
export interface Point { x: number; y: number }

function mPerDegLng(lat: number): number {
  return M_PER_DEG_LAT * Math.cos(toRad(lat));
}

/** Geo point → plane metres around centre `c` (x east, y north). */
export function toPlane(c: LatLngLit, p: LatLngLit): Point {
  return {
    x: (p.lng - c.lng) * mPerDegLng(c.lat),
    y: (p.lat - c.lat) * M_PER_DEG_LAT,
  };
}

/** Plane metres around centre `c` → geo. Inverse of toPlane; guards a pole. */
export function fromPlane(c: LatLngLit, q: Point): LatLngLit {
  const mLng = mPerDegLng(c.lat);
  return {
    lat: c.lat + q.y / M_PER_DEG_LAT,
    lng: c.lng + (mLng ? q.x / mLng : 0),
  };
}

// Overlay-local metres (a right of centre, b up of centre, before rotation)
// → geo. Clockwise rotation by the bearing, same operand order as the backend.
function localToGeo(transform: Transform, a: number, b: number): LatLngLit {
  const t = toRad(normalizeBearing(Number(transform.rotationDeg) || 0));
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const x = a * cos + b * sin;
  const y = -a * sin + b * cos;
  return fromPlane(transform.center, { x, y });
}

/** Image_Space pixel → geo point (origin top-left, y down). */
export function imageToGeo(transform: Transform, imageSize: ImageSize, pt: Point): LatLngLit {
  const a = (pt.x / imageSize.width - 0.5) * transform.widthM;
  const b = (0.5 - pt.y / imageSize.height) * transform.heightM;
  return localToGeo(transform, a, b);
}

/** Geo point → Image_Space pixel. Exact algebraic inverse of imageToGeo. */
export function geoToImage(transform: Transform, imageSize: ImageSize, p: LatLngLit): Point {
  const { x, y } = toPlane(transform.center, p);
  const t = toRad(normalizeBearing(Number(transform.rotationDeg) || 0));
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const a = x * cos - y * sin;
  const b = x * sin + y * cos;
  return {
    x: (a / transform.widthM + 0.5) * imageSize.width,
    y: (0.5 - b / transform.heightM) * imageSize.height,
  };
}

/** The 4 corners NW, NE, SE, SW (image TL, TR, BR, BL). Depend only on size. */
export function corners(transform: Transform): LatLngLit[] {
  const halfW = Math.max(0, Number(transform.widthM) || 0) / 2;
  const halfH = Math.max(0, Number(transform.heightM) || 0) / 2;
  return [
    localToGeo(transform, -halfW, halfH),
    localToGeo(transform, halfW, halfH),
    localToGeo(transform, halfW, -halfH),
    localToGeo(transform, -halfW, -halfH),
  ];
}

/** Great-circle distance in metres, same earth radius as the plane. */
export function haversineM(g1: LatLngLit, g2: LatLngLit): number {
  const dLat = toRad(g2.lat - g1.lat);
  const dLng = toRad(g2.lng - g1.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(g1.lat)) * Math.cos(toRad(g2.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Minimal complex arithmetic on { re, im } — same as the backend solver.
interface Complex { re: number; im: number }
const cSub = (p: Complex, q: Complex): Complex => ({ re: p.re - q.re, im: p.im - q.im });
const cAdd = (p: Complex, q: Complex): Complex => ({ re: p.re + q.re, im: p.im + q.im });
const cMul = (p: Complex, q: Complex): Complex => ({ re: p.re * q.re - p.im * q.im, im: p.re * q.im + p.im * q.re });
const cDiv = (p: Complex, q: Complex): Complex => {
  const d = q.re * q.re + q.im * q.im;
  return { re: (p.re * q.re + p.im * q.im) / d, im: (p.im * q.re - p.re * q.im) / d };
};

export type TwoPointCheck = 'INVALID_INPUT' | 'IMAGE_POINTS_TOO_CLOSE' | 'GEO_POINTS_TOO_CLOSE' | 'SIZE_OUT_OF_RANGE';
export interface TwoPointInput { image: Point; geo: LatLngLit }
export type TwoPointResult =
  | { ok: true; transform: { center: LatLngLit; widthM: number; heightM: number; rotationDeg: number } }
  | { ok: false; check: TwoPointCheck; message: string };

const refuse = (check: TwoPointCheck, message: string): TwoPointResult => ({ ok: false, check, message });
const isPointXY = (p: any): p is Point => !!p && isFiniteNumber(p.x) && isFiniteNumber(p.y);
const isGeo = (g: any): g is LatLngLit =>
  !!g && isFiniteNumber(g.lat) && isFiniteNumber(g.lng) && g.lat >= -90 && g.lat <= 90;

/**
 * Two-point alignment (R6.2): the similarity transform (no reflection) mapping
 * both image points onto both geo points. Byte-for-byte the backend solver.
 */
export function solveTwoPoint(imageSize: ImageSize, p1: TwoPointInput, p2: TwoPointInput): TwoPointResult {
  if (!imageSize || !(imageSize.width > 0) || !(imageSize.height > 0)
    || !isFiniteNumber(imageSize.width) || !isFiniteNumber(imageSize.height)
    || !p1 || !p2 || !isPointXY(p1.image) || !isPointXY(p2.image) || !isGeo(p1.geo) || !isGeo(p2.geo)) {
    return refuse('INVALID_INPUT', 'Image size and both control points must be finite numbers');
  }

  const W = imageSize.width;
  const H = imageSize.height;
  const g1 = p1.geo;
  const g2 = p2.geo;

  const imageSep = Math.hypot(p2.image.x - p1.image.x, p2.image.y - p1.image.y);
  if (imageSep < MIN_IMAGE_SEPARATION_PX) {
    return refuse('IMAGE_POINTS_TOO_CLOSE',
      `The two image points must be at least ${MIN_IMAGE_SEPARATION_PX} px apart`);
  }
  if (haversineM(g1, g2) < MIN_GEO_SEPARATION_M) {
    return refuse('GEO_POINTS_TOO_CLOSE',
      `The two map points must be at least ${MIN_GEO_SEPARATION_M} m apart`);
  }

  const P1: Complex = { re: p1.image.x, im: -p1.image.y };
  const P2: Complex = { re: p2.image.x, im: -p2.image.y };
  const C: Complex = { re: W / 2, im: -H / 2 };
  const dP = cSub(P2, P1);

  let c: LatLngLit = { lat: (g1.lat + g2.lat) / 2, lng: (g1.lng + g2.lng) / 2 };
  let z: Complex = { re: 0, im: 0 };
  for (let pass = 0; pass < MAX_RECENTRE_PASSES; pass += 1) {
    const q1 = toPlane(c, g1);
    const q2 = toPlane(c, g2);
    const Q1: Complex = { re: q1.x, im: q1.y };
    const Q2: Complex = { re: q2.x, im: q2.y };
    z = cDiv(cSub(Q2, Q1), dP);
    const t = cSub(Q1, cMul(z, P1));
    const Qc = cAdd(cMul(z, C), t);
    if (Math.hypot(Qc.re, Qc.im) < RECENTRE_TOLERANCE_M) break;
    c = fromPlane(c, { x: Qc.re, y: Qc.im });
  }

  const s = Math.hypot(z.re, z.im);
  const widthM = s * W;
  const heightM = s * H;
  if (!(widthM >= OVERLAY_MIN_M && widthM <= OVERLAY_MAX_M
    && heightM >= OVERLAY_MIN_M && heightM <= OVERLAY_MAX_M)) {
    return refuse('SIZE_OUT_OF_RANGE',
      `The computed overlay size must be between ${OVERLAY_MIN_M} and ${OVERLAY_MAX_M} m`);
  }

  let rotationDeg = normalizeBearing(-toDeg(Math.atan2(z.im, z.re)));
  if (rotationDeg >= 360 || rotationDeg === 0) rotationDeg = 0;

  return { ok: true, transform: { center: c, widthM, heightM, rotationDeg } };
}

export interface GroundOverlayPlacement {
  center: LatLngLit;
  /** UNROTATED footprint; react-native-maps Overlay places here and turns by `bearing`. */
  bounds: { south: number; west: number; north: number; east: number };
  bearing: number;
}

/**
 * Reconstruct a react-native-maps <Overlay> placement from the 4 server corners
 * (design 7.4). The server's `corners` are NW, NE, SE, SW; this recovers the
 * centre, the unrotated width/height in metres and the clockwise bearing so the
 * Android GroundOverlay (positionFromBounds + setBearing) lands within the 2 m
 * tolerance (R9.6). Returns null when the corners are missing/degenerate.
 *
 * WHY from corners and not from the stored transform: the public layout gives
 * corners as the one shared geometry; deriving the placement from them keeps
 * the mobile viewer pinned to the same four points the web editor shows.
 */
export function cornersToGroundOverlay(cs: LatLngLit[] | null | undefined): GroundOverlayPlacement | null {
  const pts = (cs || []).filter(isPoint);
  if (pts.length !== 4) return null;
  const [nw, ne, , sw] = pts;
  // Centre is the midpoint of the NW–SE diagonal (design 7.4: center = midpoint(NW, SE)).
  const center: LatLngLit = { lat: (nw.lat + pts[2].lat) / 2, lng: (nw.lng + pts[2].lng) / 2 };
  const qNW = toPlane(center, nw);
  const qNE = toPlane(center, ne);
  const qSW = toPlane(center, sw);
  const widthM = Math.hypot(qNE.x - qNW.x, qNE.y - qNW.y);
  const heightM = Math.hypot(qSW.x - qNW.x, qSW.y - qNW.y);
  if (!(widthM > 0) || !(heightM > 0)) return null;
  // Clockwise bearing of the top edge (NW→NE), same normalisation as the server.
  const bearing = normalizeBearing(-toDeg(Math.atan2(qNE.y - qNW.y, qNE.x - qNW.x)));
  const mLat = M_PER_DEG_LAT;
  const mLng = mPerDegLng(center.lat);
  const dLat = (heightM / 2) / mLat;
  const dLng = mLng ? (widthM / 2) / mLng : 0;
  return {
    center,
    bounds: {
      south: center.lat - dLat,
      north: center.lat + dLat,
      west: center.lng - dLng,
      east: center.lng + dLng,
    },
    bearing,
  };
}

/**
 * Plot-number search: trimmed, case-insensitive, exact matches first then
 * prefix matches. Returns EVERY match — the editor numbers plots `count + 1`,
 * so duplicate numbers exist in live layouts and hiding one hides a plot.
 */
export function searchPlots<T extends { plotNumber?: string | number | null }>(plots: T[], q: string): T[] {
  const needle = String(q ?? '').trim().toLowerCase();
  if (!needle) return [];
  const exact: T[] = [];
  const prefix: T[] = [];
  for (const p of plots || []) {
    const n = String(p?.plotNumber ?? '').trim().toLowerCase();
    if (!n) continue;
    if (n === needle) exact.push(p);
    else if (n.startsWith(needle)) prefix.push(p);
  }
  return [...exact, ...prefix];
}
/**
 * Viewer palette. Deliberately NOT theme.unitColors: that is the unit grid's
 * (booked orange, sold slate) and changing it would repaint every grid. The
 * plot map follows the boss's reference instead.
 */
export const PLOT_STATUS_COLORS: Record<PlotStatus, string> = {
  available: '#22c55e',
  booked: '#ef4444',
  sold: '#ef4444',
  'on-hold': '#eab308',
};
export const PLOT_OFF_FILL = '#E8D9B5';
export const PLOT_OFF_STROKE = '#8B7355';

export function normalizePlotStatus(s: unknown): PlotStatus {
  return (PLOT_STATUSES as string[]).includes(String(s)) ? (s as PlotStatus) : 'available';
}

/** Status ON → status colour; OFF → beige "paper plan". Unknown status reads as available. */
export function plotStatusColor(status: unknown, statusOn: boolean): { fill: string; stroke: string } {
  if (!statusOn) return { fill: PLOT_OFF_FILL, stroke: PLOT_OFF_STROKE };
  const c = PLOT_STATUS_COLORS[normalizePlotStatus(status)];
  return { fill: c, stroke: c };
}

/** '#22c55e', 0.5 → 'rgba(34,197,94,0.5)'. Fills on satellite must be see-through. */
export function hexWithAlpha(hex: string, alpha: number): string {
  const h = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return hex;
  const n = parseInt(h, 16);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** "Plot 12, Green Valley" — prefilled Enquire / WhatsApp text. */
export function plotSummaryText(plot: { plotNumber?: string | number | null }, projectName?: string | null): string {
  const n = String(plot?.plotNumber ?? '').trim() || '?';
  const name = String(projectName || '').trim();
  return name ? `Plot ${n}, ${name}` : `Plot ${n}`;
}

/**
 * Directions intent: PropertyMap.handleNavigateToProperty's three-way pattern,
 * with the platform injected so it is testable. Open `url`; on failure open
 * `fallback` (web), exactly as PropertyMap does.
 */
export function directionsUrl(lat: number, lng: number, os: string): { url: string; fallback: string } {
  const fallback = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  if (os === 'android') return { url: `google.navigation:q=${lat},${lng}`, fallback };
  if (os === 'ios') return { url: `maps://app?daddr=${lat},${lng}`, fallback };
  return { url: fallback, fallback };
}

// Plot numbers only when zoomed in this far (~400 m of map height). Further
// out, hundreds of labels overlap into a smear and each one is a native view.
export const PLOT_LABEL_MAX_LAT_DELTA = 0.004;
// Road / open-space names are few, so they survive a little further out.
export const AREA_LABEL_MAX_LAT_DELTA = 0.01;

export function isLabelZoom(latDelta: number): boolean {
  return Number.isFinite(latDelta) && latDelta <= PLOT_LABEL_MAX_LAT_DELTA;
}
export function isAreaLabelZoom(latDelta: number): boolean {
  return Number.isFinite(latDelta) && latDelta <= AREA_LABEL_MAX_LAT_DELTA;
}
// ── Public layout contract: GET /api/public/projects/:slug/layout ─────────

export interface LayoutCounts { available: number; booked: number; sold: number; onHold: number; total: number }

export interface LayoutPlot {
  id: string;
  plotNumber: string;
  path: LatLngLit[];
  status: PlotStatus;
  areaSqm: number | null;
  facing: string | null;
  label: string | null;
}

export interface LayoutOverlay {
  imageUrl: string;
  // Reduced copies (R21.2). previewUrl ≤ 2048 px, detailUrl ≤ 4096 px. Both
  // null for a legacy overlay saved before this feature; the viewer then falls
  // back to imageUrl once (R21.7). imageSize is the full Layout_Image's pixel
  // size, used by the zoom test that decides when to swap to detailUrl (D10).
  previewUrl: string | null;
  detailUrl: string | null;
  imageSize: ImageSize | null;
  center: LatLngLit;
  widthM: number;
  heightM: number;
  rotationDeg: number;
  opacity: number;
  // The 4 server corners NW, NE, SE, SW, when present. The viewer places the
  // Android GroundOverlay from these via cornersToGroundOverlay; when absent it
  // falls back to overlayGeometry on center/size/rotation.
  corners: LatLngLit[] | null;
}

export interface PublicLayout {
  id: string;
  slug: string;
  projectName: string;
  city: string;
  location: string;
  lat: number | null;
  lng: number | null;
  cta: { buttonText: string | null; whatsappNumber: string | null; callNumber: string | null };
  media: { coverImage: string | null; galleryImages: string[]; brochurePdf: string | null; videos: string[] };
  landmarks: { name: string; type: string | null; lat: number; lng: number }[];
  overlay: LayoutOverlay | null;
  plots: LayoutPlot[];
  roads: { id: string; geometryType: 'polygon' | 'polyline'; path: LatLngLit[]; roadName: string | null; roadType: string | null }[];
  openSpaces: { id: string; path: LatLngLit[]; label: string | null; category: string | null }[];
  boundary: { id: string; path: LatLngLit[] }[];
  counts: LayoutCounts;
}

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const strOrNull = (v: any): string | null => (typeof v === 'string' && v.trim() ? v : null);
const numOrNull = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pathOf = (v: any): LatLngLit[] =>
  (Array.isArray(v) ? v.filter(isPoint).map((p: LatLngLit) => ({ lat: p.lat, lng: p.lng })) : []);
// Media entries may arrive as bare URLs or as {url}; keep only the string.
const urlOf = (v: any): string | null => strOrNull(typeof v === 'string' ? v : v?.url);
const urlList = (v: any): string[] =>
  (Array.isArray(v) ? v.map(urlOf).filter((u): u is string => !!u) : []);

export function countPlots(plots: { status: unknown }[]): LayoutCounts {
  const c: LayoutCounts = { available: 0, booked: 0, sold: 0, onHold: 0, total: 0 };
  for (const p of plots || []) {
    c.total += 1;
    const s = normalizePlotStatus(p?.status);
    if (s === 'booked') c.booked += 1;
    else if (s === 'sold') c.sold += 1;
    else if (s === 'on-hold') c.onHold += 1;
    else c.available += 1;
  }
  return c;
}
/**
 * Fills the contract's defaults so the screen never null-checks. Shapes with
 * fewer than 3 valid vertices are dropped (nothing to draw or tap; roads keep
 * 2 for a legacy polyline). `counts` is recomputed from the kept plots when the
 * server sent none.
 */
export function normalizePublicLayout(raw: any): PublicLayout {
  const r = raw || {};
  const plots: LayoutPlot[] = (Array.isArray(r.plots) ? r.plots : [])
    .map((p: any): LayoutPlot => {
      const area = numOrNull(p?.areaSqm);
      return {
        id: str(p?.id),
        plotNumber: str(p?.plotNumber).trim(),
        path: pathOf(p?.path),
        status: normalizePlotStatus(p?.status),
        areaSqm: area !== null && area > 0 ? area : null,
        facing: strOrNull(p?.facing),
        label: strOrNull(p?.label),
      };
    })
    .filter((p: LayoutPlot) => !!p.id && p.path.length >= 3);

  const ov = r.overlay;
  const overlayUrl = urlOf(ov?.image);
  const imgSize = ov && ov.imageSize && Number(ov.imageSize.width) > 0 && Number(ov.imageSize.height) > 0
    ? { width: Number(ov.imageSize.width), height: Number(ov.imageSize.height) }
    : null;
  const ovCorners = Array.isArray(ov?.corners) && ov.corners.filter(isPoint).length === 4
    ? ov.corners.map((p: LatLngLit) => ({ lat: p.lat, lng: p.lng }))
    : null;
  const overlay: LayoutOverlay | null =
    ov && overlayUrl && isPoint(ov.center) && Number(ov.widthM) > 0 && Number(ov.heightM) > 0
      ? {
          imageUrl: overlayUrl,
          previewUrl: strOrNull(ov.previewUrl),
          detailUrl: strOrNull(ov.detailUrl),
          imageSize: imgSize,
          center: { lat: ov.center.lat, lng: ov.center.lng },
          widthM: Number(ov.widthM),
          heightM: Number(ov.heightM),
          rotationDeg: normalizeBearing(Number(ov.rotationDeg) || 0),
          opacity: Number.isFinite(ov.opacity) ? Math.min(1, Math.max(0, ov.opacity)) : 0.85,
          corners: ovCorners,
        }
      : null;

  const sc = r.counts;
  const counts: LayoutCounts = sc && Number.isFinite(sc.total)
    ? {
        available: Number(sc.available) || 0, booked: Number(sc.booked) || 0,
        sold: Number(sc.sold) || 0, onHold: Number(sc.onHold) || 0, total: Number(sc.total) || 0,
      }
    : countPlots(plots);

  return {
    id: str(r.id),
    slug: str(r.slug),
    projectName: str(r.projectName),
    city: str(r.city),
    location: str(r.location),
    lat: numOrNull(r.lat),
    lng: numOrNull(r.lng),
    cta: {
      buttonText: strOrNull(r.cta?.buttonText),
      whatsappNumber: strOrNull(r.cta?.whatsappNumber),
      callNumber: strOrNull(r.cta?.callNumber),
    },
    media: {
      coverImage: urlOf(r.media?.coverImage),
      galleryImages: urlList(r.media?.galleryImages),
      brochurePdf: urlOf(r.media?.brochurePdf),
      videos: urlList(r.media?.videos),
    },
    landmarks: (Array.isArray(r.landmarks) ? r.landmarks : [])
      .filter(isPoint)
      .map((l: any) => ({ name: str(l.name), type: strOrNull(l.type), lat: l.lat, lng: l.lng })),
    overlay,
    plots,
    roads: (Array.isArray(r.roads) ? r.roads : [])
      .map((x: any) => ({
        id: str(x?.id),
        geometryType: x?.geometryType === 'polyline' ? 'polyline' as const : 'polygon' as const,
        path: pathOf(x?.path),
        roadName: strOrNull(x?.roadName),
        roadType: strOrNull(x?.roadType),
      }))
      .filter((x: any) => x.path.length >= (x.geometryType === 'polyline' ? 2 : 3)),
    openSpaces: (Array.isArray(r.openSpaces) ? r.openSpaces : [])
      .map((x: any) => ({ id: str(x?.id), path: pathOf(x?.path), label: strOrNull(x?.label), category: strOrNull(x?.category) }))
      .filter((x: any) => x.path.length >= 3),
    boundary: (Array.isArray(r.boundary) ? r.boundary : [])
      .map((x: any) => ({ id: str(x?.id), path: pathOf(x?.path) }))
      .filter((x: any) => x.path.length >= 3),
    counts,
  };
}
/**
 * Facts for the detail sheet. The stored `areaSqm` wins when present (it is
 * what the editor measured); otherwise it is computed from the path, because
 * AI-generated plots were saved without one.
 */
export function plotFacts(plot: Pick<LayoutPlot, 'path' | 'areaSqm'>): { areaSqm: number; areaSqft: number; sidesM: number[] } {
  const m2 = plot.areaSqm && plot.areaSqm > 0 ? plot.areaSqm : areaSqm(plot.path);
  return { areaSqm: m2, areaSqft: sqmToSqft(m2), sidesM: sideLengthsM(plot.path) };
}

const fmtIN = (n: number, d: number) => n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });

/**
 * Rows for the detail sheet, with missing values left out. Before this the
 * sheet printed "—" for a missing area, sides or facing, and a raw
 * `label` / `facing` string of 'undefined' or 'null' (from old saves) went
 * straight to the screen. Now a row only exists when it has a real value;
 * text goes through priceOrEmpty, which rejects those placeholder strings.
 */
export function plotDetailRows(plot: Pick<LayoutPlot, 'path' | 'areaSqm' | 'facing' | 'label'>): { label: string; value: string }[] {
  const facts = plotFacts(plot);
  const rows: { label: string; value: string }[] = [];
  if (Number.isFinite(facts.areaSqm) && facts.areaSqm > 0 && Number.isFinite(facts.areaSqft)) {
    rows.push({ label: 'Area', value: `${fmtIN(facts.areaSqft, 0)} sq ft · ${fmtIN(facts.areaSqm, 1)} m²` });
  }
  const sides = facts.sidesM.filter(m => Number.isFinite(m) && m > 0);
  if (sides.length) rows.push({ label: 'Sides', value: sides.map(m => `${fmtIN(m, 1)} m`).join(' · ') });
  const facing = priceOrEmpty(plot.facing);
  if (facing) rows.push({ label: 'Facing', value: facing.charAt(0).toUpperCase() + facing.slice(1) });
  const note = priceOrEmpty(plot.label);
  if (note) rows.push({ label: 'Note', value: note });
  return rows;
}

/** "Plot 12", or just "Plot" when the number is missing (was "Plot ?"). */
export function plotTitle(plot: { plotNumber?: string | number | null }): string {
  const n = priceOrEmpty(plot?.plotNumber);
  return n ? `Plot ${n}` : 'Plot';
}

/** Where the map opens: the project pin, else the boundary, else the plots. */
export function layoutCenter(l: Pick<PublicLayout, 'lat' | 'lng' | 'boundary' | 'plots'>): LatLngLit | null {
  if (l.lat !== null && l.lng !== null) return { lat: l.lat, lng: l.lng };
  const ring = l.boundary.flatMap(b => b.path);
  if (ring.length) return centroid(ring);
  const all = l.plots.flatMap(p => p.path);
  return all.length ? centroid(all) : null;
}

/**
 * A react-native-maps Region that frames every boundary + plot vertex with a
 * margin, so the whole layout is on screen at first paint. Falls back to the
 * centre at a plot-label zoom when there is nothing to frame.
 */
export function regionForLayout(l: Pick<PublicLayout, 'lat' | 'lng' | 'boundary' | 'plots'>):
  { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null {
  const pts = [...l.boundary.flatMap(b => b.path), ...l.plots.flatMap(p => p.path)];
  if (pts.length) {
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (const p of pts) {
      s = Math.min(s, p.lat); n = Math.max(n, p.lat);
      w = Math.min(w, p.lng); e = Math.max(e, p.lng);
    }
    // 1.3x margin; the 0.0015 floor keeps a single tiny plot from zooming past the tiles.
    return {
      latitude: (s + n) / 2,
      longitude: (w + e) / 2,
      latitudeDelta: Math.max((n - s) * 1.3, 0.0015),
      longitudeDelta: Math.max((e - w) * 1.3, 0.0015),
    };
  }
  const c = layoutCenter(l);
  return c ? { latitude: c.lat, longitude: c.lng, latitudeDelta: 0.003, longitudeDelta: 0.003 } : null;
}

/**
 * Optimistic "Status badlo": returns the next layout plus the status to roll
 * back to. Counts are recomputed so the legend moves with the tap. Unknown
 * plot id → the same layout and previous null (nothing to undo).
 */
export function applyOptimisticStatus<L extends { plots: LayoutPlot[]; counts: LayoutCounts }>(
  layout: L, plotId: string, status: PlotStatus,
): { layout: L; previous: PlotStatus | null } {
  const target = layout.plots.find(p => p.id === plotId);
  if (!target) return { layout, previous: null };
  const plots = layout.plots.map(p => (p.id === plotId ? { ...p, status } : p));
  return { layout: { ...layout, plots, counts: countPlots(plots) }, previous: target.status };
}

/**
 * Undo an optimistic change — but only if the plot still shows the status we
 * set. A socket refetch that landed in between carries newer truth, and
 * rolling back over it would paint a stale colour.
 */
export function rollbackStatus<L extends { plots: LayoutPlot[]; counts: LayoutCounts }>(
  layout: L, plotId: string, attempted: PlotStatus, previous: PlotStatus,
): L {
  const target = layout.plots.find(p => p.id === plotId);
  if (!target || target.status !== attempted) return layout;
  return applyOptimisticStatus(layout, plotId, previous).layout;
}

/**
 * Entry-point gate (D12): show "View Plot Layout" only when the public layout
 * endpoint can answer with something to look at — published (drafts are 404
 * there), a slug, and at least one saved plot. Otherwise the row would open an
 * empty map.
 */
export function canShowPlotLayout(p: { slug?: string | null; isPublished?: boolean; layoutPlotCount?: number } | null | undefined): boolean {
  return !!p && !!p.isPublished && !!String(p.slug || '').trim() && (p.layoutPlotCount || 0) > 0;
}

/** Saved, non-deleted subplots in a raw project's layoutEntities — the plots the public layout will return. */
export function countSavedPlots(entities: any): number {
  if (!Array.isArray(entities)) return 0;
  return entities.filter(e => e && e.type === 'subplot' && e.saved === true && e.deleted !== true).length;
}

export function plotShareUrl(slug: string): string {
  return `https://homeintown.ai/plots?slug=${encodeURIComponent(slug)}`;
}

/**
 * The public Plot_Page URL shared from the app (R9.23). Always the homeintown.in
 * Public_Plot_Page `/plots/<slug>` (path segment, not a query), and the slug is
 * percent-encoded so a slug with a space or a slash cannot break the URL. This
 * replaces plotShareUrl's older homeintown.ai query form for the share sheet;
 * plotShareUrl is kept where the ai host is still the intended target.
 */
export function plotLayoutUrl(slug: string): string {
  return `https://homeintown.in/plots/${encodeURIComponent(String(slug ?? ''))}`;
}

// ── "Status badlo" feedback inside the detail sheet ──────────────────────
//
// The detail sheet is an RN Modal, which on Android is a separate Dialog
// window. The app-wide toast is an absolute View at the app root, i.e. in the
// window UNDER the dialog. Previously every status result (success, the
// required 403 text, 409/404, network) went to toast.show() while the sheet
// stayed open, so the toast faded out unseen and a rollback silently flipped
// the pill back with no reason given. Feedback for the open plot is now a
// notice rendered inside the sheet; the toast is only used once the sheet for
// that plot is closed (then nothing covers it).

export const PLOT_NO_PERMISSION = 'Is project ka status badalne ki permission nahi';
/** How long an in-sheet notice stays up — same order as the toast's 2.6 s hold, a bit longer because it sits among other text. */
export const PLOT_NOTICE_MS = 4000;

export interface PlotNotice { plotId: string; kind: 'success' | 'error'; message: string }

export function statusSuccessNotice(plotId: string, plotNumber: string, statusLabel: string): PlotNotice {
  return { plotId, kind: 'success', message: `Plot ${plotNumber || '?'}: ${statusLabel}` };
}

/**
 * Failed PATCH → the message to show and whether the layout must be reloaded.
 * 403 always uses the fixed permission text (D8), whatever the server said;
 * 409/404 mean the plot changed or vanished under us, so the caller refetches.
 */
export function statusErrorNotice(plotId: string, httpStatus: number, serverMessage?: string | null): { notice: PlotNotice; reload: boolean } {
  const msg = String(serverMessage || '').trim();
  if (httpStatus === 403) return { notice: { plotId, kind: 'error', message: PLOT_NO_PERMISSION }, reload: false };
  if (httpStatus === 409 || httpStatus === 404) {
    return { notice: { plotId, kind: 'error', message: msg || 'Plot changed, reloading' }, reload: true };
  }
  return { notice: { plotId, kind: 'error', message: msg || 'Could not update status' }, reload: false };
}

/** Sheet if that plot's sheet is open right now (the toast would be hidden under it), else the root toast. */
export function feedbackTarget(openPlotId: string | null | undefined, plotId: string): 'sheet' | 'toast' {
  return !!openPlotId && openPlotId === plotId ? 'sheet' : 'toast';
}

/** The notice the open sheet should render: only one raised for that same plot. */
export function noticeForPlot(notice: PlotNotice | null | undefined, plotId: string | null | undefined): PlotNotice | null {
  return notice && plotId && notice.plotId === plotId ? notice : null;
}
