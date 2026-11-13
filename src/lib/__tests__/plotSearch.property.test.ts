// Feature: interactive-plot-layout, Property 41: Plot search
// Cross-repo seam: matches web p41-search.test.mjs invariants.

import * as fc from 'fast-check';
import { searchPlots, normalisePlotNumber } from '../plotLayout';
import type { LayoutPlot } from '../../types/plots';
import fixture from '../fixtures/plot-panel-fixture.json';

function makePlot(plotNumber: string): LayoutPlot {
  return {
    id: plotNumber,
    plotNumber,
    status: 'available',
    areaSqm: 50,
    path: [
      { lat: 18.5, lng: 73.8 },
      { lat: 18.5, lng: 73.81 },
      { lat: 18.51, lng: 73.81 },
    ],
  };
}

// ─── Cross-repo golden fixture ────────────────────────────────────────────────

describe('normalisePlotNumber — cross-repo golden fixture (web parity)', () => {
  it('"12a" → "12A"', () => {
    expect(normalisePlotNumber('12a')).toBe('12A');
  });
  it('"abc123!@#" → "ABC123"', () => {
    expect(normalisePlotNumber('abc123!@#')).toBe('ABC123');
  });
  it('"" → ""', () => {
    expect(normalisePlotNumber('')).toBe('');
  });
  it('21-char string → null', () => {
    expect(normalisePlotNumber('aaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });
});

describe('searchPlots — empty query always returns []', () => {
  it('empty string query returns []', () => {
    const plots = [makePlot('A1'), makePlot('B2')];
    expect(searchPlots(plots, '')).toEqual([]);
  });

  it('whitespace-only query returns []', () => {
    const plots = [makePlot('A1'), makePlot('B2')];
    expect(searchPlots(plots, '   ')).toEqual([]);
  });

  it('all-symbol query returns []', () => {
    const plots = [makePlot('A1'), makePlot('B2')];
    expect(searchPlots(plots, '!!!')).toEqual([]);
  });
});

// ─── Property-based invariants ────────────────────────────────────────────────

describe('searchPlots — invariants (fast-check >= 100 runs)', () => {
  it('every returned plot number starts with the normalised query', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 10 }).map((s) => makePlot(s.toUpperCase())),
          { minLength: 0, maxLength: 20 },
        ),
        fc.string({ minLength: 1, maxLength: 5 }),
        (plots, query) => {
          const results = searchPlots(plots, query);
          const q = normalisePlotNumber(query.trim());
          for (const p of results) {
            const pn = normalisePlotNumber(p.plotNumber ?? '');
            expect(pn).toBeTruthy();
            if (q) {
              expect(pn!.startsWith(q)).toBe(true);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('empty query always returns []', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ maxLength: 10 }).map((s) => makePlot(s)),
          { minLength: 0, maxLength: 10 },
        ),
        (plots) => {
          expect(searchPlots(plots, '')).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('chars outside [A-Z0-9/-] in query are stripped; if result empty → []', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ maxLength: 10 }).map((s) => makePlot(s)),
          { maxLength: 10 },
        ),
        // Generate a query with only special chars that will normalise to ''
        fc.stringMatching(/^[^A-Za-z0-9\/-]*$/).filter((s) => s.length > 0),
        (plots, query) => {
          const results = searchPlots(plots, query);
          expect(results).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('normalisePlotNumber result (when non-null) matches /^[A-Z0-9\\/-]{1,20}$/', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 30 }),
        (raw) => {
          const result = normalisePlotNumber(raw);
          if (result !== null && result !== '') {
            expect(result).toMatch(/^[A-Z0-9\/-]{1,20}$/);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
