// layoutEditorEntry.ts: pure helpers for the optional "Layout Editor" section at the
// bottom of the plot / land upload form (app/(dashboard)/add-project.tsx).
//
// The section reuses the existing native editor (layout-editor.tsx: insert layout
// image(s), generate the plot map, check & fix, publish). It is skippable and can be
// done later from the project. It is never offered for flats / apartments.
import type { LayoutListItem, LayoutState } from '../types/plotmapEditor';

export type LayoutRowState = 'none' | 'generating' | 'review' | 'published';

/** Section is for plot / land projects only; flats never see it. */
export function showLayoutEditorSection(isPlotFamily: boolean): boolean {
  return !!isPlotFamily;
}

/**
 * One state for the form row from the project's layout list (E5). The live layout
 * wins; otherwise the newest layout that is still in progress; failed / archived
 * layouts count as "none" because the user has nothing to review or publish.
 */
export function layoutRowState(layouts: LayoutListItem[] | null | undefined): LayoutRowState {
  const list = Array.isArray(layouts) ? layouts.filter(Boolean) : [];
  if (list.some((l) => l.state === 'published' || l.isLive)) return 'published';
  const open = (st: LayoutState) => list.some((l) => l.state === st);
  if (open('review')) return 'review';
  if (open('generating')) return 'generating';
  return 'none';
}

export const LAYOUT_ROW_LABEL: Record<LayoutRowState, string> = {
  none: 'No layout yet. You can skip this and add it later.',
  generating: 'Plot map is being generated…',
  review: 'Plot map is ready to check & fix, then publish.',
  published: 'Layout published. Booking status comes from this map.',
};
