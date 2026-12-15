// plotCardImage.ts: what the IMAGE of a property card shows, and where tapping it goes.
//
// Previous behaviour: every property card drew the owner's cover photo. For a plot
// that is often the raw layout sheet (S.No / Plot No / Area table, stamps) or a
// house photo, so a buyer could not see the plots, and tapping the image only
// opened the details. Rule now:
//   - plot / land with a published plot map  -> live layout preview, tap opens the Plot Map
//   - plot / land with NO published layout   -> cover photo + "Layout coming soon" tag;
//                                               tap opens the Plot Map (it shows its own
//                                               "not available" state), or the Layout Editor
//                                               for the project owner / editor
//   - flats and everything else              -> cover photo, unchanged
// Classification is plotBookingStatus.isPlotLike (propertyType wins; projectType alone
// is not trusted). Pure so jest can pin it.
import { fetchPublicPlotMap } from './plotMapApi';
import { isPlotLike } from './plotBookingStatus';
import { can, projectCtx, type PermUser, type ProjectLike } from './permissions';
import type { PlotLayoutPreview } from './plotLayoutCard';
import type { PlotMapPayload } from '../types/plotmap';

export type CardImageMode = 'cover' | 'loading' | 'preview' | 'cover-tag';

export const LAYOUT_COMING_SOON_LABEL = 'Layout coming soon';

export function cardImageMode(opts: {
  plotLike: boolean;
  /** The lookup for this card is still in flight. */
  loading: boolean;
  /** Null when there is no published map (404, error, unusable payload). */
  preview: PlotLayoutPreview | null;
}): CardImageMode {
  if (!opts.plotLike) return 'cover';
  if (opts.loading) return 'loading';
  return opts.preview ? 'preview' : 'cover-tag';
}

export type CardImageTarget =
  | { pathname: '/(dashboard)/plot-map'; params: { slug?: string; projectId?: string } }
  | { pathname: '/(dashboard)/layout-editor'; params: { projectId: string; name?: string } };

/**
 * Where a tap on the card image goes, or null when the image is not a separate
 * target (flat cards, or while a plot card is still loading) and the tap falls
 * through to the card.
 */
export function cardImageTarget(
  mode: CardImageMode,
  p: { slug?: string | null; projectId?: string | null; name?: string | null; canEditLayout?: boolean },
): CardImageTarget | null {
  if (mode === 'cover' || mode === 'loading') return null;
  const slug = p.slug || undefined;
  const projectId = p.projectId || undefined;
  if (mode === 'cover-tag' && p.canEditLayout && projectId) {
    return { pathname: '/(dashboard)/layout-editor', params: { projectId, ...(p.name ? { name: p.name } : {}) } };
  }
  if (!slug && !projectId) return null;
  return { pathname: '/(dashboard)/plot-map', params: { ...(slug ? { slug } : {}), ...(projectId ? { projectId } : {}) } };
}

/** "Available 33 / 33" chip text; `compact` ("33/33 avail.") is for narrow image boxes. */
export function previewChipText(counts: { available: number; total: number }, compact = false): string {
  return compact ? `${counts.available}/${counts.total} avail.` : `Available ${counts.available} / ${counts.total}`;
}

/** Owner side (owner, co-captain, admin) or the assigned agent may open the Layout Editor. */
export function canEditLayoutOf(user: PermUser, project: ProjectLike): boolean {
  return can(user, 'layout.edit', projectCtx(user, project));
}

export function isPlotCard(p: { propertyType?: unknown; projectType?: unknown } | null | undefined): boolean {
  return isPlotLike(p);
}

// ── Request throttle ────────────────────────────────────────────────────────
// loadPlotLayoutPayload already caches and de-duplicates per slug. A long list can
// still mount many different plot cards at once, so the fetches themselves are
// queued: at most MAX_IN_FLIGHT plot-map requests run together.
const MAX_IN_FLIGHT = 3;
let inFlight = 0;
const waiting: Array<() => void> = [];

function release(): void {
  inFlight -= 1;
  const next = waiting.shift();
  if (next) next();
}

export function throttledFetchPlotMap(
  slug: string,
  fetcher: (slug: string) => Promise<PlotMapPayload> = fetchPublicPlotMap,
): Promise<PlotMapPayload> {
  return new Promise<PlotMapPayload>((resolve, reject) => {
    const run = () => {
      inFlight += 1;
      Promise.resolve().then(() => fetcher(slug)).then(resolve, reject).finally(release);
    };
    if (inFlight < MAX_IN_FLIGHT) run();
    else waiting.push(run);
  });
}
