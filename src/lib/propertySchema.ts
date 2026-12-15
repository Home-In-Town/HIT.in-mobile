// Pure project-category logic (contract "property-schema/1"). The backend
// (services/propertySchema.js) and web (src/lib/propertySchema.mjs) keep their
// own copies; all three run the same shared fixture
// (src/lib/fixtures/property-schema-fixture.json, hash-pinned in the tests).
//
// Previous behaviour: add-project.tsx decided "is this a plot?" with a private
// isPlotType() (a 3-label list plus a substring test on 'plot' / 'land') and
// then sprinkled `!isPlot` / `isPlot || isMixed` over the form, while cards and
// the detail modal read BHK / carpet for every project. There was no field
// config, so a plot project was shown flat-style fields. Now one config
// (FAMILY_FIELDS) says which field groups each family has, and the form, the
// payload builder, the validator and the card summary all read it.
//
// No React and no React Native imports here, so jest covers all of it.

export type Family = 'plot' | 'residential' | 'commercial' | 'mixed_use';
export type LandAreaUnit = 'acre' | 'sqft';
export type DevelopmentStatus = 'plotting-open' | 'roads-done' | 'fully-developed' | 'ready-possession';

/** Wire shape of `Project.plotDetails` (all leaves optional). */
export interface PlotDetails {
  landArea?: { value: number; unit: LandAreaUnit } | null;
  /** Server-derived, read-only. */
  landAreaSqft?: number | null;
  totalPlots?: number | null;
  plotSize?: { minSqft: number; maxSqft: number } | null;
  plotPrice?: { minRupees: number; maxRupees: number } | null;
  pricePerSqFtRange?: { min: number; max: number } | null;
  roadWidthsFt?: number[] | null;
  layoutTypes?: string[] | null;
  naOrderNumber?: string | null;
  tpApproval?: string | null;
  developmentStatus?: DevelopmentStatus | null;
}

/** The slice of a project every reader needs to decide its family. */
export interface ProjectLike {
  propertyType?: unknown;
  projectType?: unknown;
  category?: unknown;
  plotDetails?: PlotDetails | null;
  configuration?: {
    bhkOptions?: string[] | null;
    carpetAreaRange?: string | null;
    plotSizeRange?: string | null;
    facingOptions?: string[] | null;
  } | null;
}

// label (lower case) -> category kept on Project.category (the enum is unchanged).
export const PLOT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  'residential plot': 'Residential',
  'na plot': 'Residential',
  'farm land': 'Residential',
  'commercial plot / land': 'Commercial',
  'industrial plot': 'Commercial',
  'residential + commercial plot': 'Mixed Use',
});

/** Property types offered under the "Plot / Land" family chip, in display order. */
export const PLOT_TYPE_LABELS = [
  'Residential Plot', 'NA Plot', 'Farm Land',
  'Commercial Plot / Land', 'Industrial Plot', 'Residential + Commercial Plot',
];

const RESIDENTIAL_TYPES = new Set([
  'apartment / flat', 'villa', 'row house', 'independent house', 'township',
  'farm house', 'studio', 'studio apartment', 'penthouse', 'duplex', 'serviced apartment',
]);

export const DEVELOPMENT_STATUSES: DevelopmentStatus[] = ['plotting-open', 'roads-done', 'fully-developed', 'ready-possession'];
export const DEVELOPMENT_STATUS_TEXT: Record<DevelopmentStatus, string> = {
  'plotting-open': 'Plotting open',
  'roads-done': 'Roads done',
  'fully-developed': 'Fully developed',
  'ready-possession': 'Ready for possession',
};
export const PLOT_AMENITY_OPTIONS = ['Compound Wall', 'Internal Roads', 'Street Lights', 'Water Supply', 'Drainage', 'Garden', 'Temple', 'Club House', 'Security'];
export const LAYOUT_TYPE_SUGGESTIONS = ['NA', 'RERA', 'Gunthewari', 'TP Approved', 'DTCP', 'Other'];
export const ROAD_WIDTH_SUGGESTIONS = [20, 24, 30, 40, 60];

export const SQFT_PER = Object.freeze({ sqft: 1, sqyd: 9, sqm: 10.7639, acre: 43560 }) as Readonly<Record<string, number>>;

/**
 * Field groups per family. A form renders a group only when it is in `show`;
 * hidden groups keep their state but are never sent (the server keeps stored
 * values, so a category switch loses nothing). Same shape as fieldsByFamily in
 * the shared fixture (pinned by a test).
 */
export const FAMILY_FIELDS: Readonly<Record<Family, { show: string[]; hide: string[]; required: string[] }>> = Object.freeze({
  plot: {
    show: ['landArea', 'totalPlots', 'plotSize', 'pricePerSqFtRange', 'plotPrice', 'facing', 'roadWidthsFt', 'layoutTypes', 'reraNumber', 'naOrderNumber', 'tpApproval', 'plotAmenities', 'developmentStatus', 'projectStatus', 'gatedCommunity'],
    hide: ['bhkOptions', 'carpetAreaRange', 'floorRange', 'unitSetup'],
    required: ['plotDetails.plotSize.minSqft'],
  },
  residential: {
    show: ['bhkOptions', 'carpetAreaRange', 'floorRange', 'facing', 'gatedCommunity', 'unitSetup', 'amenities'],
    hide: ['plotDetails'],
    required: [],
  },
  commercial: {
    show: ['carpetAreaRange', 'floorRange', 'facing', 'amenities'],
    hide: ['plotDetails'],
    required: [],
  },
  mixed_use: {
    show: ['bhkOptions', 'carpetAreaRange', 'floorRange', 'facing', 'amenities'],
    hide: [],
    required: [],
  },
});

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Exact-label plot test, mirroring the server's isPlotProject() rules 2 and 3
 * (no regex, so 'Landmark Tower', 'Plotted Development' and 'Farm House' stay
 * false). When a propertyType is present it is the authority, so a stale hidden
 * projectType 'plot' next to 'Apartment / Flat' does not keep the plot family.
 */
export function isPlotFamily(p: ProjectLike | null | undefined): boolean {
  if (!p) return false;
  const label = typeof p.propertyType === 'string' ? p.propertyType.trim().toLowerCase() : '';
  if (label) return has(PLOT_TYPES, label) || label === 'plot' || label === 'land';
  return String(p.projectType ?? '').toLowerCase() === 'plot';
}

export function familyOf(p: ProjectLike | null | undefined): Family {
  if (isPlotFamily(p)) return 'plot';
  const t = String(p?.propertyType ?? '').trim().toLowerCase();
  if (RESIDENTIAL_TYPES.has(t)) return 'residential';
  if (p?.category === 'Commercial') return 'commercial';
  if (p?.category === 'Mixed Use') return 'mixed_use';
  return 'residential';
}

/**
 * The server's own gate (isPlotProject: projectType 'plot' OR a plot label).
 * Used where a stale projectType must still count, like the Plot Map button.
 */
export function isPlotProjectLike(propertyType?: unknown, projectType?: unknown): boolean {
  if (String(projectType ?? '').trim().toLowerCase() === 'plot') return true;
  return has(PLOT_TYPES, String(propertyType ?? '').trim().toLowerCase());
}

export function categoryForPlotType(propertyType: unknown): string | null {
  return PLOT_TYPES[String(propertyType ?? '').trim().toLowerCase()] || null;
}

export function showsField(family: Family, field: string): boolean {
  return (FAMILY_FIELDS[family] || FAMILY_FIELDS.residential).show.includes(field);
}

// ── units ───────────────────────────────────────────────────────────────────
export function toSqft(value: number, unit: string): number | null {
  if (!isNum(value) || !has(SQFT_PER, unit)) return null;
  return value * SQFT_PER[unit];
}
/** Display only, never stored. sqft rounds to 0 decimals, the rest to 1. */
export function fromSqft(sqft: number, unit: string): number | null {
  if (!isNum(sqft) || !has(SQFT_PER, unit)) return null;
  return Number((sqft / SQFT_PER[unit]).toFixed(unit === 'sqft' ? 0 : 1));
}

/** "1200 - 2400 sqft", "1,200 to 2,400", "1500" -> { minSqft, maxSqft } or null. */
export function parsePlotSizeRange(raw: unknown): { minSqft: number; maxSqft: number } | null {
  if (typeof raw !== 'string') return null;
  const nums = (raw.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0);
  if (!nums.length) return null;
  return {
    minSqft: Math.min(nums[0], nums[1] ?? nums[0]),
    maxSqft: Math.max(nums[0], nums[1] ?? nums[0]),
  };
}

const fmt = (n: number) => String(Number(Number(n).toFixed(2)));
export const rangeText = (min: number, max: number) => (min === max ? `${fmt(min)}` : `${fmt(min)} - ${fmt(max)}`);

// ── validation (same rules and messages as the server) ──────────────────────
const posNum = (v: unknown): v is number => isNum(v) && v > 0;

function checkRange(pd: Record<string, any>, key: string, minKey: string, maxKey: string, errs: Record<string, string>, positive: boolean) {
  if (!has(pd, key) || pd[key] === null) return;
  const r = pd[key];
  const p = `plotDetails.${key}`;
  if (!isObj(r)) { errs[p] = 'Range object hona chahiye'; return; }
  const lo = r[minKey];
  const hi = r[maxKey];
  const ok = positive ? posNum : (v: unknown): v is number => isNum(v) && v >= 0;
  if (!ok(lo)) errs[`${p}.${minKey}`] = positive ? 'Minimum 0 se bada number hona chahiye' : 'Minimum 0 ya usse bada hona chahiye';
  if (!ok(hi)) errs[`${p}.${maxKey}`] = positive ? 'Maximum 0 se bada number hona chahiye' : 'Maximum 0 ya usse bada hona chahiye';
  if (ok(lo) && ok(hi) && hi < lo) errs[`${p}.${maxKey}`] = 'Maximum, minimum se kam nahi ho sakta';
}

function checkStringList(pd: Record<string, any>, key: string, max: number, itemMax: number, errs: Record<string, string>) {
  if (!has(pd, key) || pd[key] === null) return;
  const v = pd[key];
  const p = `plotDetails.${key}`;
  if (!Array.isArray(v) || v.length < 1 || v.length > max) { errs[p] = `1 se ${max} items chahiye`; return; }
  if (!v.every((x) => typeof x === 'string' && x.trim().length >= 1 && x.length <= itemMax)) errs[p] = `Har item 1 se ${itemMax} akshar ka hona chahiye`;
}

/** path -> message. Only keys present in `pd` are checked. */
export function validatePlotDetails(pd: unknown): Record<string, string> {
  const errs: Record<string, string> = {};
  if (pd === undefined) return errs;
  if (!isObj(pd)) return { plotDetails: 'plotDetails object hona chahiye' };
  if (has(pd, 'landArea') && pd.landArea !== null) {
    const la = pd.landArea;
    if (!isObj(la)) errs['plotDetails.landArea'] = 'landArea object hona chahiye';
    else {
      if (!posNum(la.value)) errs['plotDetails.landArea.value'] = 'Land area 0 se bada number hona chahiye';
      if (!['acre', 'sqft'].includes(la.unit)) errs['plotDetails.landArea.unit'] = 'Unit acre ya sqft hona chahiye';
    }
  }
  if (has(pd, 'totalPlots') && pd.totalPlots !== null) {
    if (!Number.isInteger(pd.totalPlots) || pd.totalPlots < 1 || pd.totalPlots > 100000) errs['plotDetails.totalPlots'] = 'Plots ki sankhya 1 se 100000 ke beech honi chahiye';
  }
  checkRange(pd, 'plotSize', 'minSqft', 'maxSqft', errs, true);
  checkRange(pd, 'plotPrice', 'minRupees', 'maxRupees', errs, false);
  checkRange(pd, 'pricePerSqFtRange', 'min', 'max', errs, false);
  if (has(pd, 'roadWidthsFt') && pd.roadWidthsFt !== null) {
    const v = pd.roadWidthsFt;
    if (!Array.isArray(v) || v.length < 1 || v.length > 8 || !v.every((n) => isNum(n) && n >= 1 && n <= 500)) {
      errs['plotDetails.roadWidthsFt'] = 'Road width 1 se 500 ft ke beech, zyada se zyada 8 values';
    }
  }
  checkStringList(pd, 'layoutTypes', 5, 40, errs);
  if (has(pd, 'naOrderNumber') && pd.naOrderNumber !== null && (typeof pd.naOrderNumber !== 'string' || pd.naOrderNumber.length > 60)) {
    errs['plotDetails.naOrderNumber'] = 'NA order number 60 akshar tak ho sakta hai';
  }
  if (has(pd, 'tpApproval') && pd.tpApproval !== null && (typeof pd.tpApproval !== 'string' || pd.tpApproval.length > 120)) {
    errs['plotDetails.tpApproval'] = 'TP approval 120 akshar tak ho sakta hai';
  }
  if (has(pd, 'developmentStatus') && pd.developmentStatus !== null && !DEVELOPMENT_STATUSES.includes(pd.developmentStatus)) {
    errs['plotDetails.developmentStatus'] = 'Development status galat hai';
  }
  return errs;
}

/**
 * Same rules as the server so the form shows the message before a round trip.
 * Update validates ONLY the fields supplied. Residential / commercial / mixed
 * gain no new requirement.
 */
export function validateProjectBody(
  body: any,
  { isCreate = false }: { isCreate?: boolean } = {},
): { errors: string[]; fields: Record<string, string> } {
  const b = body || {};
  const fields = { ...validatePlotDetails(b.plotDetails) };
  if (isCreate && isPlotFamily(b)) {
    const hasSize = isNum(b.plotDetails?.plotSize?.minSqft) && b.plotDetails.plotSize.minSqft > 0;
    if (!hasSize && !parsePlotSizeRange(b.configuration?.plotSizeRange) && !fields['plotDetails.plotSize.minSqft']) {
      fields['plotDetails.plotSize.minSqft'] = 'Plot size (minimum) zaroori hai';
    }
  }
  return { errors: [...new Set(Object.values(fields))], fields };
}

// ── derivation (mirror of the server, used only to predict what it will store) ──
export function deriveProjectFields(
  body: any,
  { stored = null, isCreate = false }: { stored?: ProjectLike | null; isCreate?: boolean } = {},
): { body: any; familyChange: { from: string; to: string } | null } {
  const out = { ...body };
  let familyChange: { from: string; to: string } | null = null;
  const nowPlot = isCreate
    ? isPlotFamily(body)
    : (body.propertyType ? isPlotFamily({ propertyType: body.propertyType }) : isPlotFamily(stored));
  const wasPlot = isCreate ? false : isPlotFamily(stored);
  if (isCreate) {
    if (nowPlot) out.projectType = 'plot';
    else if (String(body.projectType ?? '').toLowerCase() === 'plot') out.projectType = 'flat';
  } else if (body.propertyType && nowPlot !== wasPlot) {
    familyChange = { from: wasPlot ? 'plot' : 'other', to: nowPlot ? 'plot' : 'other' };
    if (nowPlot) out.projectType = 'plot';
    else out.projectType = body.projectType && String(body.projectType).toLowerCase() !== 'plot' ? body.projectType : 'flat';
  } else if (has(body, 'projectType')) {
    const asPlot = String(body.projectType ?? '').toLowerCase() === 'plot';
    if (asPlot !== nowPlot && (nowPlot || asPlot)) delete out.projectType;
  }
  if (nowPlot && body.propertyType) {
    const cat = categoryForPlotType(body.propertyType);
    if (cat) out.category = cat;
  }
  const pd = body.plotDetails;
  if (isObj(pd)) {
    const next: Record<string, any> = { ...pd };
    delete next.landAreaSqft;
    if (has(pd, 'landArea')) next.landAreaSqft = pd.landArea ? Math.round(toSqft(pd.landArea.value, pd.landArea.unit) ?? 0) : null;
    out.plotDetails = next;
    if (has(pd, 'plotSize') && pd.plotSize === null) out.configuration = { ...(out.configuration || {}), plotSizeRange: null };
    if (isObj(pd.plotSize)) out.configuration = { ...(out.configuration || {}), plotSizeRange: `${rangeText(pd.plotSize.minSqft, pd.plotSize.maxSqft)} sqft` };
    if (isObj(pd.pricePerSqFtRange) && !(isObj(body.pricing) && isNum(body.pricing.pricePerSqFt))) {
      out.pricing = { ...(out.pricing || {}), pricePerSqFt: pd.pricePerSqFtRange.min };
    }
  } else if (has(body, 'plotDetails')) {
    delete out.plotDetails;
  }
  return { body: out, familyChange };
}

// ── display ─────────────────────────────────────────────────────────────────
/**
 * One-line card summary. Plot: "N plots · min - max sqft · land · facing".
 * Residential: "BHK · carpet". Empty string when there is nothing to show, so a
 * card never renders an empty line. Land projects ignore stale BHK / carpet
 * (the backend no longer wipes them on a category switch, so they can linger).
 */
export function summaryLine(project: ProjectLike | null | undefined): string {
  if (!project) return '';
  if (isPlotFamily(project)) {
    const pd = project.plotDetails || {};
    const size = pd.plotSize && isNum(pd.plotSize.minSqft) ? pd.plotSize : parsePlotSizeRange(project.configuration?.plotSizeRange);
    const parts: string[] = [];
    if (pd.totalPlots) parts.push(`${pd.totalPlots} plots`);
    if (size) parts.push(`${rangeText(size.minSqft, size.maxSqft)} sqft`);
    if (pd.landArea && isNum(pd.landArea.value)) parts.push(`${fmt(pd.landArea.value)} ${pd.landArea.unit === 'acre' ? 'acre' : 'sqft'}`);
    const facing = project.configuration?.facingOptions;
    if (Array.isArray(facing) && facing.length) parts.push(facing.join('/'));
    return parts.join(' \u00b7 ');
  }
  const c = project.configuration || {};
  const bhk = Array.isArray(c.bhkOptions) && c.bhkOptions.length ? c.bhkOptions.join(', ') : '';
  return [bhk, c.carpetAreaRange || ''].filter(Boolean).join(' \u00b7 ');
}

/** Label / value rows for the detail view of a plot project; empty when nothing to say. */
export function plotDetailRows(project: ProjectLike | null | undefined): Array<[string, string]> {
  const pd = project?.plotDetails;
  if (!isObj(pd)) return [];
  const out: Array<[string, string]> = [];
  if (pd.totalPlots) out.push(['Total Plots', String(pd.totalPlots)]);
  if (isObj(pd.landArea) && isNum(pd.landArea.value)) out.push(['Land Area', `${fmt(pd.landArea.value)} ${pd.landArea.unit === 'acre' ? 'acre' : 'sqft'}`]);
  if (isObj(pd.plotSize) && isNum(pd.plotSize.minSqft)) out.push(['Plot Size', `${rangeText(pd.plotSize.minSqft, pd.plotSize.maxSqft)} sqft`]);
  if (isObj(pd.plotPrice) && isNum(pd.plotPrice.minRupees)) out.push(['Plot Price', `Rs ${rangeText(pd.plotPrice.minRupees, pd.plotPrice.maxRupees)}`]);
  if (isObj(pd.pricePerSqFtRange) && isNum(pd.pricePerSqFtRange.min)) out.push(['Price / sq ft', `Rs ${rangeText(pd.pricePerSqFtRange.min, pd.pricePerSqFtRange.max)}`]);
  if (Array.isArray(pd.roadWidthsFt) && pd.roadWidthsFt.length) out.push(['Road Width', `${pd.roadWidthsFt.join(', ')} ft`]);
  if (Array.isArray(pd.layoutTypes) && pd.layoutTypes.length) out.push(['Layout Type', pd.layoutTypes.join(', ')]);
  if (pd.naOrderNumber) out.push(['NA Order', pd.naOrderNumber]);
  if (pd.tpApproval) out.push(['TP Approval', pd.tpApproval]);
  if (pd.developmentStatus) out.push(['Development', DEVELOPMENT_STATUS_TEXT[pd.developmentStatus] || pd.developmentStatus]);
  return out;
}

// ── create form: values -> payload, values -> first error ───────────────────
// Extracted from add-project.tsx so both are testable. Everything the form holds
// is a string (what a TextInput gives), parsed here.

export interface PlotFormValues {
  landAreaValue: string;
  landAreaUnit: LandAreaUnit;
  totalPlots: string;
  sizeMinSqft: string;
  sizeMaxSqft: string;
  ppsfMin: string;
  ppsfMax: string;
  plotPriceMin: string;
  plotPriceMax: string;
  /** Multiplier for plotPriceMin/Max (same keys as the starting-price unit). */
  plotPriceUnit: PriceUnit;
  /** Comma / space separated feet, e.g. "30, 40". */
  roadWidthsText: string;
  layoutTypes: string[];
  naOrderNumber: string;
  tpApproval: string;
  developmentStatus: DevelopmentStatus | '';
}

export type PriceUnit = 'thousand' | 'lakh' | 'cr';
export const PRICE_UNIT_MULTIPLIER: Record<PriceUnit, number> = { thousand: 1000, lakh: 100000, cr: 10000000 };

export function emptyPlotFormValues(): PlotFormValues {
  return {
    landAreaValue: '', landAreaUnit: 'acre', totalPlots: '', sizeMinSqft: '', sizeMaxSqft: '',
    ppsfMin: '', ppsfMax: '', plotPriceMin: '', plotPriceMax: '', plotPriceUnit: 'lakh',
    roadWidthsText: '', layoutTypes: [], naOrderNumber: '', tpApproval: '', developmentStatus: '',
  };
}

export interface ProjectFormValues {
  name: string;
  category: string;
  /** Effective property type (the custom text when "Other" was picked). */
  propertyType: string;
  city: string;
  location: string;
  latitude: string;
  longitude: string;
  googleMapLink: string;
  reraApproved: boolean;
  reraNumber: string;
  projectStatus: string;
  amenities: string[];
  bhkOptions: string[];
  carpetAreaRange: string;
  floorRange: string;
  plotSizeRange: string;
  gatedCommunity: boolean;
  facingOptions: string[];
  startingPrice: string;
  priceUnit: PriceUnit;
  priceRange: string;
  paymentPlan: string;
  bankLoanAvailable: boolean;
  gstPercentage: string;
  stampDutyPercentage: string;
  registrationCharges: string;
  maintenanceCharges: string;
  otherCharges: string;
  ctaButtonText: string;
  whatsappNumber: string;
  callNumber: string;
  hasCover: boolean;
  /** Error from the unit-inventory preview, or null (also null when inventory is off). */
  unitError: string | null;
  /** Ready-to-send unitSetup, or null when the inventory switch is off. */
  unitSetup: unknown | null;
  plot: PlotFormValues;
}

function numOrUndef(v: string): number | undefined {
  const n = Number(v);
  return v.trim() && !isNaN(n) ? n : undefined;
}

/** Lower-bound sqft number of an area string ("650 - 1200 sqft"); null for acre/hectare/etc. or no number. */
export function parseAreaLowerBoundSqFt(str: string): number | null {
  if (!str) return null;
  const lower = str.toLowerCase();
  if (/(acre|hectare|guntha|bigha)/.test(lower)) return null;
  const m = lower.match(/\d[\d,]*/);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return isNaN(n) || n <= 0 ? null : n;
}

export function parseNumberList(text: string): number[] {
  return (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

/** Starting price in full rupees (the unit the match engine expects). */
export function priceInRupeesOf(v: Pick<ProjectFormValues, 'startingPrice' | 'priceUnit'>): number {
  const n = Number(v.startingPrice);
  if (!n || isNaN(n)) return 0;
  return Math.round(n * PRICE_UNIT_MULTIPLIER[v.priceUnit]);
}

/**
 * plotDetails for the wire: only leaves the user filled, so an untouched field
 * is never sent as a bogus zero. Sizes are sqft only (sq yd / sq m are display).
 */
export function buildPlotDetails(p: PlotFormValues): PlotDetails {
  const out: PlotDetails = {};
  const land = numOrUndef(p.landAreaValue);
  if (land !== undefined) out.landArea = { value: land, unit: p.landAreaUnit };
  const total = numOrUndef(p.totalPlots);
  if (total !== undefined) out.totalPlots = total;
  const min = numOrUndef(p.sizeMinSqft);
  const max = numOrUndef(p.sizeMaxSqft);
  // A lone minimum means one fixed plot size, not a missing maximum.
  if (min !== undefined) out.plotSize = { minSqft: min, maxSqft: max ?? min };
  const ppMin = numOrUndef(p.ppsfMin);
  const ppMax = numOrUndef(p.ppsfMax);
  if (ppMin !== undefined) out.pricePerSqFtRange = { min: ppMin, max: ppMax ?? ppMin };
  const mult = PRICE_UNIT_MULTIPLIER[p.plotPriceUnit];
  const prMin = numOrUndef(p.plotPriceMin);
  const prMax = numOrUndef(p.plotPriceMax);
  if (prMin !== undefined) out.plotPrice = { minRupees: Math.round(prMin * mult), maxRupees: Math.round((prMax ?? prMin) * mult) };
  const roads = parseNumberList(p.roadWidthsText);
  if (roads.length) out.roadWidthsFt = roads;
  if (p.layoutTypes.length) out.layoutTypes = p.layoutTypes;
  if (p.naOrderNumber.trim()) out.naOrderNumber = p.naOrderNumber.trim();
  if (p.tpApproval.trim()) out.tpApproval = p.tpApproval.trim();
  if (p.developmentStatus) out.developmentStatus = p.developmentStatus;
  return out;
}

/** Same derivation the server does (range minimum), so the form can preview it. */
export function derivedPricePerSqFt(v: ProjectFormValues): number | undefined {
  const family = familyOf({ propertyType: v.propertyType, category: v.category });
  if (family === 'plot') {
    const fromRange = numOrUndef(v.plot.ppsfMin);
    if (fromRange !== undefined) return fromRange;
  }
  const rupees = priceInRupeesOf(v);
  if (!rupees) return undefined;
  const area = parseAreaLowerBoundSqFt(family === 'plot' ? plotSizeText(v) : v.carpetAreaRange);
  return area ? Math.round(rupees / area) : undefined;
}

/** "1000 - 2400 sqft" built from the plot size inputs, '' when no minimum. */
export function plotSizeText(v: Pick<ProjectFormValues, 'plot'>): string {
  const min = numOrUndef(v.plot.sizeMinSqft);
  if (min === undefined) return '';
  const max = numOrUndef(v.plot.sizeMaxSqft) ?? min;
  return `${rangeText(min, max)} sqft`;
}

/**
 * POST /projects body.
 * Residential, commercial and mixed use send exactly what the installed APK
 * sends (golden-tested), so the API contract for them is unchanged. A plot
 * family project sends `plotDetails` and an empty BHK / carpet / floor, and
 * keeps the legacy `plotSizeRange` string in step with the size inputs for any
 * reader that has not learnt plotDetails yet.
 */
export function buildCreatePayload(v: ProjectFormValues) {
  const family = familyOf({ propertyType: v.propertyType, category: v.category });
  const isPlot = family === 'plot';
  const plotDetails = isPlot ? buildPlotDetails(v.plot) : null;
  const derivedCategory = isPlot ? (categoryForPlotType(v.propertyType) ?? v.category) : v.category;
  return {
    projectName: v.name.trim(),
    projectType: isPlot ? 'plot' : 'flat',
    city: v.city.trim(),
    location: v.location.trim(),
    latitude: numOrUndef(v.latitude) ?? 0,
    longitude: numOrUndef(v.longitude) ?? 0,
    googleMapLink: v.googleMapLink.trim(),
    category: derivedCategory,
    propertyType: v.propertyType,
    reraApproved: v.reraApproved,
    reraNumber: v.reraApproved ? v.reraNumber.trim() : '',
    projectStatus: v.projectStatus,
    amenities: v.amenities,
    pricing: {
      startingPrice: priceInRupeesOf(v),
      pricePerSqFt: derivedPricePerSqFt(v),
      totalPriceRange: v.priceRange.trim(),
      paymentPlan: v.paymentPlan.trim(),
      bankLoanAvailable: v.bankLoanAvailable,
      gstPercentage: numOrUndef(v.gstPercentage),
      stampDutyPercentage: numOrUndef(v.stampDutyPercentage),
      registrationCharges: numOrUndef(v.registrationCharges),
      maintenanceCharges: v.maintenanceCharges.trim(),
      otherCharges: v.otherCharges.trim(),
    },
    configuration: {
      bhkOptions: isPlot ? [] : v.bhkOptions,
      carpetAreaRange: isPlot ? '' : v.carpetAreaRange.trim(),
      floorRange: isPlot ? '' : v.floorRange.trim(),
      plotSizeRange: isPlot ? plotSizeText(v) : v.plotSizeRange.trim(),
      facingOptions: v.facingOptions,
      gatedCommunity: v.gatedCommunity,
    },
    ...(plotDetails && Object.keys(plotDetails).length ? { plotDetails } : {}),
    cta: {
      buttonText: v.ctaButtonText.trim(),
      whatsappNumber: v.whatsappNumber.replace(/\D/g, ''),
      callNumber: v.callNumber.replace(/\D/g, ''),
    },
    ...(v.unitSetup ? { unitSetup: v.unitSetup } : {}),
  };
}

/** First blocking problem as a message, or null. English like the rest of the form. */
export function validateCreateForm(v: ProjectFormValues): string | null {
  const family = familyOf({ propertyType: v.propertyType, category: v.category });
  const isPlot = family === 'plot';
  const isMixed = family === 'mixed_use';
  if (!v.name.trim()) return 'Project name is required';
  if (!v.category) return 'Select a category';
  if (!v.propertyType) return 'Select a property type';
  if (!v.city.trim()) return 'City is required';
  if (!v.location.trim()) return 'Location is required';
  if (!v.googleMapLink.trim()) return 'Google Map link is required';

  // BUG-30: coordinate validation — both-or-neither, valid ranges. The old
  // code mapped invalid input to 0, so the map couldn't place the pin.
  const latS = v.latitude.trim();
  const lngS = v.longitude.trim();
  if (latS || lngS) {
    if (!latS || !lngS) return 'Enter both latitude and longitude';
    const lat = parseFloat(latS);
    const lng = parseFloat(lngS);
    if (isNaN(lat) || lat < -90 || lat > 90) return 'Enter a valid latitude (-90 to 90)';
    if (isNaN(lng) || lng < -180 || lng > 180) return 'Enter a valid longitude (-180 to 180)';
  }

  if (v.reraApproved && !v.reraNumber.trim()) return 'RERA number is required when RERA approved';
  const price = Number(v.startingPrice);
  if (!price || price <= 0) return 'Enter a valid starting price';

  if (isPlot) {
    const min = numOrUndef(v.plot.sizeMinSqft);
    if (min === undefined || min <= 0) return 'Enter the plot size (minimum) in sqft';
    const plotErr = Object.values(validatePlotDetails(buildPlotDetails(v.plot)))[0];
    if (plotErr) return plotErr;
  } else if (isMixed) {
    if (parseAreaLowerBoundSqFt(v.carpetAreaRange) === null && parseAreaLowerBoundSqFt(v.plotSizeRange) === null) return 'Enter carpet area or plot size in sqft';
  } else if (!v.carpetAreaRange.trim() || parseAreaLowerBoundSqFt(v.carpetAreaRange) === null) {
    return 'Enter a valid carpet area in sqft';
  }

  if (!isPlot && !isMixed && v.bhkOptions.length === 0) return 'Select at least one BHK option';
  if (v.unitError) return v.unitError;
  if (v.amenities.length === 0) return 'Select at least one amenity';
  if (!v.hasCover) return 'Cover image is required';
  if (!v.ctaButtonText.trim()) return 'CTA button text is required';
  if (v.whatsappNumber.replace(/\D/g, '').length < 10) return 'Enter a valid WhatsApp number (10+ digits)';
  if (v.callNumber.replace(/\D/g, '').length < 10) return 'Enter a valid call number (10+ digits)';
  return null;
}
