// Card / detail helpers for plot projects. Thin adapter over propertySchema that
// accepts the project shapes the app juggles: the backend's nested shape
// (configuration.bhkOptions, pricing.*) and the app's flattened Project
// (bhkOptions, plotSizeRange, type) which mapProject builds.
//
// Previous behaviour: every card, detail modal and chat sheet read bhkOptions /
// carpetAreaRange straight off the project. A plot project then showed "2BHK"
// and a carpet area whenever stale values were on the document, and the backend
// no longer wipes them when a project is switched to a plot type. Callers now
// ask isPlotData() first.
import {
  isPlotProjectLike,
  parsePlotSizeRange,
  plotDetailRows,
  rangeText,
  summaryLine,
  type PlotDetails,
  type ProjectLike,
} from './propertySchema';

/** Normalise nested and flat project shapes to what propertySchema reads. */
export function projectLike(p: any): ProjectLike {
  const c = p?.configuration;
  return {
    propertyType: p?.propertyType,
    projectType: p?.projectType ?? p?.type,
    category: p?.category,
    plotDetails: (p?.plotDetails ?? null) as PlotDetails | null,
    configuration: {
      bhkOptions: c?.bhkOptions ?? p?.bhkOptions,
      carpetAreaRange: c?.carpetAreaRange ?? p?.carpetAreaRange,
      plotSizeRange: c?.plotSizeRange ?? p?.plotSizeRange,
      facingOptions: c?.facingOptions ?? p?.facingOptions,
    },
  };
}

/**
 * True for a plot / land project. The server's own definition (projectType
 * 'plot' OR a plot label), so a legacy plot with an odd label still counts.
 */
export function isPlotData(p: any): boolean {
  if (!p) return false;
  return isPlotProjectLike(p.propertyType, p.projectType ?? p.type);
}

/**
 * One-line summary: plots / size / land / facing for a plot project, BHK /
 * carpet otherwise. propertySchema.summaryLine lets a plot LABEL override a
 * stale projectType; here the server rule decides, so a plot by projectType
 * alone is passed as a plot.
 */
export function projectSummaryLine(p: any): string {
  const like = projectLike(p);
  return summaryLine(isPlotData(p) ? { ...like, propertyType: '', projectType: 'plot' } : like);
}

/** "1000 - 2400 sqft" for a plot project (never carpet area), '' when unknown. */
export function plotSizeLabel(p: any): string {
  const like = projectLike(p);
  const size = like.plotDetails?.plotSize ?? parsePlotSizeRange(like.configuration?.plotSizeRange);
  if (size && Number.isFinite(size.minSqft)) return `${rangeText(size.minSqft, size.maxSqft)} sqft`;
  return '';
}

/** "40 plots", or '' when the count is not known. */
export function plotCountLabel(p: any): string {
  const n = projectLike(p).plotDetails?.totalPlots;
  return n ? `${n} plots` : '';
}

/** "Rs 1500 - 1750 / sq ft" from the plot price-per-sq-ft range, '' when absent. */
export function plotRateLabel(p: any): string {
  const r = projectLike(p).plotDetails?.pricePerSqFtRange;
  return r && Number.isFinite(r.min) ? `\u20b9${rangeText(r.min, r.max)}/sqft` : '';
}

/** Label / value rows for a plot's detail view (Total Plots, Land Area, Road Width ...). */
export function plotRows(p: any): Array<[string, string]> {
  return plotDetailRows(projectLike(p));
}
