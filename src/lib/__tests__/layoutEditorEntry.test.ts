import { LAYOUT_ROW_LABEL, layoutRowState, showLayoutEditorSection } from '../layoutEditorEntry';
import { buildCreatePayload, emptyPlotFormValues, type ProjectFormValues } from '../propertySchema';

const item = (state: any, extra: any = {}): any => ({ id: `${state}-1`, state, ...extra });

describe('showLayoutEditorSection', () => {
  it('plots only', () => {
    expect(showLayoutEditorSection(true)).toBe(true);
    expect(showLayoutEditorSection(false)).toBe(false);
  });
});

describe('layoutRowState', () => {
  it('none for no layouts, null, failed or archived only', () => {
    expect(layoutRowState(undefined)).toBe('none');
    expect(layoutRowState([])).toBe('none');
    expect(layoutRowState([item('failed'), item('archived')])).toBe('none');
  });
  it('generating and review', () => {
    expect(layoutRowState([item('generating')])).toBe('generating');
    expect(layoutRowState([item('review')])).toBe('review');
    expect(layoutRowState([item('generating'), item('review')])).toBe('review');
  });
  it('published (or live) wins over everything', () => {
    expect(layoutRowState([item('review'), item('published')])).toBe('published');
    expect(layoutRowState([item('archived', { isLive: true })])).toBe('published');
  });
  it('every state has a label', () => {
    for (const k of ['none', 'generating', 'review', 'published'] as const) expect(LAYOUT_ROW_LABEL[k]).toBeTruthy();
  });
});

// The upload body for a plot must carry no BHK / carpet / floor values and no flat
// unitSetup, even when the form still held values typed before the type was switched.
describe('plot upload body has no flat fields', () => {
  const base = (over: Partial<ProjectFormValues> = {}): ProjectFormValues => ({
    name: 'Green Plots', category: 'Residential', propertyType: 'Residential Plot', city: 'Nagpur', location: 'Wardha Rd',
    latitude: '', longitude: '', googleMapLink: 'https://maps.google.com/x', reraApproved: false, reraNumber: '',
    projectStatus: 'under-construction', amenities: ['Compound Wall'],
    bhkOptions: [], carpetAreaRange: '', floorRange: '', plotSizeRange: '', gatedCommunity: false, facingOptions: ['East'],
    startingPrice: '20', priceUnit: 'lakh', priceRange: '', paymentPlan: '', bankLoanAvailable: false,
    gstPercentage: '', stampDutyPercentage: '', registrationCharges: '', maintenanceCharges: '', otherCharges: '',
    ctaButtonText: 'Book Site Visit', whatsappNumber: '9999999999', callNumber: '9999999999', hasCover: true,
    unitError: null, unitSetup: null, plot: { ...emptyPlotFormValues(), plotSizeMin: '1000', plotSizeMax: '1500' } as any,
    ...over,
  } as ProjectFormValues);

  it('sends empty BHK / carpet / floors and no unitSetup for a plot', () => {
    const body: any = buildCreatePayload(base());
    expect(body.configuration.bhkOptions).toEqual([]);
    expect(body.configuration.carpetAreaRange).toBe('');
    expect(body.configuration.floorRange).toBe('');
    expect(body.unitSetup).toBeUndefined();
  });
  it('a flat still sends its BHK / carpet / floors', () => {
    const body: any = buildCreatePayload(base({
      propertyType: 'Apartment / Flat', bhkOptions: ['2BHK'], carpetAreaRange: '650 - 900 sqft', floorRange: '1 - 10',
    }));
    expect(body.configuration.bhkOptions).toEqual(['2BHK']);
    expect(body.configuration.carpetAreaRange).toBe('650 - 900 sqft');
    expect(body.configuration.floorRange).toBe('1 - 10');
  });
});
