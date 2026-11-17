// plotSummary.ts: the guard that keeps BHK / carpet off plot projects, over both
// project shapes the app handles (nested backend, flat mapProject).
import {
  isPlotData, plotCountLabel, plotRateLabel, plotRows, plotSizeLabel, projectSummaryLine,
} from '../plotSummary';

const pd = {
  totalPlots: 40,
  plotSize: { minSqft: 1000, maxSqft: 2400 },
  pricePerSqFtRange: { min: 1500, max: 1750 },
  landArea: { value: 2, unit: 'acre' as const },
};

describe('plotSummary', () => {
  it('plot with stale BHK / carpet shows plot facts only (nested shape)', () => {
    const p = {
      propertyType: 'Residential Plot', projectType: 'plot', plotDetails: pd,
      configuration: { bhkOptions: ['2BHK'], carpetAreaRange: '800 sqft' },
    };
    expect(isPlotData(p)).toBe(true);
    expect(projectSummaryLine(p)).toBe('40 plots \u00b7 1000 - 2400 sqft \u00b7 2 acre');
    expect(plotSizeLabel(p)).toBe('1000 - 2400 sqft');
    expect(plotCountLabel(p)).toBe('40 plots');
    expect(plotRateLabel(p)).toBe('\u20b91500 - 1750/sqft');
  });

  it('flat shape (type, plotSizeRange) works and legacy plots fall back to plotSizeRange', () => {
    const p = { type: 'plot', propertyType: 'Residential Plot', plotSizeRange: '1200 - 2000 sqft', bhkOptions: ['3BHK'] };
    expect(isPlotData(p)).toBe(true);
    expect(plotSizeLabel(p)).toBe('1200 - 2000 sqft');
    expect(projectSummaryLine(p)).toBe('1200 - 2000 sqft');
  });

  it('a legacy plot found only by projectType still counts', () => {
    expect(isPlotData({ projectType: 'plot', propertyType: 'Plots' })).toBe(true);
  });

  it('residential keeps BHK and carpet', () => {
    const p = { propertyType: 'Apartment / Flat', projectType: 'flat', configuration: { bhkOptions: ['2BHK'], carpetAreaRange: '850 sqft' } };
    expect(isPlotData(p)).toBe(false);
    expect(projectSummaryLine(p)).toBe('2BHK \u00b7 850 sqft');
  });

  it('never throws or prints "undefined" for empty / missing objects', () => {
    for (const p of [null, undefined, {}, { propertyType: 'Residential Plot' }, { type: 'plot' }]) {
      expect(() => projectSummaryLine(p)).not.toThrow();
      expect(projectSummaryLine(p)).not.toMatch(/undefined/);
      expect(() => plotRows(p)).not.toThrow();
      expect(plotSizeLabel(p)).not.toMatch(/undefined/);
    }
  });

  it('plotRows lists plot facts', () => {
    expect(plotRows({ plotDetails: pd }).map((r) => r[0])).toEqual(['Total Plots', 'Land Area', 'Plot Size', 'Price / sq ft']);
  });
});
