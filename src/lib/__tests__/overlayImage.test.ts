// Feature: interactive-plot-layout, Property 45: Overlay image selection
//
// Invariants for chooseOverlayImage (D10, R21.3, R21.7). fast-check is not
// installed in this worktree and the plan forbids adding it here, so this is an
// exhaustive table over the decision inputs plus a check driven by the shared
// public-overlay fixture (the same fixture the backend and web image-selection
// tests read), rather than a fast-check generator. Every invariant the property
// would assert is covered by a concrete row.
import * as fs from 'fs';
import * as path from 'path';
import { chooseOverlayImage, type OverlayImageInput } from '../overlayImage';

const PREVIEW = 'https://cdn/p.webp';
const DETAIL = 'https://cdn/d.webp';
const FULL = 'https://cdn/full.png';

const base = (over: Partial<OverlayImageInput>): OverlayImageInput => ({
  previewUrl: PREVIEW,
  detailUrl: DETAIL,
  fullUrl: FULL,
  previewWidthPx: 2048,
  overlayWidthPx: 1000,
  detailReady: false,
  previewFailed: false,
  detailFailed: false,
  ...over,
});

describe('chooseOverlayImage — image selection (Property 45)', () => {
  it('prefers the preview when not zoomed in', () => {
    expect(chooseOverlayImage(base({ overlayWidthPx: 1000 }))).toBe(PREVIEW);
  });

  it('switches to the detail only when zoomed in AND prefetched', () => {
    // Zoomed in: on-screen width (3000) > preview width (2048).
    expect(chooseOverlayImage(base({ overlayWidthPx: 3000, detailReady: true }))).toBe(DETAIL);
    // Zoomed in but not prefetched yet → stay on preview (R21.3, no blank flash).
    expect(chooseOverlayImage(base({ overlayWidthPx: 3000, detailReady: false }))).toBe(PREVIEW);
  });

  it('never returns the full image while a copy exists', () => {
    const everyCopyState: OverlayImageInput[] = [];
    for (const overlayWidthPx of [100, 2048, 5000]) {
      for (const detailReady of [false, true]) {
        for (const previewFailed of [false, true]) {
          for (const detailFailed of [false, true]) {
            everyCopyState.push(base({ overlayWidthPx, detailReady, previewFailed, detailFailed }));
          }
        }
      }
    }
    for (const input of everyCopyState) {
      // Both copies present in the URLs; only legacy (both null) may yield FULL.
      expect(chooseOverlayImage(input)).not.toBe(FULL);
    }
  });

  it('legacy overlay (both copies null) falls back to the full image once', () => {
    expect(chooseOverlayImage(base({ previewUrl: null, detailUrl: null }))).toBe(FULL);
    // A legacy overlay with no full url either → nothing to show.
    expect(chooseOverlayImage(base({ previewUrl: null, detailUrl: null, fullUrl: '' }))).toBeNull();
  });

  it('R21.7 fallbacks: preview fail → detail, detail fail → preview, both fail → null', () => {
    expect(chooseOverlayImage(base({ previewFailed: true, overlayWidthPx: 100 }))).toBe(DETAIL);
    expect(chooseOverlayImage(base({ detailFailed: true, overlayWidthPx: 5000, detailReady: true }))).toBe(PREVIEW);
    expect(chooseOverlayImage(base({ previewFailed: true, detailFailed: true }))).toBeNull();
  });

  it('a failed copy never reopens the full image (texture-memory safety)', () => {
    expect(chooseOverlayImage(base({ previewFailed: true, detailFailed: true }))).toBeNull();
  });

  it('unknown preview width stays on the preview (cannot decide the zoom yet)', () => {
    expect(chooseOverlayImage(base({ previewWidthPx: null, overlayWidthPx: 999999, detailReady: true }))).toBe(PREVIEW);
  });

  describe('driven by the shared public-overlay fixture', () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'fixtures', 'public-overlay.v1.json'), 'utf8'),
    );
    const byId = (id: string) => fixture.cases.find((c: any) => c.id === id).overlay;

    it('new overlay (preview + detail set) is driven by preview/detail, never full', () => {
      const ov = byId('new');
      const input = base({ previewUrl: ov.previewUrl, detailUrl: ov.detailUrl, fullUrl: ov.image.url });
      expect(chooseOverlayImage({ ...input, overlayWidthPx: 100 })).toBe(ov.previewUrl);
      expect(chooseOverlayImage({ ...input, overlayWidthPx: 5000, detailReady: true })).toBe(ov.detailUrl);
      expect(chooseOverlayImage(input)).not.toBe(ov.image.url);
    });

    it('legacy overlay (preview + detail null) falls back to the full image', () => {
      const ov = byId('legacy');
      expect(ov.previewUrl).toBeNull();
      expect(ov.detailUrl).toBeNull();
      const input = base({ previewUrl: ov.previewUrl, detailUrl: ov.detailUrl, fullUrl: ov.image.url });
      expect(chooseOverlayImage(input)).toBe(ov.image.url);
    });
  });
});
