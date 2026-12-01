// Pure logic for the plot-booking map (addendum section 12 and E-2, E-6).
//
// WHY a separate file from plotLayout.ts: that file serves the legacy lat/lng
// overlay viewer and its tests pin its behaviour (its normalisePlotNumber turns
// "12.5" into "125", which would collide with plot 125). The new map has its own
// contract, so the legacy functions are neither edited nor imported here.
// Everything below is checked against the shared fixture
// src/lib/fixtures/plot-map-fixture.json, which web and backend also test.
import type {
  PlotMapMyRequest,
  PlotMapPlot,
  PlotMapPollResponse,
  PlotMapSheet,
  PlotMapStatusEvent,
  PlotKind,
  PlotMapViewer,
  PlotWireStatus,
} from '../types/plotmap';
import { isPlotProjectLike } from './propertySchema';

// ─── Plot number normalisation ───────────────────────────────────────────────

/**
 * normalisePlotNumber(raw): string | null   (contract: null = invalid, '' = absent)
 *
 * Previous behaviour (legacy plotLayout.ts): characters outside A-Z 0-9 / - were
 * silently deleted, so "12.5" became "125" and matched plot 125. Now any such
 * character makes the whole value invalid.
 */
export function normalisePlotNumber(raw: unknown): string | null {
  if (raw === null || raw === undefined) return '';
  const trimmed = String(raw).trim();
  if (trimmed === '') return '';
  const s = trimmed.toUpperCase().replace(/\s+/g, '');
  if (s === '' || s.length > 20) return null;
  if (/[^A-Z0-9/-]/.test(s)) return null;
  return s;
}

// ─── Plot gate (errata E-2) ──────────────────────────────────────────────────

/**
 * True when a project is a plot project by the client-side rules (server rules 2
 * and 3). Exact match only: "Landmark Tower" and "Plotted Development" must be
 * false, so no regex and no substring test.
 *
 * Previous behaviour: a private 4-label list, so "NA Plot" and "Industrial Plot"
 * (matched on the server by its normaliser) got no Plot Map button. The list is
 * now propertySchema's PLOT_TYPES (6 labels), the same one the upload form uses,
 * so a type that can be created as a plot is also a type that opens the map.
 */
export function isPlotPropertyType(
  propertyType?: string | null,
  projectType?: string | null,
): boolean {
  return isPlotProjectLike(propertyType, projectType);
}
// ─── Natural ordering ────────────────────────────────────────────────────────

/** "2" before "10", "12" before "12A". */
export function naturalCompare(a: string, b: string): number {
  const ax = a.match(/\d+|\D+/g) ?? [];
  const bx = b.match(/\d+|\D+/g) ?? [];
  const n = Math.min(ax.length, bx.length);
  for (let i = 0; i < n; i++) {
    const x = ax[i];
    const y = bx[i];
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else {
      return x < y ? -1 : 1;
    }
  }
  return ax.length - bx.length;
}

// ─── Hit test ────────────────────────────────────────────────────────────────

export type HitTestOpts = {
  widthPx: number;
  heightPx: number;
  slopPx: number;
  /**
   * Which kinds can be hit. Default ['plot']. Previous behaviour: no kind filter, so
   * roads and `other` regions (often drawn over plots) were tappable and could steal
   * the tap or open an empty sheet.
   */
  kinds?: PlotKind[];
};

function pointInPoly(poly: number[][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDistPx(
  px: number, py: number, ax: number, ay: number, bx: number, by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Which polygon did the user tap? A point inside a polygon wins; otherwise the
 * nearest polygon by edge distance in RENDERED pixels, if within slopPx, so a
 * thin plot is still tappable on a phone. x and y are normalised 0..1.
 */
export function hitTest(
  plots: PlotMapPlot[],
  x: number,
  y: number,
  opts: HitTestOpts,
): string | null {
  const kinds = opts.kinds ?? ['plot'];
  for (const p of plots) {
    if (!kinds.includes(p.kind)) continue;
    if (p.poly && p.poly.length >= 3 && pointInPoly(p.poly, x, y)) return p.id;
  }
  const px = x * opts.widthPx;
  const py = y * opts.heightPx;
  let best: string | null = null;
  let bestD = Infinity;
  for (const p of plots) {
    if (!kinds.includes(p.kind)) continue;
    const poly = p.poly;
    if (!poly || poly.length < 3) continue;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const d = segDistPx(
        px, py,
        poly[j][0] * opts.widthPx, poly[j][1] * opts.heightPx,
        poly[i][0] * opts.widthPx, poly[i][1] * opts.heightPx,
      );
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    }
  }
  return bestD <= opts.slopPx ? best : null;
}

// ─── Search ──────────────────────────────────────────────────────────────────

/** Exact numberNorm matches first, then prefix matches; plots only, natural order. */
export function searchPlots(plots: PlotMapPlot[], query: string): PlotMapPlot[] {
  const q = normalisePlotNumber(query);
  if (!q) return [];
  const exact: PlotMapPlot[] = [];
  const prefix: PlotMapPlot[] = [];
  for (const p of plots) {
    if (p.kind !== 'plot') continue;
    const n = normalisePlotNumber(p.number);
    if (!n) continue;
    if (n === q) exact.push(p);
    else if (n.startsWith(q)) prefix.push(p);
  }
  const byNum = (a: PlotMapPlot, b: PlotMapPlot) =>
    naturalCompare(normalisePlotNumber(a.number) ?? '', normalisePlotNumber(b.number) ?? '');
  return [...exact.sort(byNum), ...prefix.sort(byNum)];
}

// ─── Sheets (multi-image layouts) ────────────────────────────────────────────
//
// Previous behaviour: a layout was one image with every plot drawn on it. Now a
// layout has 1..N sheets and each plot carries `sheet` (its idx). A payload with
// no `sheets` array (a legacy layout, or a response from before this release) is
// read as one virtual sheet 0, so single-sheet layouts look exactly as before.

export type SheetView = Pick<PlotMapSheet, 'idx' | 'name' | 'image' | 'viewport'> & { counts?: PlotMapSheet['counts'] };

/** Sheets of a payload ordered by idx. Always at least one. */
export function sheetsOf(
  payload: { sheets?: PlotMapSheet[] | null; image: PlotMapSheet['image']; counts?: PlotMapSheet['counts'] } | null | undefined,
): SheetView[] {
  if (payload && Array.isArray(payload.sheets) && payload.sheets.length > 0) {
    return [...payload.sheets].sort((a, b) => a.idx - b.idx);
  }
  return [{ idx: 0, name: 'Sheet 1', image: payload?.image as PlotMapSheet['image'], counts: payload?.counts }];
}

/** Plots drawn on one sheet; a plot without `sheet` is on sheet 0. */
export function plotsForSheet<T extends { sheet?: number }>(plots: T[], idx: number): T[] {
  return (plots || []).filter((p) => (p.sheet ?? 0) === idx);
}

/** Sheet idx of a plot id, or null when the plot is unknown (e.g. removed by a refresh). */
export function sheetOfPlot(plots: Array<{ id: string; sheet?: number }>, plotId: string): number | null {
  const p = (plots || []).find((x) => x.id === plotId);
  return p ? (p.sheet ?? 0) : null;
}

export type SheetSearchHit = { plotId: string; sheet: number };

/**
 * Search across ALL sheets: exact number matches first, then prefix matches,
 * plots only; each group ordered by (sheet, natural number). A hit carries its
 * sheet so the viewer switches tab before it focuses the plot.
 */
export function searchAcrossSheets(plots: PlotMapPlot[], query: string): SheetSearchHit[] {
  const q = normalisePlotNumber(query);
  if (!q) return [];
  type Hit = SheetSearchHit & { n: string };
  const exact: Hit[] = [];
  const prefix: Hit[] = [];
  for (const p of plots) {
    if (p.kind !== 'plot') continue;
    const n = normalisePlotNumber(p.number);
    if (!n) continue;
    const hit = { plotId: p.id, sheet: p.sheet ?? 0, n };
    if (n === q) exact.push(hit);
    else if (n.startsWith(q)) prefix.push(hit);
  }
  const order = (a: Hit, b: Hit) => a.sheet - b.sheet || naturalCompare(a.n, b.n);
  return [...exact.sort(order), ...prefix.sort(order)].map(({ plotId, sheet }) => ({ plotId, sheet }));
}

// ─── Status presentation ─────────────────────────────────────────────────────

export function statusLabel(status: PlotWireStatus | undefined, ownerSide: boolean): string {
  switch (status) {
    case 'available': return 'Available';
    // Non-owner viewers cannot tell booked from sold (addendum A1), so both read
    // "Booked / Sold". The owner side sees the real value.
    case 'booked': return ownerSide ? 'Booked' : 'Booked / Sold';
    case 'sold': return 'Sold';
    case 'on-hold': return 'On hold';
    default: return '';
  }
}

// ─── Booking button state ────────────────────────────────────────────────────

export type BookingActionKind =
  | 'none'
  | 'login_to_book'
  | 'request'
  | 'cancel_request'
  | 'approved'
  | 'unavailable'
  | 'not_eligible'
  | 'owner_actions';

export type OwnerAction = 'review_requests' | 'mark_sold' | 'release';

export type BookingAction = {
  action: BookingActionKind;
  enabled: boolean;
  label: string;
  ownerActions?: OwnerAction[];
};

export type ActionContext = {
  signedIn: boolean;
  ownerSide: boolean;
  viewer?: PlotMapViewer | null;
  myRequests?: PlotMapMyRequest[];
};

export const NOT_ELIGIBLE_LABEL: Record<string, string> = {
  NOT_VERIFIED_AGENT: 'Sirf verified agent request bhej sakte hain',
  ROLE_NOT_ALLOWED: 'Aapke role se request nahi bhej sakte',
  // Owner side (owner, co-captain, admin) is told why there is no Book button,
  // instead of the old fallback "only verified agents", which was wrong for them.
  OWNER_SIDE: 'Project owner side se request nahi bheji ja sakti.',
};

/** What the plot sheet shows for this plot and viewer (fixture bookButtonCases). */
export function bookingAction(plot: PlotMapPlot, ctx: ActionContext): BookingAction {
  if (plot.kind !== 'plot') {
    return { action: 'none', enabled: false, label: plot.label ?? '' };
  }
  const status = plot.status ?? 'available';

  if (ctx.ownerSide) {
    switch (status) {
      case 'available':
        return (plot.pendingCount ?? 0) > 0
          ? {
              action: 'owner_actions', enabled: true,
              label: `${plot.pendingCount} request pending`,
              ownerActions: ['review_requests', 'mark_sold'],
            }
          : { action: 'owner_actions', enabled: true, label: 'Sold mark karo', ownerActions: ['mark_sold'] };
      case 'booked':
        return { action: 'owner_actions', enabled: true, label: 'Booked', ownerActions: ['release', 'mark_sold'] };
      case 'sold':
        return { action: 'owner_actions', enabled: true, label: 'Sold', ownerActions: ['release'] };
      default:
        return { action: 'owner_actions', enabled: true, label: 'On hold', ownerActions: ['release', 'mark_sold'] };
    }
  }

  const mine = (ctx.myRequests ?? []).filter((r) => r.plotId === plot.id);
  if (mine.some((r) => r.status === 'approved')) {
    return { action: 'approved', enabled: false, label: 'Approved ho gaya' };
  }
  if (status !== 'available') {
    return { action: 'unavailable', enabled: false, label: 'Booked / Sold' };
  }
  if (!ctx.signedIn) {
    return { action: 'login_to_book', enabled: true, label: 'Login karo' };
  }
  if (mine.some((r) => r.status === 'pending')) {
    return { action: 'cancel_request', enabled: true, label: 'Request bhej di \u00b7 Cancel' };
  }
  // viewer.role === 'owner_side' can arrive while ctx.ownerSide is still false; it
  // must not fall through to the generic "verified agent" reason below.
  if (ctx.viewer?.role === 'owner_side') {
    return { action: 'not_eligible', enabled: false, label: NOT_ELIGIBLE_LABEL.OWNER_SIDE };
  }
  if (ctx.viewer && !ctx.viewer.canRequest) {
    const reason = ctx.viewer.reason ?? 'NOT_VERIFIED_AGENT';
    return {
      action: 'not_eligible', enabled: false,
      label: NOT_ELIGIBLE_LABEL[reason] ?? NOT_ELIGIBLE_LABEL.NOT_VERIFIED_AGENT,
    };
  }
  return { action: 'request', enabled: true, label: 'Book request bhejo' };
}

// ─── Poll / realtime (addendum 8.1 client rules) ─────────────────────────────

export type HeldState = { layoutId: string; version: number; seq: number };

export type PollDecision =
  | { kind: 'noop' }
  | { kind: 'refetch' }
  | {
      kind: 'repaint';
      statuses: Record<string, PlotWireStatus>;
      pending?: Record<string, number>;
      seq: number;
      /** Owner side, or a broker with an own pending request, also pulls the full payload. */
      alsoRefetch: boolean;
    };

export function decidePollAction(
  held: HeldState,
  resp: PlotMapPollResponse,
  opts: { ownerSide: boolean; hasOwnPending: boolean },
): PollDecision {
  // A publish or regenerate replaced the layout: local geometry is stale, and
  // `statuses` of the new layout must not be painted onto the old one.
  if (resp.layoutId !== held.layoutId || resp.version !== held.version) {
    return { kind: 'refetch' };
  }
  if (!resp.changed) return { kind: 'noop' };
  return {
    kind: 'repaint',
    statuses: resp.statuses,
    pending: resp.pending,
    seq: resp.seq,
    alsoRefetch: opts.ownerSide || opts.hasOwnPending,
  };
}

/** Repaint every plot from a poll `statuses` map (the map covers all plots, not a delta). */
export function applyStatuses(
  plots: PlotMapPlot[],
  statuses: Record<string, PlotWireStatus>,
  pending?: Record<string, number>,
): PlotMapPlot[] {
  return plots.map((p) => {
    if (p.kind !== 'plot') return p;
    const next = statuses[p.id];
    const out = next && next !== p.status ? { ...p, status: next } : p;
    if (pending && 'pendingCount' in p) {
      const n = pending[p.id] ?? 0;
      return n !== out.pendingCount ? { ...out, pendingCount: n } : out;
    }
    return out;
  });
}

/** Apply a `plotmap_status` socket event. Ignored for another layout. */
export function applyStatusEvent(
  plots: PlotMapPlot[],
  held: HeldState,
  ev: PlotMapStatusEvent,
): { plots: PlotMapPlot[]; applied: boolean } {
  if (!ev || ev.layoutId !== held.layoutId) return { plots, applied: false };
  const map: Record<string, PlotWireStatus> = {};
  for (const c of ev.changes ?? []) map[c.id] = c.status;
  return {
    plots: plots.map((p) => {
      if (p.kind !== 'plot' || !map[p.id]) return p;
      // An owner already knows "sold" or "on-hold"; the public projection only
      // says "booked", so do not downgrade the richer owner value.
      if (map[p.id] === 'booked' && (p.status === 'sold' || p.status === 'on-hold')) return p;
      return { ...p, status: map[p.id] };
    }),
    applied: true,
  };
}

// ─── Idempotency key ─────────────────────────────────────────────────────────

/**
 * UUID v4 for the Idempotency-Key header. Math.random is enough: the key only
 * has to be unique per user tap, the server scopes it per requester, and RN's
 * Hermes has no crypto.randomUUID. The version and variant nibbles satisfy the
 * server's UUID-v4-only regex.
 */
export function newIdempotencyKey(rand: () => number = Math.random): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
  const variant = '89ab'[Math.floor(rand() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

// ─── Error mapping (the 409 handling carried over from the status control) ───

export type DescribedError = {
  message: string;
  /** Re-fetch the map: what the user saw is out of date (any 409 and similar). */
  refresh: boolean;
  /** The Idempotency-Key must not be reused for the next attempt. */
  newKey: boolean;
};

const ERROR_TEXT: Record<string, string> = {
  PLOT_NOT_AVAILABLE: 'Ye plot ab available nahi hai. Map refresh kar rahe hain.',
  ALREADY_PENDING: 'Is plot ke liye aapki request pehle se pending hai.',
  NOT_PENDING: 'Ye request ab pending nahi hai.',
  REQUEST_EXPIRED: 'Ye request expire ho chuki hai.',
  LAYOUT_PUBLISHING: 'Layout update ho raha hai, thodi der baad try karo.',
  STATUS_CONFLICT: 'Plot ka status badal chuka hai. Map refresh kar rahe hain.',
  TOO_MANY_PENDING_ON_PLOT: 'Is plot par abhi bahut saari requests pending hain.',
  TOO_MANY_PENDING: 'Is project mein aapki pending requests ki limit poori ho gayi.',
  DAILY_LIMIT: 'Aaj ki request limit poori ho gayi. Kal try karo.',
  OWNER_SIDE_CANNOT_REQUEST: 'Project owner side se request nahi bheji ja sakti.',
  IDEMPOTENCY_KEY_REUSED: 'Request dobara bhejo.',
  UNAUTHENTICATED: 'Pehle login karo.',
  PLOT_NOT_FOUND: 'Ye plot ab map mein nahi hai. Map refresh kar rahe hain.',
  BOOKING_NOT_FOUND: 'Ye request nahi mili.',
  PLOTMAP_NOT_AVAILABLE: 'Plot map abhi available nahi hai.',
  INVALID_NOTE: 'Note 300 akshar se chhota rakho.',
};

export function describePlotMapError(
  status: number,
  code?: string | null,
  reason?: string | null,
  serverMessage?: string | null,
): DescribedError {
  let message: string | undefined = code ? ERROR_TEXT[code] : undefined;
  if (code === 'NOT_ELIGIBLE') {
    message = NOT_ELIGIBLE_LABEL[reason ?? ''] ?? NOT_ELIGIBLE_LABEL.NOT_VERIFIED_AGENT;
  }
  if (!message) {
    if (status === 0) message = 'Network problem. Internet check karke dobara try karo.';
    else if (status >= 500) message = 'Server par dikkat hai. Thodi der baad try karo.';
    else message = serverMessage || 'Kuch gadbad hui. Dobara try karo.';
  }
  const refresh = status === 409 || code === 'PLOT_NOT_FOUND';
  // A network failure (status 0) is the only case where the same key is retried.
  const newKey = status !== 0 && !(status >= 500);
  return { message, refresh, newKey };
}
