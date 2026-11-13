// Feature: interactive-plot-layout, Property 39: Plot detail panel content
// Cross-repo seam: asserts identical output to web plotViewer.mjs for all
// vectors in src/lib/fixtures/plot-panel-fixture.json.

import * as fc from 'fast-check';
import {
  formatPanelLines,
  formatAreaSqFt,
  formatWhatsAppText,
  SQFT_PER_SQM,
} from '../plotLayout';
import type { LayoutPlot, PublicLayout } from '../../types/plots';
import fixture from '../fixtures/plot-panel-fixture.json';

// ─── Cross-repo golden vectors ────────────────────────────────────────────────

describe('plotPanel — cross-repo golden fixture (web parity)', () => {
  it('formatAreaSqFt(50) === "537.20 sq ft"', () => {
    const vec = fixture.formatAreaSqFt[0];
    expect(formatAreaSqFt(vec.input as number)).toBe(vec.expected);
  });

  it('formatAreaSqFt(0) === null', () => {
    const vec = fixture.formatAreaSqFt[1];
    expect(formatAreaSqFt(vec.input as null)).toBe(null);
  });

  it('formatAreaSqFt(null) === null', () => {
    const vec = fixture.formatAreaSqFt[2];
    expect(formatAreaSqFt(null)).toBe(null);
  });

  it('formatWhatsAppText matches fixture', () => {
    const vec = fixture.formatWhatsAppText[0];
    expect(formatWhatsAppText(vec.projectName, vec.plotNumber)).toBe(vec.expected);
  });
});

// ─── Property-based invariants ────────────────────────────────────────────────

function makePlot(overrides: Partial<LayoutPlot> = {}): LayoutPlot {
  return {
    id: 'p1',
    plotNumber: 'A1',
    status: 'available',
    areaSqm: 50,
    price: 500000,
    path: [
      { lat: 18.5, lng: 73.8 },
      { lat: 18.5, lng: 73.81 },
      { lat: 18.51, lng: 73.81 },
    ],
    ...overrides,
  };
}

function makeLayout(overrides: Partial<PublicLayout> = {}): PublicLayout {
  return {
    slug: 'test-project',
    projectId: 'pid1',
    projectName: 'Green Park',
    priceMode: 'per-plot',
    plots: [],
    overlay: null,
    cta: { whatsappNumber: '919876543210', projectName: 'Green Park' },
    ...overrides,
  };
}

describe('formatPanelLines — invariants (fast-check >= 100 runs)', () => {
  it('never returns a line containing "undefined", "null", "NaN", or "0 sq ft"', () => {
    fc.assert(
      fc.property(
        fc.record({
          areaSqm: fc.oneof(fc.constant(null), fc.constant(0), fc.float({ min: 0, max: 1000, noNaN: true })),
          price: fc.oneof(fc.constant(null), fc.constant(0), fc.integer({ min: 0, max: 100_000_000 })),
          plotNumber: fc.string({ maxLength: 20 }),
          status: fc.constantFrom('available', 'booked', 'sold', 'on-hold') as fc.Arbitrary<LayoutPlot['status']>,
        }),
        fc.record({
          priceMode: fc.constantFrom('per-plot', 'per-sqft', 'hidden') as fc.Arbitrary<PublicLayout['priceMode']>,
          pricePerSqFt: fc.oneof(fc.constant(null), fc.float({ min: 0, max: 100000, noNaN: true })),
        }),
        (plotOverrides, layoutOverrides) => {
          const plot = makePlot(plotOverrides);
          const layout = makeLayout(layoutOverrides);
          const lines = formatPanelLines(plot, layout);
          const vals = Object.values(lines).filter((v): v is string => v !== null);
          for (const val of vals) {
            expect(val).not.toContain('undefined');
            expect(val).not.toContain('NaN');
            // "0 sq ft" check: the value must not be a zero-area string.
            // We check for the pattern "0 sq ft" only when it's the whole area
            // string or starts with "0." — "30.00 sq ft" is valid.
            if (val.endsWith(' sq ft')) {
              const num = parseFloat(val);
              expect(num).toBeGreaterThan(0);
            }
            // 'null' as a string must never appear
            expect(val).not.toBe('null');
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('areaSqFt is null when areaSqm <= 0 or null', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant(null), fc.constant(0), fc.float({ min: -1000, max: 0, noNaN: true })),
        (areaSqm) => {
          const plot = makePlot({ areaSqm: areaSqm as number | null });
          const layout = makeLayout();
          const lines = formatPanelLines(plot, layout);
          expect(lines.areaSqFt).toBeNull();
          expect(lines.areaSqM).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('WhatsApp text always starts with "Namaste, " when cta.whatsappNumber is set', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 30 }),
        fc.string({ minLength: 1, maxLength: 10 }),
        (projectName, plotNumber) => {
          const text = formatWhatsAppText(projectName, plotNumber);
          expect(text.startsWith('Namaste, ')).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('priceLine is null when priceMode is hidden', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 1, max: 1000, noNaN: true }),
        fc.integer({ min: 1, max: 100_000_000 }),
        (areaSqm, price) => {
          const plot = makePlot({ areaSqm, price });
          const layout = makeLayout({ priceMode: 'hidden' });
          const lines = formatPanelLines(plot, layout);
          expect(lines.priceLine).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });
});
