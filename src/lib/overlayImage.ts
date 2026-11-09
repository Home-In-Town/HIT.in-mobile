// chooseOverlayImage — which copy of the layout image the mobile viewer loads
// into the Android GroundOverlay (interactive-plot-layout D10, R21.3, R21.7).
//
// WHY copies at all: the full Layout_Image can be 8192² px, which needs ~256 MB
// as an ARGB texture and blows past common GPU texture limits; 4096² needs
// ~64 MB. So the phone starts on the Preview_Copy (≤ 2048 px) and switches to
// the Detail_Copy (≤ 4096 px) only when zoomed in enough that the preview would
// look soft — "one preview pixel covers more than one device pixel". It NEVER
// requests image.url except the one legacy case where both copies are null
// (an overlay saved before this feature); that is today's branch behaviour and
// the only time the full bitmap is loaded.
//
// Pure and dependency-free: the screen computes `overlayWidthPx` from
// onRegionChangeComplete and the device width, tracks which copies have failed,
// and asks this function what the <Overlay image> uri should be.

export interface OverlayImageInput {
  /** The 3 candidate URLs from the public layout (previewUrl/detailUrl null for a legacy overlay). */
  previewUrl: string | null;
  detailUrl: string | null;
  fullUrl: string;
  /** Preview copy's natural pixel width, if known (imageSize is the FULL image; the preview is ≤ 2048). */
  previewWidthPx: number | null;
  /** On-screen width of the overlay in device pixels at the current zoom (design D10). */
  overlayWidthPx: number;
  /** Set once Image.prefetch(detailUrl) has resolved, so the swap never shows a blank flash (R21.3). */
  detailReady: boolean;
  /** R21.7: a copy that failed to load is never chosen again this session. */
  previewFailed: boolean;
  detailFailed: boolean;
}

/**
 * The uri to put on <Overlay image>, or null when nothing can be shown
 * ("Layout not available", map + plots still visible — R21.7 "both fail").
 *
 * Decision order:
 *  1. Legacy overlay (no preview AND no detail): the full image, once. The only
 *     path that ever loads image.url.
 *  2. Otherwise prefer the Preview_Copy. Switch to the Detail_Copy only when
 *     zoomed in (one preview px < one device px) AND the detail has prefetched
 *     (R21.3, no blank flash).
 *  3. Fallbacks (R21.7): preview failed → the detail directly (even if not
 *     "zoomed in", it is the only copy left); detail failed → stay on preview;
 *     both failed → null. Never image.url in any of these — a failed copy does
 *     not re-open the memory risk the copies exist to avoid.
 */
export function chooseOverlayImage(input: OverlayImageInput): string | null {
  const {
    previewUrl, detailUrl, fullUrl, previewWidthPx, overlayWidthPx,
    detailReady, previewFailed, detailFailed,
  } = input;

  const hasPreview = !!previewUrl && !previewFailed;
  const hasDetail = !!detailUrl && !detailFailed;

  // 1. Legacy: both copies absent (null). Fall back to the full image once.
  //    A copy that merely FAILED does not count as "absent" here — that would
  //    reopen the texture-memory risk; it is handled by the null return below.
  if (!previewUrl && !detailUrl) {
    return fullUrl || null;
  }

  // 3a. Both usable copies gone → not available.
  if (!hasPreview && !hasDetail) return null;

  // 3b. Preview gone but detail present → load the detail directly.
  if (!hasPreview && hasDetail) return detailUrl;

  // 3c. Detail gone (or not yet prefetched) → stay on the preview.
  if (hasPreview && !hasDetail) return previewUrl;

  // 2. Both present: zoom test decides. One preview pixel covers more than one
  //    device pixel when the overlay is drawn wider on screen than the preview
  //    is in pixels. previewWidthPx unknown → stay on preview until it loads.
  const zoomedIn = !!previewWidthPx && previewWidthPx > 0 && overlayWidthPx / previewWidthPx > 1;
  if (zoomedIn && detailReady) return detailUrl;
  return previewUrl;
}
