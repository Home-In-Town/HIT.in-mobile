// plotMapGate.ts: should a project surface show the "Plot Map kholo" entry?
// Previous behaviour: the map was reachable only from the owner's own Projects
// list and notification links, so a broker browsing another builder's property
// (group chat sheet, Project tab, marketplace) could never open it to book.
// Rule: a plot project (isPlotPropertyType) AND E1 answers 200. A non-plot
// project never calls E1. The answer is cached per slug for the session so a
// list of cards or re-opening a sheet costs one request, not one per render.
// Only definitive answers are cached: a network error is retried next time.
import { isPlotPropertyType } from './plotMap';
import { fetchPublicPlotMap, PlotMapError } from './plotMapApi';

const cache = new Map<string, Promise<boolean>>();

export function resetPlotMapGateCache(): void {
  cache.clear();
}

export function plotMapAvailable(
  slug: string | null | undefined,
  propertyType?: string | null,
  projectType?: string | null,
  fetcher: (slug: string) => Promise<unknown> = fetchPublicPlotMap,
): Promise<boolean> {
  if (!slug || !isPlotPropertyType(propertyType, projectType)) return Promise.resolve(false);
  const hit = cache.get(slug);
  if (hit) return hit;
  const p = fetcher(slug).then(
    () => true,
    (e) => {
      if (e instanceof PlotMapError && e.status === 404) return false; // definitive: no new-mode map
      cache.delete(slug);
      return false;
    },
  );
  cache.set(slug, p);
  return p;
}