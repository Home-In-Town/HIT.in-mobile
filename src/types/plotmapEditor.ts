// Types for the native Layout Editor (design 4 / 5.2). Shapes follow the backend
// GenerationService.get/list. Every field the server may omit is optional, because
// the detector adds fields over time (e.g. sheet.quality, sheet.viewport) and the
// app must not crash on an older or newer response.
import type { PlotKind, PlotMapPlot } from './plotmap';

export type LayoutState = 'generating' | 'review' | 'published' | 'failed' | 'archived';
export type SheetState = 'queued' | 'generating' | 'done' | 'failed';

export interface LayoutFailure {
  code?: string;
  message?: string;
}

export interface QualityCheck {
  code?: string;
  ok?: boolean;
  message?: string;
}

export interface SheetQuality {
  score?: number;
  grade?: string;
  checks?: QualityCheck[];
}

export interface SheetWarning {
  code?: string;
  message?: string;
}

export interface LayoutSheet {
  idx: number;
  name?: string;
  state?: SheetState;
  imageKey?: string;
  image?: { url: string; w: number; h: number };
  failure?: LayoutFailure | null;
  warnings?: SheetWarning[];
  quality?: SheetQuality;
  /** Optional crop of the drawing, normalised [x0, y0, x1, y1]. */
  viewport?: [number, number, number, number];
}

export interface LayoutStats {
  plots?: number;
  available?: number;
  booked?: number;
  sold?: number;
  [k: string]: unknown;
}

/** One E5 item. `failure` is NOT part of E5; the screen fills it from one E6 read. */
export interface LayoutListItem {
  id: string;
  state: LayoutState;
  isDraft?: boolean;
  isLive?: boolean;
  createdAt?: string;
  version?: number;
  sheetCount?: number;
  stats?: LayoutStats;
  failure?: LayoutFailure | null;
}

export interface LayoutLimits {
  maxSheets?: number;
  maxPlotsPerSheet?: number;
}

export interface LayoutDetail {
  id: string;
  state: LayoutState;
  version: number;
  isLive?: boolean;
  elapsedSec?: number;
  sheets?: LayoutSheet[];
  generation?: { failure?: LayoutFailure | null; elapsedSec?: number } | null;
}

/** A flag is a code string, or an object carrying the code. */
export type PlotFlag = string | { code: string; message?: string };

/** Plot of a draft (state === 'review'). Same geometry as the viewer plot, plus flags. */
export interface DraftPlot extends PlotMapPlot {
  flags?: PlotFlag[];
  conf?: { geometry?: number; number?: number; area?: number };
  provenance?: string;
}

export interface Blocker {
  code: string;
  message?: string;
  /** Plots the blocker is about, when the server lists them. */
  plotIds?: string[];
  sheet?: number;
  /** SHEET_FAILED lists the failed sheet indexes. */
  sheets?: number[];
  count?: number;
}

export interface GetLayoutResponse {
  layout: LayoutDetail;
  /** Draft shape with `flags` only when state === 'review'. */
  plots?: DraftPlot[];
  blockers?: Blocker[];
}

export interface ListLayoutsResponse {
  layouts: LayoutListItem[];
  limits?: LayoutLimits;
}

export interface GenerateResponse {
  layoutId: string;
  runId?: string;
  runIds?: string[];
  state?: 'generating';
  sheets?: Array<{ idx: number; state?: SheetState }>;
  warnings?: SheetWarning[];
}

export type PlotAreaUnit = 'sqm' | 'sqft' | 'sqyd';

/** Exactly one of these per E8 call (the server answers INVALID_BODY otherwise). */
export type PlotEdit =
  | { number: string }
  | { deleted: true }
  | { kind: PlotKind }
  | { area: number; areaUnit?: PlotAreaUnit };

export interface PlotEditResponse {
  plot?: Partial<DraftPlot> & { id?: string };
  /** Plots whose flags changed because of this edit. Shape is read defensively. */
  reflagged?: Array<{ id: string; flags?: PlotFlag[] } | string>;
  layout?: { version: number; blockers?: Blocker[] };
}

export interface PublishResponse {
  published?: boolean;
  layoutId?: string;
  carried?: { plots?: number; bookings?: number };
  changed?: boolean;
}

export interface UploadResult {
  fileKey: string;
  fileUrl?: string;
  width?: number;
  height?: number;
}
