// Pure logic of the native Layout Editor (design 6, 7, 9). No React, no network,
// so every rule here is covered by jest. The screen and panels only render what
// these functions decide.
import { naturalCompare, normalisePlotNumber } from './plotMap';
import type { PlotKind } from '../types/plotmap';
import type {
  Blocker,
  DraftPlot,
  LayoutListItem,
  LayoutSheet,
  LayoutState,
  PlotEditResponse,
  PlotFlag,
  SheetQuality,
  SheetWarning,
} from '../types/plotmapEditor';

// ─── Editor view (design 6) ──────────────────────────────────────────────────

export type EditorViewName = 'generating' | 'review' | 'live' | 'failed' | 'empty';
export type LiveProbe = 'live' | 'none' | undefined;

export type EditorView = {
  view: EditorViewName;
  /** The layout the view is about (generating/review/live list item/failed). */
  layoutId?: string;
  /** live: a newer failed attempt exists whose reason should be shown (dismissible). */
  banner: boolean;
  /** failed view where the user cancelled: neutral note, not an error card. */
  neutralNote: boolean;
  /** live view reached through the E2 probe because E5 (limit 20) had no isLive item. */
  liveFromProbe: boolean;
  /** Call E2 once: E5 has no live item and the view would be empty/failed. */
  needsProbe: boolean;
  /** Newest failed layout whose failure text should be read with one E6 call. */
  failureReadId?: string;
};

/**
 * Maps the E5 list to one view. Precedence (same as the web page):
 * generating > review > live > failed > empty. A failed layout is never removed, so
 * putting `failed` before `live` (the first draft) hid the live map behind an old
 * failed attempt.
 *
 * `layouts` is newest first. Items may carry `failure` (merged by the screen from
 * one E6 read; E5 itself has no failure text).
 */
export function resolveEditorView(layouts: LayoutListItem[] | null | undefined, liveProbe?: LiveProbe): EditorView {
  const list = (layouts ?? []).filter((l) => l && l.state !== 'archived');
  const base: EditorView = {
    view: 'empty', banner: false, neutralNote: false, liveFromProbe: false, needsProbe: false,
  };

  const generating = list.find((l) => l.state === 'generating');
  if (generating) return { ...base, view: 'generating', layoutId: generating.id };
  const review = list.find((l) => l.state === 'review');
  if (review) return { ...base, view: 'review', layoutId: review.id };

  const liveIdx = list.findIndex((l) => l.isLive);
  const newest = list[0];
  const newestFailed = newest && newest.state === 'failed' ? newest : undefined;

  if (liveIdx >= 0) {
    const live = list[liveIdx];
    const failedAfterLive = newestFailed && liveIdx > 0;
    const cancelled = newestFailed?.failure?.code === 'CANCELLED';
    return {
      ...base,
      view: 'live',
      layoutId: live.id,
      banner: !!failedAfterLive && !cancelled,
      failureReadId: failedAfterLive && !newestFailed!.failure ? newestFailed!.id : undefined,
    };
  }

  // E5 is limit(20): an old live layout can sit outside it. Ask E2 before empty/failed.
  if (liveProbe === 'live') return { ...base, view: 'live', liveFromProbe: true };
  const needsProbe = liveProbe === undefined;

  if (newestFailed) {
    return {
      ...base,
      view: 'failed',
      layoutId: newestFailed.id,
      neutralNote: newestFailed.failure?.code === 'CANCELLED',
      needsProbe,
      failureReadId: newestFailed.failure ? undefined : newestFailed.id,
    };
  }
  return { ...base, view: 'empty', needsProbe };
}

/** E9 NOT_DRAFT: if the first publish actually went through, say so instead of an error. */
export function resolveAfterPublishConflict(layouts: LayoutListItem[]): { view: EditorViewName; notice: string | null } {
  const r = resolveEditorView(layouts, 'none');
  return { view: r.view, notice: r.view === 'live' ? 'Layout pehle hi publish ho chuka hai' : null };
}

// ─── Image pick validation (design 7.1, 7.2) ─────────────────────────────────

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MIN_LONG_SIDE = 600;
export const GOOD_LONG_SIDE = 1500;
export const DEFAULT_MAX_SHEETS = 10;
export const PDF_HINT = 'PDF hai? Uske page ka screenshot ya PNG banakar daalo.';

export type PickAsset = {
  uri?: string;
  name?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
};

export type PickCheck =
  | { ok: true; warning?: string }
  | { ok: false; code: 'PDF' | 'NOT_IMAGE' | 'IMAGE_TOO_SMALL' | 'TOO_LARGE' | 'TOO_MANY_SHEETS'; message: string };

const extOf = (s?: string | null) => {
  const m = /\.([A-Za-z0-9]+)(?:\?.*)?$/.exec(s || '');
  return m ? m[1].toLowerCase() : '';
};

/**
 * `currentCount` = rows already accepted. A missing width/height or size is not
 * blocked here: the server's TOO_LARGE / IMAGE_TOO_SMALL is the backstop.
 */
export function validatePick(asset: PickAsset, ctx: { currentCount: number; maxSheets?: number }): PickCheck {
  const mime = (asset.mimeType || '').toLowerCase();
  const ext = extOf(asset.name) || extOf(asset.uri);
  if (mime === 'application/pdf' || ext === 'pdf') return { ok: false, code: 'PDF', message: PDF_HINT };
  const isPng = mime === 'image/png' || (!mime && ext === 'png');
  const isJpeg = mime === 'image/jpeg' || mime === 'image/jpg' || (!mime && (ext === 'jpg' || ext === 'jpeg'));
  if (!isPng && !isJpeg) {
    return { ok: false, code: 'NOT_IMAGE', message: 'Sirf PNG ya JPEG image chalegi.' };
  }
  const max = ctx.maxSheets ?? DEFAULT_MAX_SHEETS;
  if (ctx.currentCount >= max) {
    return { ok: false, code: 'TOO_MANY_SHEETS', message: `Ek layout mein zyada se zyada ${max} sheets ho sakti hain.` };
  }
  if (typeof asset.fileSize === 'number' && asset.fileSize > MAX_FILE_BYTES) {
    return { ok: false, code: 'TOO_LARGE', message: 'Image 25 MB se badi hai. Chhoti image daalo.' };
  }
  if (typeof asset.width === 'number' && typeof asset.height === 'number' && asset.width > 0 && asset.height > 0) {
    const side = Math.max(asset.width, asset.height);
    if (side < MIN_LONG_SIDE) {
      return { ok: false, code: 'IMAGE_TOO_SMALL', message: 'Image bahut chhoti hai (kam se kam 600 px chahiye).' };
    }
    if (side < GOOD_LONG_SIDE) return { ok: true, warning: 'Chhoti image: plots shayad na pakde jayein' };
  }
  return { ok: true };
}

/** Which queued rows may start now, given at most `max` uploads in parallel (NF5). */
export function nextUploadable<T extends { id: string; status: string }>(rows: T[], max = 2): string[] {
  const active = rows.filter((r) => r.status === 'uploading').length;
  return rows.filter((r) => r.status === 'queued').slice(0, Math.max(0, max - active)).map((r) => r.id);
}

/** Generate is enabled when at least one row is done and none is still uploading/queued. */
export function canGenerate(rows: Array<{ status: string }>): boolean {
  return rows.some((r) => r.status === 'done') && !rows.some((r) => r.status === 'uploading' || r.status === 'queued');
}

// ─── Plot number (design 7.4) ────────────────────────────────────────────────

export function validatePlotNumber(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const n = normalisePlotNumber(raw);
  if (n === null) {
    return { ok: false, error: 'Number mein sirf A-Z, 0-9, / aur - chalega (zyada se zyada 20 akshar).' };
  }
  if (n === '') return { ok: false, error: 'Plot number likho.' };
  return { ok: true, value: n };
}

export const canEditNumber = (plot: { kind: PlotKind }) => plot.kind === 'plot';

/** Old controller text for any body other than number/deleted (before BE-1). */
export const OLD_SERVER_EDIT_TEXT = 'Send exactly one of number or deleted';

export function isOldServerEditError(status: number, code: string | null | undefined, serverMessage?: string | null): boolean {
  return status === 400 && code === 'INVALID_BODY' && (serverMessage || '').trim() === OLD_SERVER_EDIT_TEXT;
}

// ─── Flags, blockers, warnings ───────────────────────────────────────────────

export const flagCode = (f: PlotFlag): string => (typeof f === 'string' ? f : f?.code ?? '');

const FLAG_LABEL: Record<string, string> = {
  no_number: 'Number nahi hai',
  dup_number: 'Number dobara aaya hai',
  area_outlier: 'Area baaki plots se alag hai',
  tiny: 'Bahut chhota box',
  low_conf: 'Detector ko pakka nahi hai',
};

export function flagLabel(f: PlotFlag): string {
  const code = flagCode(f);
  return FLAG_LABEL[code] ?? (typeof f === 'object' && f?.message ? f.message : code || 'Dhyan do');
}

export const hasFlags = (p: { flags?: PlotFlag[] }) => Array.isArray(p.flags) && p.flags.length > 0;

const BLOCKER_TEXT: Record<string, string> = {
  NO_PLOTS: 'Layout mein koi plot nahi mila.',
  NO_NUMBER: 'Kuch plots ka number nahi hai.',
  DUP_NUMBER: 'Kuch plot numbers dobara aaye hain.',
  SHEET_FAILED: 'Ek sheet nahi ban payi. Retry karo ya hata do.',
};

export function blockerText(b: Blocker): string {
  const base = BLOCKER_TEXT[b.code];
  if (!base) return b.message || 'Publish se pehle ye theek karna hoga.';
  return typeof b.count === 'number' && b.count > 0 ? `${base} (${b.count})` : base;
}

/** Plot ids that a blocker points at (first one is what "Dikhao" focuses). */
export function blockerPlotIds(b: Blocker): string[] {
  return Array.isArray(b.plotIds) ? b.plotIds.filter((x) => typeof x === 'string') : [];
}

// ─── Sheet problems (design 7.8) ─────────────────────────────────────────────

export type ProblemAction =
  | 'retry_sheet' | 'reimport' | 'sharper_image' | 'upload_pdf' | 'crop_drawing' | 'phase_wise' | 'check_plots';
export type ProblemSeverity = 'error' | 'neutral' | 'warning';
export type SheetProblem = {
  title: string;
  reason: string;
  action: ProblemAction;
  severity: ProblemSeverity;
  rawCode: string | null;
  serverMessage?: string;
};

type FailureRow = { reason: string; generating: ProblemAction; failed: ProblemAction; severity?: ProblemSeverity };
const FAILURE: Record<string, FailureRow> = {
  NOT_A_PLOT_LAYOUT: { reason: 'Ye plot layout image nahi lagti', generating: 'sharper_image', failed: 'reimport' },
  NO_PLOTS_FOUND: { reason: 'Image mein plots nahi mile', generating: 'crop_drawing', failed: 'reimport' },
  TIMEOUT: { reason: 'Layout banne mein bahut time laga', generating: 'retry_sheet', failed: 'reimport' },
  ENGINE_ERROR: { reason: 'Layout banate waqt dikkat aayi', generating: 'retry_sheet', failed: 'reimport' },
  TOO_MANY_PLOTS: { reason: 'Plots bahut zyada hain', generating: 'phase_wise', failed: 'reimport' },
  CANCELLED: { reason: 'Aapne layout cancel kiya', generating: 'reimport', failed: 'reimport', severity: 'neutral' },
  LOW_RESOLUTION: { reason: 'Image chhoti ya padhne layak nahi hai', generating: 'sharper_image', failed: 'reimport' },
  IMAGE_TOO_SMALL: { reason: 'Image chhoti ya padhne layak nahi hai', generating: 'sharper_image', failed: 'reimport' },
  IMAGE_UNREADABLE: { reason: 'Image chhoti ya padhne layak nahi hai', generating: 'sharper_image', failed: 'reimport' },
};

const CROSS_CHECK: Record<string, string> = {
  TABLE_ONLY_PLOT: 'Table mein ye plot hain par drawing mein nahi mile:',
  DRAWING_ONLY_PLOT: 'Drawing mein hain par table mein nahi:',
};

function problemFor(code: string | null, message: string | undefined, layoutState: LayoutState | string): SheetProblem {
  // Cross-check warnings come from a sheet that DID produce plots: warnings, not failures.
  if (code && CROSS_CHECK[code]) {
    return {
      title: 'Plot number check',
      reason: CROSS_CHECK[code],
      action: 'check_plots',
      severity: 'warning',
      rawCode: code,
      serverMessage: message, // shown in full (up to 400 chars), never cut
    };
  }
  const failed = layoutState === 'failed';
  const row = code ? FAILURE[code] : undefined;
  if (!row) {
    return {
      title: 'Is sheet mein dikkat hai',
      reason: code ? `Code: ${code}` : 'Is sheet mein dikkat hai',
      action: failed ? 'reimport' : 'retry_sheet',
      severity: 'error',
      rawCode: code,
      serverMessage: message,
    };
  }
  // E25 is only accepted in generating/review; elsewhere the action list from the table's
  // "failed" column applies. retry_sheet on a layout in any other state becomes reimport.
  const canRetry = layoutState === 'generating' || layoutState === 'review';
  let action = failed ? row.failed : row.generating;
  if (action === 'retry_sheet' && !canRetry) action = 'reimport';
  return {
    title: row.severity === 'neutral' ? 'Layout cancel hua' : 'Sheet nahi ban payi',
    reason: row.reason,
    action,
    severity: row.severity ?? 'error',
    rawCode: code,
    serverMessage: message,
  };
}

/** Problem of a failed sheet, or of the first warning on a finished one. */
export function describeSheetProblem(
  sheet: Pick<LayoutSheet, 'failure' | 'warnings' | 'state'>,
  layoutState: LayoutState | string,
): SheetProblem {
  if (sheet.failure || sheet.state === 'failed') {
    return problemFor(sheet.failure?.code ?? null, sheet.failure?.message, layoutState);
  }
  const w = (sheet.warnings ?? [])[0];
  return problemFor(w?.code ?? null, w?.message, layoutState);
}

/** One warning on a finished sheet. Unknown codes show the server message. */
export function warningText(w: SheetWarning): { text: string; severity: ProblemSeverity; action: ProblemAction; serverMessage?: string } {
  const code = w.code ?? '';
  if (CROSS_CHECK[code]) {
    return { text: CROSS_CHECK[code], severity: 'warning', action: 'check_plots', serverMessage: w.message };
  }
  if (code === 'LOW_RESOLUTION') {
    return { text: 'Image thodi chhoti hai: plots shayad na pakde jayein.', severity: 'warning', action: 'sharper_image' };
  }
  return { text: w.message || (code ? `Dhyan do (${code})` : 'Dhyan do'), severity: 'warning', action: 'check_plots' };
}

/** Whether a sheet's tab gets the warning dot. Cross-check codes alone do not. */
export function sheetNeedsAttention(sheet: Pick<LayoutSheet, 'state' | 'failure' | 'warnings' | 'quality'>): boolean {
  if (sheet.state === 'failed' || sheet.failure) return true;
  if (qualityNotice(sheet.quality)) return true;
  return (sheet.warnings ?? []).some((w) => !!w.code && !CROSS_CHECK[w.code]);
}

export const LOW_QUALITY_SCORE = 60;

export type QualityNotice = { score?: number; grade?: string; messages: string[] };

export function qualityNotice(q: SheetQuality | null | undefined): QualityNotice | null {
  if (!q || typeof q !== 'object') return null;
  const lowScore = typeof q.score === 'number' && q.score < LOW_QUALITY_SCORE;
  const failed = (Array.isArray(q.checks) ? q.checks : []).filter((c) => c && c.ok === false);
  if (!lowScore && failed.length === 0) return null;
  return {
    score: typeof q.score === 'number' ? q.score : undefined,
    grade: q.grade,
    messages: failed.map((c) => c.message || c.code || '').filter(Boolean),
  };
}

// ─── Review list ─────────────────────────────────────────────────────────────

const NON_PLOT: PlotKind[] = ['road', 'open', 'other'];
const KIND_NAME: Record<string, string> = { road: 'Road', open: 'Open', other: 'Other', cp: 'C.P.', plot: 'Plot' };
export const kindLabel = (k: PlotKind) => KIND_NAME[k] ?? k;

/** road/open/other shapes with "Road 2" style labels; plot and cp are excluded. */
export function nonPlotShapes<T extends { id: string; kind: PlotKind }>(plots: T[]): Array<{ plot: T; label: string }> {
  const seen: Record<string, number> = {};
  const out: Array<{ plot: T; label: string }> = [];
  for (const p of plots) {
    if (!NON_PLOT.includes(p.kind)) continue;
    seen[p.kind] = (seen[p.kind] ?? 0) + 1;
    out.push({ plot: p, label: `${KIND_NAME[p.kind]} ${seen[p.kind]}` });
  }
  return out;
}

export type ReviewFilter = 'all' | 'flagged' | 'other';

/** Rows of the review list. `Sab`/`Dhyan do` list plot and cp shapes, sorted naturally by number. */
export function reviewRows(plots: DraftPlot[], filter: ReviewFilter): DraftPlot[] {
  if (filter === 'other') return nonPlotShapes(plots).map((x) => x.plot);
  const base = plots.filter((p) => p.kind === 'plot' || p.kind === 'cp');
  const rows = filter === 'flagged' ? base.filter(hasFlags) : base;
  return [...rows].sort((a, b) => naturalCompare(String(a.number ?? '~'), String(b.number ?? '~')));
}

/** Ids drawn with the red outline: plots in any blocker or with flags. */
export function flaggedPlotIds(plots: DraftPlot[], blockers: Blocker[]): Set<string> {
  const ids = new Set<string>();
  for (const p of plots) if (hasFlags(p)) ids.add(p.id);
  for (const b of blockers) for (const id of blockerPlotIds(b)) ids.add(id);
  return ids;
}

// ─── Applying an E8 result (design 7.4) ──────────────────────────────────────

export type EditRequest = { plotId: string; deleted?: boolean };
export type ReviewData = { plots: DraftPlot[]; version: number; blockers: Blocker[] };

/**
 * Patches local state from the E8 response, no refetch. Version and blockers come
 * from `layout`, so the next edit sends the right expectedVersion.
 */
export function applyEditResult(state: ReviewData, req: EditRequest, res: PlotEditResponse): ReviewData {
  let plots = state.plots;
  if (req.deleted) {
    plots = plots.filter((p) => p.id !== req.plotId);
  } else if (res.plot) {
    const patch = res.plot;
    plots = plots.map((p) => (p.id === req.plotId ? { ...p, ...patch, id: p.id, poly: p.poly } : p));
  }
  if (Array.isArray(res.reflagged) && res.reflagged.length > 0) {
    const flagsById = new Map<string, PlotFlag[]>();
    for (const r of res.reflagged) {
      if (r && typeof r === 'object' && typeof r.id === 'string') flagsById.set(r.id, r.flags ?? []);
    }
    if (flagsById.size > 0) {
      plots = plots.map((p) => (flagsById.has(p.id) ? { ...p, flags: flagsById.get(p.id) } : p));
    }
  }
  return {
    plots,
    version: typeof res.layout?.version === 'number' ? res.layout.version : state.version,
    blockers: Array.isArray(res.layout?.blockers) ? res.layout!.blockers! : state.blockers,
  };
}

/**
 * What the screen does after a successful write. E25/E26 responses carry no plots
 * or reflagged list (the server recomputes flags), so patching locally would leave
 * stale amber outlines: reload E6.
 */
export function nextAfterEdit(kind: 'edit' | 'removeSheet' | 'retrySheet'): 'patch' | 'reloadE6' {
  return kind === 'edit' ? 'patch' : 'reloadE6';
}

export type PublishGate = {
  layoutState: LayoutState | string;
  blockers: Blocker[];
  busy: boolean;
  version: unknown;
  locked?: boolean;
  sheets?: Array<{ state?: string }>;
};

export function canPublish(g: PublishGate): boolean {
  if (g.layoutState !== 'review' || g.busy || g.locked) return false;
  if (g.blockers.length > 0) return false;
  if (typeof g.version !== 'number' || !Number.isInteger(g.version) || g.version < 0) return false;
  return !(g.sheets ?? []).some((s) => s.state === 'queued' || s.state === 'generating');
}

/** Sheet actions: Remove is hidden for the last sheet (use Discard) and outside review. */
export function sheetActions(layoutState: LayoutState | string, sheetCount: number): { retry: boolean; remove: boolean; discardInstead: boolean } {
  const retry = layoutState === 'generating' || layoutState === 'review';
  const remove = layoutState === 'review' && sheetCount > 1;
  return { retry, remove, discardInstead: layoutState === 'review' && sheetCount <= 1 };
}

// ─── Errors (design 9) ───────────────────────────────────────────────────────

export type EditorOp =
  | 'upload' | 'generate' | 'list' | 'get' | 'cancel' | 'edit' | 'publish' | 'discard' | 'retrySheet' | 'removeSheet';

export type EditorErrorInfo = {
  message: string;
  /** What to reload after this error. DUP_NUMBER and LAYOUT_PUBLISHING reload nothing. */
  reload: 'none' | 'E5' | 'E6';
  keepInput: boolean;
  /** Disable the write control for this long (ms). */
  disableMs: number;
  retryable: boolean;
  /** The whole screen is unusable for this project. */
  fatal?: 'unavailable' | 'forbidden';
  /** E4 only: the uploaded key is bad, drop it and upload that row again. */
  dropKey?: boolean;
  /** The request may have reached the server (network on send): reload before retrying. */
  ambiguous?: boolean;
};

export type EditorErrorInput = {
  status: number;
  code?: string | null;
  serverMessage?: string | null;
  retryAfterSeconds?: number | null;
};

const DEFAULT_WAIT_S = 60;
const QUOTA_DONE = /poori ho gayi/i;

const info = (message: string, extra: Partial<EditorErrorInfo> = {}): EditorErrorInfo => ({
  message, reload: 'none', keepInput: false, disableMs: 0, retryable: true, ...extra,
});

/**
 * Hinglish text and follow-up action for any editor failure. 429 is decided FIRST
 * by HTTP status, never by code: the limiter also answers code 'QUOTA' (with English
 * text) and plotMapApi.toPlotMapError takes body.code before anything else, so
 * trusting the code alone would show "daily limit over" for a plain rate limit.
 */
export function describeEditorError(op: EditorOp, e: EditorErrorInput): EditorErrorInfo {
  const { status } = e;
  const code = e.code ?? null;
  const msg = (e.serverMessage || '').trim();

  if (status === 429) {
    if (code === 'QUOTA' && QUOTA_DONE.test(msg)) {
      return info(msg, { retryable: false }); // real daily quota: server text, nothing to wait out here
    }
    const wait = e.retryAfterSeconds && e.retryAfterSeconds > 0 ? e.retryAfterSeconds : DEFAULT_WAIT_S;
    return info(`Bahut jaldi jaldi ho gaya, thodi der baad try karo (${wait} sec)`, {
      keepInput: true, disableMs: wait * 1000,
    });
  }

  if (status === 0) {
    const ambiguous = op === 'generate' || op === 'publish';
    return info('Network problem. Internet check karke dobara try karo.', {
      keepInput: true, ambiguous, reload: ambiguous ? 'E5' : 'none',
    });
  }

  // Upload mapping: by code when present, by HTTP status otherwise (design 9).
  if (op === 'upload') {
    if (code === 'TOO_LARGE' || status === 413) return info('Image 25 MB se badi hai.', { retryable: false });
    if (code === 'IMAGE_UNREADABLE' || status === 422) return info('Ye image padhi nahi ja saki. Dusri image daalo.', { retryable: false });
    if (code === 'PLOTMAP_NOT_AVAILABLE' || code === 'NOT_PLOT_PROJECT') {
      return info('Ye project plot map ke liye nahi hai', { fatal: 'unavailable', retryable: false });
    }
    if (status === 404) return info('Ye project plot map ke liye nahi hai', { fatal: 'unavailable', retryable: false });
    if (status === 409) return info('Ye project plot map ke liye nahi hai', { fatal: 'unavailable', retryable: false });
    if (status === 403) return info('Aapko is project mein upload ka adhikar nahi hai', { fatal: 'forbidden', retryable: false });
    if (status === 401) return info('Session khatam ho gaya. Dobara login karo.', { retryable: false });
    if (status === 400) return info(msg || 'Ye image upload nahi ho sakti.', { retryable: false });
    if (status >= 500) return info('Server par dikkat hai. Dobara try karo.');
    return info('Upload nahi hua. Dobara try karo.');
  }

  switch (code) {
    case 'PLOTMAP_NOT_AVAILABLE':
      return info('Plot map is project ke liye enabled nahi hai', { fatal: 'unavailable', retryable: false });
    case 'NOT_PLOT_PROJECT':
      return info('Ye project plot map ke liye nahi hai', { fatal: 'unavailable', retryable: false });
    case 'FORBIDDEN':
      return info('Aapko is kaam ka adhikar nahi hai', { fatal: 'forbidden', retryable: false });
    case 'LAYOUT_NOT_FOUND':
    case 'SHEET_NOT_FOUND':
      return info('Layout ya sheet ab nahi hai', { reload: 'E5' });
    case 'NOT_DRAFT':
      return info('Layout ab draft nahi hai. Refresh kar rahe hain.', { reload: 'E5' });
    case 'PLOT_NOT_FOUND':
      return info('Ye box ab nahi hai. Refresh kar rahe hain.', { reload: 'E6' });
    case 'INVALID_NUMBER':
      return info('Plot number sahi nahi hai (A-Z, 0-9, / aur - chalega).', { keepInput: true });
    case 'DUP_NUMBER':
      return info('Ye number is layout mein pehle se hai.', { keepInput: true }); // no reload: the typed text stays
    case 'LAYOUT_VERSION':
      return info(op === 'publish'
        ? 'Layout badal gaya hai. Dobara dekho aur phir publish karo.'
        : 'Layout update ho gaya, refresh kiya', { reload: 'E6', keepInput: true });
    case 'LAYOUT_PUBLISHING':
      return info('Layout publish ho raha hai, thodi der baad try karo', { keepInput: true, disableMs: 5000 });
    case 'PUBLISH_BLOCKED':
      return info('Pehle jo dikkatein dikh rahi hain unhe theek karo.', { reload: 'E6' });
    case 'BOOKED_PLOTS_UNMATCHED':
      return info(msg || 'Booked plots naye layout mein nahi mile. Unhe naye layout mein rakho, phir publish karo.', { retryable: false });
    case 'INVALID_AREA':
      return info('Area 0 se zyada honi chahiye', { keepInput: true });
    case 'INVALID_AREA_UNIT':
      return info('Unit chuno', { keepInput: true });
    case 'INVALID_KIND':
      return info('Type galat hai', { keepInput: true });
    case 'ALREADY_RUNNING':
      return info('Is project ka layout pehle se ban raha hai.', { reload: 'E5' });
    case 'TOO_MANY_SHEETS':
      return info('Sheets ki limit se zyada images hain.', { retryable: false });
    case 'IMAGE_TOO_SMALL':
      return info('Image bahut chhoti hai. Badi image daalo.', { retryable: false });
    case 'QUOTA':
      return info(op === 'retrySheet' ? 'Aaj ki sheets ki limit poori ho gayi' : 'Aaj ki limit poori ho gayi', { retryable: false });
    case 'GENERATOR_NOT_CONFIGURED':
      return info('Generator abhi available nahi hai');
    case 'JOB_START_FAILED':
      return info('Generator start nahi hua, dobara try karo');
    case 'INVALID_IMAGE_KEY':
      return info('Image sahi nahi mili, dobara upload karo', { dropKey: true });
    case 'INVALID_BODY':
      if (op === 'generate') return info('Image sahi nahi mili, dobara upload karo', { dropKey: true }); // duplicate imageKey
      if (op === 'removeSheet') return info('Ye aakhri sheet hai, poora layout discard karo', { retryable: false });
      if (op === 'edit' && /only plots have a number/i.test(msg)) {
        return info('Is box ka number nahi hota', { reload: 'E6', retryable: false });
      }
      if (op === 'edit' && isOldServerEditError(status, code, msg)) {
        return info('Ye edit abhi server par available nahi hai', { retryable: false });
      }
      break;
    default:
      break;
  }

  if (status === 401) return info('Session khatam ho gaya. Dobara login karo.', { retryable: false });
  if (status === 403) return info('Aapko is kaam ka adhikar nahi hai', { fatal: 'forbidden', retryable: false });
  if (status >= 500) return info('Server par dikkat hai. Thodi der baad try karo.');
  // Unknown code: the only place the raw server text is shown.
  return info(msg || 'Kuch gadbad hui. Dobara try karo.');
}

/** Convenience for the screens: reads status/code/text/Retry-After off a PlotMapError-like value. */
export function describeFromError(op: EditorOp, err: any): EditorErrorInfo {
  const data = err?.data ?? {};
  const serverMessage =
    typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : err?.message;
  return describeEditorError(op, {
    status: typeof err?.status === 'number' ? err.status : 0,
    code: err?.code ?? null,
    serverMessage,
    retryAfterSeconds: err?.retryAfterSeconds ?? null,
  });
}
