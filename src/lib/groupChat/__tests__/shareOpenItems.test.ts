import { buildShareOpenItems, mapUrlFor } from '../shareOpenItems';

const keys = (p: Parameters<typeof buildShareOpenItems>[0]) => buildShareOpenItems(p).map(i => i.key);

describe('mapUrlFor', () => {
  it('prefers googleMapLink', () => {
    expect(mapUrlFor({ googleMapLink: 'https://maps.app.goo.gl/x', latitude: 1, longitude: 2 })).toBe('https://maps.app.goo.gl/x');
  });
  it('builds a URL from coordinates', () => {
    expect(mapUrlFor({ latitude: 18.5, longitude: 73.8 })).toBe('https://www.google.com/maps?q=18.5,73.8');
  });
  it('accepts latitude 0', () => {
    expect(mapUrlFor({ latitude: 0, longitude: 73.8 })).toBe('https://www.google.com/maps?q=0,73.8');
  });
  it('rejects NaN, missing and null coordinates', () => {
    expect(mapUrlFor({ latitude: NaN, longitude: 73.8 })).toBe('');
    expect(mapUrlFor({ latitude: 18.5 })).toBe('');
    expect(mapUrlFor({ latitude: null, longitude: null })).toBe('');
    expect(mapUrlFor(undefined)).toBe('');
  });
});

describe('buildShareOpenItems', () => {
  it('always has Quotation, Share Property Link and QR Code, in order', () => {
    expect(keys({})).toEqual(['quotation', 'shareLink', 'qr']);
  });
  it('adds media and map rows in header order when present', () => {
    expect(keys({
      brochureUrl: 'https://x/b.pdf', galleryImages: [{}], videos: ['v'], latitude: 0, longitude: 0,
    })).toEqual(['quotation', 'sharePdf', 'shareGallery', 'shareVideos', 'shareLink', 'qr', 'openMap']);
  });
  it('hides rows for empty media', () => {
    expect(keys({ brochureUrl: '', galleryImages: [], videos: null })).toEqual(['quotation', 'shareLink', 'qr']);
  });
  it('labels match the header list', () => {
    expect(buildShareOpenItems({ brochureUrl: 'u' }).map(i => i.label))
      .toEqual(['Quotation', 'Share PDF', 'Share Property Link', 'QR Code']);
  });
});
