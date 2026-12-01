import {
  inventoryCardConfig, canSetupFlatUnits, isPlotLike, plotBookingStatusFromPayload, unitCountsForCard, unitsForDisplay,
} from '../plotBookingStatus';

const flatUnit = { _id: 'u1', kind: 'flat' };
const flatUnitNoKind = { _id: 'u2' };
const plotUnit = { _id: 'p1', kind: 'plot' };
const counts = { available: 3, booked: 1, sold: 0, onHold: 0, total: 4 };

describe('isPlotLike (read rule: propertyType OR projectType, case-insensitive)', () => {
  it.each([
    [{ propertyType: 'Residential Plot', projectType: 'flat' }, true], // stored plot with projectType 'flat'
    [{ propertyType: 'Farm Land', projectType: 'Plot' }, true],
    [{ propertyType: 'Apartment / Flat', projectType: 'plot' }, true],
    [{ propertyType: 'Commercial Plot / Land' }, true],
    [{ propertyType: 'Residential + Commercial Plot' }, true],
    [{ type: 'plot' }, true], // mapped Project shape
    [{ propertyType: 'Apartment / Flat', projectType: 'flat' }, false],
    [{ propertyType: 'Villa' }, false],
    [{ propertyType: 'Plotted Development' }, false], // exact label, never a substring
    [{ propertyType: 'Farm House' }, false],
    [{}, false],
    [null, false],
    [undefined, false],
  ])('%j -> %s', (p, expected) => {
    expect(isPlotLike(p as any)).toBe(expected);
  });
});

describe('inventoryCardConfig (Post to Group)', () => {
  it('plot with stale BHK sends no BHK and uses plot size text', () => {
    expect(inventoryCardConfig({
      propertyType: 'Residential Plot', projectType: 'flat',
      bhkOptions: ['3 BHK', '4 BHK'], carpetAreaRange: '800 sqft', plotSizeRange: '1000-2000 sqft',
    })).toEqual({ bhkOptions: [], carpetAreaRange: '1000-2000 sqft' });
  });
  it('plot without plot size sends empty area', () => {
    expect(inventoryCardConfig({ type: 'plot', bhkOptions: ['3 BHK'], carpetAreaRange: '800' }))
      .toEqual({ bhkOptions: [], carpetAreaRange: '' });
  });
  it('flat keeps BHK and carpet area', () => {
    expect(inventoryCardConfig({ propertyType: 'Apartment / Flat', bhkOptions: ['2 BHK'], carpetAreaRange: '900' }))
      .toEqual({ bhkOptions: ['2 BHK'], carpetAreaRange: '900' });
  });
});

describe('unitsForDisplay', () => {
  it('flat projects keep every unit', () => {
    expect(unitsForDisplay({ propertyType: 'Apartment / Flat' }, [flatUnit, flatUnitNoKind, plotUnit])).toHaveLength(3);
  });
  it('plot projects show no floor/flat units, only legacy plot-kind ones', () => {
    expect(unitsForDisplay({ propertyType: 'Residential Plot' }, [flatUnit, flatUnitNoKind])).toEqual([]);
    expect(unitsForDisplay({ propertyType: 'Residential Plot', projectType: 'flat' }, [flatUnit, plotUnit])).toEqual([plotUnit]);
  });
  it('tolerates missing lists', () => {
    expect(unitsForDisplay({ propertyType: 'Plot' }, undefined)).toEqual([]);
    expect(unitsForDisplay({ propertyType: 'Villa' }, null)).toEqual([]);
  });
});

describe('unitCountsForCard / canSetupFlatUnits', () => {
  it('flats keep their unit counts, plots never show them', () => {
    expect(unitCountsForCard({ propertyType: 'Apartment / Flat' }, counts)).toBe(counts);
    expect(unitCountsForCard({ propertyType: 'Residential Plot' }, counts)).toBeUndefined();
    expect(unitCountsForCard({ propertyType: 'Apartment / Flat', projectType: 'plot' }, counts)).toBeUndefined();
    expect(unitCountsForCard({ propertyType: 'Villa' }, undefined)).toBeUndefined();
  });
  it('flat unit setup is offered for flats only', () => {
    expect(canSetupFlatUnits({ propertyType: 'Apartment / Flat' })).toBe(true);
    expect(canSetupFlatUnits({ propertyType: 'Farm Land' })).toBe(false);
  });
});

describe('plotBookingStatusFromPayload (layout map is the only source)', () => {
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const plot = (id: string, status = 'available'): any => ({ id, key: id, kind: 'plot', poly: sq, status });
  it('no payload or no plot polygons = not published, never a fake count', () => {
    expect(plotBookingStatusFromPayload(null)).toEqual({ state: 'none' });
    expect(plotBookingStatusFromPayload(undefined)).toEqual({ state: 'none' });
    expect(plotBookingStatusFromPayload({ plots: [], counts: {} } as any)).toEqual({ state: 'none' });
    expect(plotBookingStatusFromPayload({ plots: [{ id: 'r', key: 'r', kind: 'road', poly: sq }], counts: {} } as any)).toEqual({ state: 'none' });
  });
  it('uses the payload counts when present', () => {
    const r = plotBookingStatusFromPayload({ plots: [plot('a'), plot('b')], counts: { plots: 41, available: 30, booked: 8, sold: 3 } } as any);
    expect(r).toEqual({ state: 'published', counts: { available: 30, booked: 8, sold: 3, total: 41 } });
  });
  it('falls back to the polygon count for the total', () => {
    const r = plotBookingStatusFromPayload({ plots: [plot('a'), plot('b')], counts: undefined } as any);
    expect(r).toEqual({ state: 'published', counts: { available: 0, booked: 0, sold: 0, total: 2 } });
  });
});
