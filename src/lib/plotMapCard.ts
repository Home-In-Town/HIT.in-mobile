// Pure helpers for the floating plot card (PlotMapSheet) and keeping the selected
// plot clear of it.
//
// Previous behaviour: tapping a plot opened a modal sheet with a full-screen dark
// backdrop, so the map could not be panned or tapped until it was closed.

/** At or above this window width the card docks bottom-right instead of full width. */
export const WIDE_CARD_W = 340;
export const WIDE_BREAKPOINT = 720;
export const isWideCard = (windowW: number): boolean => windowW >= WIDE_BREAKPOINT;

export type CardSelection = { selectedId: string | null; open: boolean };

/** A tap result: a plot opens the card (or updates it in place), empty map closes it. */
export function pickSelection(id: string | null): CardSelection {
  return { selectedId: id, open: !!id };
}

/**
 * Pan (dx, dy in px) that brings a plot's on-screen box clear of the area the card
 * covers (`bottom` px from the bottom, `right` px from the right), with `margin`.
 * Zero when it is already clear. If the plot is taller or wider than the free area,
 * its top/left edge wins so the plot's start stays visible.
 */
export function panClearOfCard(
  box: { left: number; top: number; right: number; bottom: number },
  view: { w: number; h: number },
  cover: { bottom: number; right: number },
  margin = 12,
): { dx: number; dy: number } {
  const freeBottom = view.h - cover.bottom - margin;
  const freeRight = view.w - cover.right - margin;
  let dy = 0; let dx = 0;
  if (cover.bottom > 0 && box.bottom > freeBottom) dy = freeBottom - box.bottom;
  if (cover.right > 0 && box.right > freeRight) dx = freeRight - box.right;
  if (box.top + dy < margin) dy = margin - box.top;
  if (box.left + dx < margin) dx = margin - box.left;
  return { dx, dy };
}
