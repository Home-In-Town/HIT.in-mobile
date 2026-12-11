// propertySchema.ts against the shared property-schema fixture (the same file
// backend and web run), plus the create-form payload and validation extracted
// from add-project.tsx.
import fixture from '../fixtures/property-schema-fixture.json';
import {
  buildCreatePayload,
  buildPlotDetails,
  categoryForPlotType,
  deriveProjectFields,
  emptyPlotFormValues,
  familyOf,
  FAMILY_FIELDS,
  fromSqft,
  isPlotFamily,
  parsePlotSizeRange,
  PLOT_AMENITY_OPTIONS,
  PLOT_TYPE_LABELS,
  plotDetailRows,
  summaryLine,
  toSqft,
  validateCreateForm,
  validateProjectBody,
  type ProjectFormValues,
} from '../propertySchema';

const fx: any = fixture;

describe('types and families (fixture)', () => {
  it.each(fx.types as any[])('type $label', (t) => {
    expect(familyOf({ propertyType: t.label })).toBe(t.family);
    expect(categoryForPlotType(t.label)).toBe(t.family === 'plot' ? t.category : null);
  });
  it.each(fx.familyCases as any[])('case %#', (c) => {
    expect(isPlotFamily({ propertyType: c.propertyType, projectType: c.projectType })).toBe(c.isPlot);
    expect(familyOf({ propertyType: c.propertyType, projectType: c.projectType })).toBe(c.family);
  });
  it('PLOT_TYPE_LABELS is exactly the six fixture plot labels', () => {
    expect([...PLOT_TYPE_LABELS].sort()).toEqual(fx.types.filter((t: any) => t.family === 'plot').map((t: any) => t.label).sort());
  });
  it('FAMILY_FIELDS equals fixture fieldsByFamily', () => {
    expect(JSON.parse(JSON.stringify(FAMILY_FIELDS))).toEqual(fx.fieldsByFamily);
  });
  it('plot amenity options equal the fixture list', () => {
    expect(PLOT_AMENITY_OPTIONS).toEqual(fx.plotAmenityOptions);
  });
  it('a stale projectType "plot" next to an apartment label does not keep the plot family', () => {
    expect(familyOf({ propertyType: 'Apartment / Flat', projectType: 'plot' })).toBe('residential');
  });
});

describe('units (fixture)', () => {
  it.each(fx.unitCases as any[])('toSqft $value $from', (c) => {
    expect(toSqft(c.value, c.from)).toBeCloseTo(c.toSqft, 6);
  });
  it.each(fx.displayCases as any[])('fromSqft $sqft -> $unit', (c) => {
    expect(fromSqft(c.sqft, c.unit)).toBe(c.expected);
  });
  it.each(fx.parseCases as any[])('parse %j', (c) => {
    expect(parsePlotSizeRange(c.input)).toEqual(c.expected);
  });
});

describe('validation (fixture)', () => {
  it.each(fx.validationCases as any[])('$name', (c) => {
    const { fields } = validateProjectBody(c.body, { isCreate: c.isCreate });
    expect(Object.keys(fields).sort()).toEqual([...c.expectedPaths].sort());
  });
});

describe('derivation (fixture)', () => {
  it.each(fx.derivationCases as any[])('$name', (c) => {
    const { body, familyChange } = deriveProjectFields(c.body, { stored: c.stored, isCreate: c.isCreate });
    const e = c.expected;
    // projectTypeSent false = the field is not in the outgoing body at all.
    if (e.projectTypeSent) expect(body.projectType).toBe(e.projectType);
    else expect(body.projectType).toBeUndefined();
    if (e.category) expect(body.category).toBe(e.category);
    expect(body.configuration?.plotSizeRange ?? null).toBe(e.plotSizeRange);
    expect(body.plotDetails?.landAreaSqft ?? null).toBe(e.landAreaSqft);
    expect(body.pricing?.pricePerSqFt ?? null).toBe(e.pricePerSqFt);
    expect(familyChange).toEqual(e.familyChange);
  });
});

describe('summary line (fixture)', () => {
  it.each(fx.summaryCases as any[])('$name', (c) => {
    expect(summaryLine(c.project)).toBe(c.line);
  });
  it('a plot with no BHK at all (no configuration object) does not throw', () => {
    expect(() => summaryLine({ propertyType: 'NA Plot', projectType: 'plot' })).not.toThrow();
  });
  it('plotDetailRows lists plot facts in order and is empty without plotDetails', () => {
    const rows = plotDetailRows(fx.summaryCases[0].project);
    expect(rows.map((r) => r[0])).toEqual(['Total Plots', 'Land Area', 'Plot Size', 'Plot Price', 'Price / sq ft', 'Road Width', 'Layout Type', 'NA Order', 'TP Approval', 'Development']);
    expect(plotDetailRows({ propertyType: 'Residential Plot' })).toEqual([]);
  });
});

// ── create form ─────────────────────────────────────────────────────────────

function residentialValues(over: Partial<ProjectFormValues> = {}): ProjectFormValues {
  return {
    name: ' Green Valley ', category: 'Residential', propertyType: 'Apartment / Flat',
    city: ' Pune ', location: ' Baner ', latitude: '18.5', longitude: '73.8', googleMapLink: ' https://maps.google.com/x ',
    reraApproved: true, reraNumber: ' P521 ', projectStatus: 'under-construction',
    amenities: ['Lift', 'Gym'], bhkOptions: ['2BHK', '3BHK'], carpetAreaRange: ' 650 - 1200 sqft ',
    floorRange: ' 1 - 25 ', plotSizeRange: '', gatedCommunity: true, facingOptions: ['East'],
    startingPrice: '80', priceUnit: 'lakh', priceRange: ' 85L - 1.5Cr ', paymentPlan: ' 10:80:10 ',
    bankLoanAvailable: true, gstPercentage: '5', stampDutyPercentage: '', registrationCharges: '30000',
    maintenanceCharges: '', otherCharges: '', ctaButtonText: ' Book Site Visit ',
    whatsappNumber: '+91 98765 43210', callNumber: '98765-43210', hasCover: true,
    unitError: null, unitSetup: null, plot: emptyPlotFormValues(), ...over,
  };
}

function plotValues(over: Partial<ProjectFormValues> = {}): ProjectFormValues {
  return residentialValues({
    category: 'Residential', propertyType: 'Residential Plot', bhkOptions: ['2BHK'], carpetAreaRange: '800',
    floorRange: '3', amenities: ['Compound Wall'], gatedCommunity: false,
    plot: {
      ...emptyPlotFormValues(), landAreaValue: '2', landAreaUnit: 'acre', totalPlots: '40',
      sizeMinSqft: '1000', sizeMaxSqft: '2400', ppsfMin: '1500', ppsfMax: '1750',
      plotPriceMin: '15', plotPriceMax: '42', plotPriceUnit: 'lakh', roadWidthsText: '30, 40',
      layoutTypes: ['NA', 'RERA'], naOrderNumber: ' NA/12/2024 ', tpApproval: 'TP-77', developmentStatus: 'roads-done',
    },
    ...over,
  });
}

describe('buildCreatePayload', () => {
  // Golden: what the installed APK posts for an apartment today. The API
  // contract for residential must not move.
  it('residential payload is exactly today\'s shape', () => {
    expect(buildCreatePayload(residentialValues())).toEqual({
      projectName: 'Green Valley',
      projectType: 'flat',
      city: 'Pune',
      location: 'Baner',
      latitude: 18.5,
      longitude: 73.8,
      googleMapLink: 'https://maps.google.com/x',
      category: 'Residential',
      propertyType: 'Apartment / Flat',
      reraApproved: true,
      reraNumber: 'P521',
      projectStatus: 'under-construction',
      amenities: ['Lift', 'Gym'],
      pricing: {
        startingPrice: 8000000,
        pricePerSqFt: Math.round(8000000 / 650),
        totalPriceRange: '85L - 1.5Cr',
        paymentPlan: '10:80:10',
        bankLoanAvailable: true,
        gstPercentage: 5,
        stampDutyPercentage: undefined,
        registrationCharges: 30000,
        maintenanceCharges: '',
        otherCharges: '',
      },
      configuration: {
        bhkOptions: ['2BHK', '3BHK'],
        carpetAreaRange: '650 - 1200 sqft',
        floorRange: '1 - 25',
        plotSizeRange: '',
        facingOptions: ['East'],
        gatedCommunity: true,
      },
      cta: { buttonText: 'Book Site Visit', whatsappNumber: '919876543210', callNumber: '9876543210' },
    });
  });

  it('residential never sends plotDetails, even if plot fields hold stale text', () => {
    const p: any = buildCreatePayload(residentialValues({ plot: plotValues().plot }));
    expect('plotDetails' in p).toBe(false);
  });

  it('plot payload: projectType plot, plotDetails, empty BHK / carpet / floor, derived category', () => {
    const p: any = buildCreatePayload(plotValues());
    expect(p.projectType).toBe('plot');
    expect(p.category).toBe('Residential');
    expect(p.configuration.bhkOptions).toEqual([]);
    expect(p.configuration.carpetAreaRange).toBe('');
    expect(p.configuration.floorRange).toBe('');
    expect(p.configuration.plotSizeRange).toBe('1000 - 2400 sqft');
    expect(p.plotDetails).toEqual({
      landArea: { value: 2, unit: 'acre' },
      totalPlots: 40,
      plotSize: { minSqft: 1000, maxSqft: 2400 },
      pricePerSqFtRange: { min: 1500, max: 1750 },
      plotPrice: { minRupees: 1500000, maxRupees: 4200000 },
      roadWidthsFt: [30, 40],
      layoutTypes: ['NA', 'RERA'],
      naOrderNumber: 'NA/12/2024',
      tpApproval: 'TP-77',
      developmentStatus: 'roads-done',
    });
    expect(p.pricing.pricePerSqFt).toBe(1500);
  });

  it('plot category follows the plot type, not the chip the user was on', () => {
    expect((buildCreatePayload(plotValues({ category: 'Commercial', propertyType: 'Industrial Plot' })) as any).category).toBe('Commercial');
    expect((buildCreatePayload(plotValues({ category: 'Mixed Use', propertyType: 'Residential + Commercial Plot' })) as any).category).toBe('Mixed Use');
  });

  it('plot without price-per-sq-ft range derives it from price / minimum plot size', () => {
    const v = plotValues();
    v.plot = { ...v.plot, ppsfMin: '', ppsfMax: '' };
    expect((buildCreatePayload(v) as any).pricing.pricePerSqFt).toBe(8000);
  });

  it('only filled plot leaves are sent; a lone minimum means a fixed size', () => {
    const d = buildPlotDetails({ ...emptyPlotFormValues(), sizeMinSqft: '1500' });
    expect(d).toEqual({ plotSize: { minSqft: 1500, maxSqft: 1500 } });
    expect(buildPlotDetails(emptyPlotFormValues())).toEqual({});
  });

  it('plot payload carries the plot-mode unitSetup but a flat family never gets one it did not ask for', () => {
    const us = { mode: 'plot', blocks: [] };
    expect((buildCreatePayload(plotValues({ unitSetup: us })) as any).unitSetup).toBe(us);
    expect('unitSetup' in (buildCreatePayload(plotValues()) as any)).toBe(false);
  });

  it('mixed use keeps today\'s fields (BHK, carpet and plot size all optional)', () => {
    const p: any = buildCreatePayload(residentialValues({
      category: 'Mixed Use', propertyType: 'Residential + Retail', plotSizeRange: ' 1000 sqft ', bhkOptions: [], carpetAreaRange: '',
    }));
    expect(p.projectType).toBe('flat');
    expect(p.configuration.plotSizeRange).toBe('1000 sqft');
    expect('plotDetails' in p).toBe(false);
  });
});

describe('validateCreateForm', () => {
  it('a complete residential form passes', () => {
    expect(validateCreateForm(residentialValues())).toBeNull();
  });
  it('residential still needs BHK and carpet area', () => {
    expect(validateCreateForm(residentialValues({ bhkOptions: [] }))).toBe('Select at least one BHK option');
    expect(validateCreateForm(residentialValues({ carpetAreaRange: '' }))).toBe('Enter a valid carpet area in sqft');
  });
  it('plot without BHK / carpet passes', () => {
    expect(validateCreateForm(plotValues({ bhkOptions: [], carpetAreaRange: '', floorRange: '' }))).toBeNull();
  });
  it('plot without a plot size fails', () => {
    const v = plotValues();
    v.plot = { ...v.plot, sizeMinSqft: '', sizeMaxSqft: '' };
    expect(validateCreateForm(v)).toBe('Enter the plot size (minimum) in sqft');
  });
  it('plot with max below min fails with the shared message', () => {
    const v = plotValues();
    v.plot = { ...v.plot, sizeMinSqft: '2000', sizeMaxSqft: '1000' };
    expect(validateCreateForm(v)).toBe('Maximum, minimum se kam nahi ho sakta');
  });
  it('plot with a non-integer plot count fails', () => {
    const v = plotValues();
    v.plot = { ...v.plot, totalPlots: '2.5' };
    expect(validateCreateForm(v)).toMatch(/Plots ki sankhya/);
  });
  it('mixed use needs carpet area or plot size', () => {
    const v = residentialValues({ category: 'Mixed Use', propertyType: 'Residential + Retail', bhkOptions: [], carpetAreaRange: '' });
    expect(validateCreateForm(v)).toBe('Enter carpet area or plot size in sqft');
    expect(validateCreateForm({ ...v, plotSizeRange: '1000 sqft' })).toBeNull();
  });
  it('the shared universal checks still apply to plots', () => {
    expect(validateCreateForm(plotValues({ amenities: [] }))).toBe('Select at least one amenity');
    expect(validateCreateForm(plotValues({ hasCover: false }))).toBe('Cover image is required');
    expect(validateCreateForm(plotValues({ startingPrice: '' }))).toBe('Enter a valid starting price');
  });
  it('a unit-inventory error is reported', () => {
    expect(validateCreateForm(plotValues({ unitError: 'Plot inventory: bad range' }))).toBe('Plot inventory: bad range');
  });
  // BUG-30: coordinate validation — previously invalid/partial coords mapped to 0.
  it('empty coordinates pass (omit-both is valid)', () => {
    expect(validateCreateForm(residentialValues({ latitude: '', longitude: '' }))).toBeNull();
  });
  it('one-sided coordinates fail', () => {
    expect(validateCreateForm(residentialValues({ latitude: '18.5', longitude: '' }))).toBe('Enter both latitude and longitude');
    expect(validateCreateForm(residentialValues({ latitude: '', longitude: '73.8' }))).toBe('Enter both latitude and longitude');
  });
  it('junk latitude fails', () => {
    expect(validateCreateForm(residentialValues({ latitude: 'abc', longitude: '73.8' }))).toBe('Enter a valid latitude (-90 to 90)');
  });
  it('out-of-range latitude fails', () => {
    expect(validateCreateForm(residentialValues({ latitude: '91', longitude: '73.8' }))).toBe('Enter a valid latitude (-90 to 90)');
    expect(validateCreateForm(residentialValues({ latitude: '-91', longitude: '73.8' }))).toBe('Enter a valid latitude (-90 to 90)');
  });
  it('out-of-range longitude fails', () => {
    expect(validateCreateForm(residentialValues({ latitude: '18.5', longitude: '181' }))).toBe('Enter a valid longitude (-180 to 180)');
    expect(validateCreateForm(residentialValues({ latitude: '18.5', longitude: '-181' }))).toBe('Enter a valid longitude (-180 to 180)');
  });
  it('valid coordinate pair passes', () => {
    expect(validateCreateForm(residentialValues({ latitude: '18.5', longitude: '73.8' }))).toBeNull();
  });
});
