// plotLayoutCard.ts: show/hide logic and data for the "Plot Layout" preview card
// on the property detail sheet.
//
// Previous behaviour: the detail hero showed the owner's raw cover (often the full
// sheet with the S.No / Plot No / Area table, certificate text and stamp), so a
// buyer or broker could not see the plot layout itself without opening the map.
// Rule: a plot project with a published plot map gets a card with the cropped
// drawing, coloured plots and counts. Anything else (not a plot project, 404
// PLOTMAP_NOT_AVAILABLE, any other error, an unusable payload) hides the card
// silently; the page never shows an error for it.
// One request per slug per session: definitive answers (map or 404) are cached,
// transient errors are evicted so the next open retries.
import { isPlotPropertyType, plotsForSheet } from './plotMap';
import { fetchPublicPlotMap, PlotMapError } from './plotMapApi';
import { computeViewport, type Box } from './plotMapViewport';
import type { PlotMapPayload, PlotMapPlot } from '../types/plotmap';

export type PlotLayoutPreview = {
  imageUrl: string;
  imageW: number;
  imageH: number;
  plots: PlotMapPlot[];
  viewport: Box;
  counts: { available: number; booked: number; sold: number; total: number };
};

const cache = new Map<string, Promise<PlotMapPayload | null>>();

export function resetPlotLayoutCardCache(): void {
  cache.clear();
}

/** Pure: turn a payload into what the card draws, or null when it cannot draw anything. */
export function buildPlotLayoutPreview(payload: PlotMapPayload | null | undefined): PlotLayoutPreview | null {
  if (!payload || !payload.image || typeof payload.image.url !== 'string' || !payload.image.url) return null;
  const { w, h } = payload.image;
  if (!(w > 0) || !(h > 0)) return null;
  // Sheet 0 only: payload.image is sheet 0's, so another sheet's polygons would land on it.
  const plots = plotsForSheet(Array.isArray(payload.plots) ? payload.plots : [], 0);
  if (!plots.some((p) => p.kind === 'plot')) return null;
  const sheet0 = payload.sheets?.find((x) => x.idx === 0);
  const c = payload.counts;
  const plotCount = plots.filter((p) => p.kind === 'plot').length;
  return {
    imageUrl: payload.image.url,
    imageW: w,
    imageH: h,
    plots,
    viewport: computeViewport(plots, sheet0?.viewport, payload.viewport),
    counts: {
      available: c?.available ?? 0,
      booked: c?.booked ?? 0,
      sold: c?.sold ?? 0,
      total: c?.plots ?? plotCount,
    },
  };
}

/** Resolves the payload when the card should show, null in every other case. Never rejects. */
export function loadPlotLayoutPayload(
  slug: string | null | undefined,
  propertyType?: string | null,
  projectType?: string | null,
  fetcher: (slug: string) => Promise<PlotMapPayload> = fetchPublicPlotMap,
): Promise<PlotMapPayload | null> {
  if (!slug || !isPlotPropertyType(propertyType, projectType)) return Promise.resolve(null);
  const hit = cache.get(slug);
  if (hit) return hit;
  let p: Promise<PlotMapPayload | null>;
  try {
    p = fetcher(slug).then(
      (data) => data ?? null,
      (e) => {
        // 404 is definitive (no new-mode map); keep it cached. Anything else is retried next open.
        if (!(e instanceof PlotMapError && e.status === 404)) cache.delete(slug);
        return null;
      },
    );
  } catch {
    return Promise.resolve(null);
  }
  cache.set(slug, p);
  return p;
}

export async function loadPlotLayoutPreview(
  slug: string | null | undefined,
  propertyType?: string | null,
  projectType?: string | null,
  fetcher?: (slug: string) => Promise<PlotMapPayload>,
): Promise<PlotLayoutPreview | null> {
  const payload = await loadPlotLayoutPayload(slug, propertyType, projectType, fetcher);
  return buildPlotLayoutPreview(payload);
}
