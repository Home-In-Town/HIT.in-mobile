// plotBookingStatus.ts: the plots-vs-flats split for booking status, as pure functions.
//
// Rule: flats / apartments carry floor-and-flat unit availability (src/components/units);
// plots / lands carry NO flat units and take booking status only from the published
// layout plot map. Previous behaviour: every card and sheet showed `units` /
// `unitCounts` whatever the project was, so a plot project with 20 stale flat units
// (Vrindavan) showed a flat availability grid next to its plot layout.
//
// Classification is the read rule (propertySchema.isPlotProjectLike): projectType 'plot'
// (any case) OR a plot propertyType label. projectType alone is not trusted, because 14
// stored plots carry projectType 'flat'.
import { isPlotProjectLike } from './propertySchema';
import type { PlotMapPayload } from '../types/plotmap';

type TypeFields = { propertyType?: unknown; projectType?: unknown; type?: unknown } | null | undefined;

/** True for plot / land projects. Accepts both `projectType` and the mapped `type` field. */
export function isPlotLike(p: TypeFields): boolean {
  if (!p) return false;
  return isPlotProjectLike(p.propertyType, p.projectType ?? p.type);
}

/**
 * Units a project may show in a floor/flat grid. Flat projects keep theirs. Plot
 * projects get none, except legacy `kind: 'plot'` units on rooms that were set up
 * before the Layout Editor existed (those stay readable so nothing is lost).
 */
export function unitsForDisplay<U>(p: TypeFields, units: U[] | null | undefined): U[] {
  const list = Array.isArray(units) ? units.filter(Boolean) : [];
  if (!isPlotLike(p)) return list;
  return list.filter((u) => (u as { kind?: string }).kind === 'plot');
}

/** Flat-style vacant/booked counts for a card. Never offered for plots. */
export function unitCountsForCard<C>(p: TypeFields, counts: C | null | undefined): C | undefined {
  if (!counts || isPlotLike(p)) return undefined;
  return counts;
}

/** The setup doorway for new flat/plot unit grids is for flat projects only. */
export function canSetupFlatUnits(p: TypeFields): boolean {
  return !isPlotLike(p);
}

/**
 * Configuration fields a project may carry into a group inventory card ("Post to Group").
 * Previous behaviour: `bhkOptions` / `carpetAreaRange` were copied as-is, so a stored plot
 * with stale 3 BHK / 4 BHK printed "Configuration: 3 BHK" in the group. Plots send no BHK
 * and use their plot size text as the area instead.
 */
export function inventoryCardConfig(project: any): { bhkOptions: string[]; carpetAreaRange: string } {
  if (isPlotLike(project)) {
    const size = project?.plotSizeRange ?? project?.configuration?.plotSizeRange;
    return { bhkOptions: [], carpetAreaRange: typeof size === 'string' ? size : '' };
  }
  return {
    bhkOptions: Array.isArray(project?.bhkOptions) ? project.bhkOptions : [],
    carpetAreaRange: project?.carpetAreaRange || '',
  };
}

export type PlotBookingCounts = { available: number; booked: number; sold: number; total: number };
export type PlotBookingStatus =
  | { state: 'published'; counts: PlotBookingCounts }
  | { state: 'none' };

/**
 * Booking status of a plot project, from the published layout payload only.
 * No payload or no plot polygons = `none` ("Layout not published yet"); a fake
 * count is never invented.
 */
export function plotBookingStatusFromPayload(payload: PlotMapPayload | null | undefined): PlotBookingStatus {
  const plots = Array.isArray(payload?.plots) ? payload!.plots.filter((x) => x && x.kind === 'plot') : [];
  if (!payload || !plots.length) return { state: 'none' };
  const c = payload.counts;
  return {
    state: 'published',
    counts: {
      available: c?.available ?? 0,
      booked: c?.booked ?? 0,
      sold: c?.sold ?? 0,
      total: c?.plots ?? plots.length,
    },
  };
}

export const LAYOUT_NOT_PUBLISHED_LABEL = 'Layout not published yet';
