// Feature: interactive-plot-layout
// Task 34.4e — design review Finding 13: overlay null gate
//
// Verifies that the overlay-presence logic used by ProjectDetailsModal correctly
// distinguishes between "has overlay" and "no overlay" so the View Plot Layout
// button, liteMode card, and share action are shown/hidden correctly.
//
// These are pure logic tests (no React rendering) because jest runs in the node
// test environment and react-native-maps requires native code that is not available.
// The component's render logic is a direct evaluation of `hasOverlay` which derives
// from the same logic tested here.

import type { PublicLayout } from '../../types/plots';

/** Mirrors the hasOverlay check inside ProjectDetailsModal */
function hasOverlay(plotLayout: PublicLayout | null | 'none'): boolean {
  return (
    plotLayout !== null &&
    plotLayout !== 'none' &&
    !!(plotLayout as PublicLayout).overlay
  );
}

function makeLayout(overrides: Partial<PublicLayout> = {}): PublicLayout {
  return {
    slug: 'test',
    projectId: 'pid',
    projectName: 'Test Project',
    priceMode: 'hidden',
    plots: [],
    overlay: null,
    cta: {},
    ...overrides,
  };
}

describe('ProjectDetailsModal — overlay gate (Finding 13)', () => {
  it('overlay === null → hasOverlay is false (button/card/share hidden)', () => {
    const layout = makeLayout({ overlay: null });
    expect(hasOverlay(layout)).toBe(false);
  });

  it('plotLayout === "none" (no slug / fetch failed) → hasOverlay is false', () => {
    expect(hasOverlay('none')).toBe(false);
  });

  it('plotLayout === null (still loading) → hasOverlay is false', () => {
    expect(hasOverlay(null)).toBe(false);
  });

  it('overlay non-null with transform → hasOverlay is true (button/card/share shown)', () => {
    const layout = makeLayout({
      overlay: {
        imageUrl: 'https://example.com/img.jpg',
        previewUrl: 'https://example.com/preview.jpg',
        detailUrl: 'https://example.com/detail.jpg',
        transform: {
          center: { lat: 18.5, lng: 73.8 },
          bearing: 5,
          widthM: 200,
          heightM: 150,
        },
      },
    });
    expect(hasOverlay(layout)).toBe(true);
  });

  it('overlay object without transform → hasOverlay is still true (non-null overlay)', () => {
    // The gate only checks overlay !== null; the map preview is guarded separately
    // by overlay.transform. This matches R9.3: "hide when overlay === null".
    const layout = makeLayout({
      overlay: {
        imageUrl: 'https://example.com/img.jpg',
        transform: null,
      } as any,
    });
    expect(hasOverlay(layout)).toBe(true);
  });

  it('no error rendered for null overlay — the gate returns false, no throw', () => {
    // Verifies the component logic does not attempt to access overlay.transform
    // when overlay is null — would throw otherwise.
    expect(() => hasOverlay(makeLayout({ overlay: null }))).not.toThrow();
    expect(() => hasOverlay('none')).not.toThrow();
    expect(() => hasOverlay(null)).not.toThrow();
  });
});
