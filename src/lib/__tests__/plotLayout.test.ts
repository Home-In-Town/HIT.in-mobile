// T7: shared plot geometry. The RECT_16x9 cases are mirrored one-to-one in
// homeintown.ai's src/lib/plotGeometry.test.mjs — if a number changes here it
// must change there too, or the phone and the web show different plot areas.
import {
  RECT_16x9, centroid, sideLengthsM, areaSqm, sqmToSqft, overlayGeometry, normalizeBearing,
  searchPlots, plotStatusColor, PLOT_OFF_FILL, PLOT_OFF_STROKE, hexWithAlpha, plotSummaryText,
  directionsUrl, isLabelZoom, isAreaLabelZoom, normalizePublicLayout, plotFacts, regionForLayout,
  layoutCenter, countSavedPlots, plotShareUrl, plotDetailRows, plotTitle,
} from '../plotLayout';

const M_PER_DEG_LAT = (Math.PI / 180) * 6371008.8;

describe('RECT_16x9 fixture', () => {
  it('sides are 16/9/16/9 m within 0.05 m', () => {
    const s = sideLengthsM(RECT_16x9);
    expect(s).toHaveLength(4);
    [16, 9, 16, 9].forEach((v, i) => expect(Math.abs(s[i] - v)).toBeLessThan(0.05));
  });
  it('area is 144 m² (±0.5) and ~1550 ft² (±5)', () => {
    const a = areaSqm(RECT_16x9);
    expect(Math.abs(a - 144)).toBeLessThan(0.5);
    expect(Math.abs(sqmToSqft(a) - 1550)).toBeLessThan(5);
  });
  it('centroid is the rectangle centre', () => {
    const c = centroid(RECT_16x9)!;
    expect(c.lat).toBeCloseTo(21.14584047, 7);
    expect(c.lng).toBeCloseTo(79.08827714, 7);
  });
  it('a repeated closing vertex adds no zero-length side and keeps the area', () => {
    const closed = [...RECT_16x9, RECT_16x9[0]];
    expect(sideLengthsM(closed)).toHaveLength(4);
    expect(areaSqm(closed)).toBeCloseTo(areaSqm(RECT_16x9), 6);
  });
  it('vertex order (cw vs ccw) does not change area', () => {
    expect(areaSqm([...RECT_16x9].reverse())).toBeCloseTo(areaSqm(RECT_16x9), 6);
  });
  it('degenerate input: empty → null/[]/0, two points → one side, mean centroid', () => {
    expect(centroid([])).toBeNull();
    expect(sideLengthsM([])).toEqual([]);
    expect(areaSqm(RECT_16x9.slice(0, 2))).toBe(0);
    expect(sideLengthsM(RECT_16x9.slice(0, 2))).toHaveLength(1);
    expect(centroid(RECT_16x9.slice(0, 2))!.lng).toBeCloseTo(79.08827714, 7);
  });
  it('plotFacts prefers the stored area, else computes from the path', () => {
    expect(plotFacts({ path: RECT_16x9, areaSqm: 200 }).areaSqm).toBe(200);
    const f = plotFacts({ path: RECT_16x9, areaSqm: null });
    expect(Math.abs(f.areaSqm - 144)).toBeLessThan(0.5);
    expect(f.sidesM).toHaveLength(4);
  });
});

describe('overlayGeometry', () => {
  const center = { lat: 21.14584, lng: 79.08828 };
  const spanM = (pts: { lat: number; lng: number }[]) => {
    const lats = pts.map(p => p.lat), lngs = pts.map(p => p.lng);
    const k = M_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);
    return {
      ns: (Math.max(...lats) - Math.min(...lats)) * M_PER_DEG_LAT,
      ew: (Math.max(...lngs) - Math.min(...lngs)) * k,
    };
  };

  it('0°: bounds equal the corners bbox and corners run NW,NE,SE,SW', () => {
    const g = overlayGeometry({ center, widthM: 120, heightM: 80, rotationDeg: 0 });
    const [nw, ne, se, sw] = g.corners;
    expect(nw.lat).toBeCloseTo(g.bounds.north, 10);
    expect(nw.lng).toBeCloseTo(g.bounds.west, 10);
    expect(ne.lng).toBeCloseTo(g.bounds.east, 10);
    expect(se.lat).toBeCloseTo(g.bounds.south, 10);
    expect(sw.lng).toBeCloseTo(g.bounds.west, 10);
    const s = spanM(g.corners);
    expect(s.ew).toBeCloseTo(120, 3);
    expect(s.ns).toBeCloseTo(80, 3);
  });
  it('90°: rotated corners swap width/height, bounds stay UNROTATED', () => {
    const g = overlayGeometry({ center, widthM: 120, heightM: 80, rotationDeg: 90 });
    const s = spanM(g.corners);
    expect(s.ew).toBeCloseTo(80, 3);
    expect(s.ns).toBeCloseTo(120, 3);
    const b = spanM([{ lat: g.bounds.south, lng: g.bounds.west }, { lat: g.bounds.north, lng: g.bounds.east }]);
    expect(b.ew).toBeCloseTo(120, 3);
    expect(b.ns).toBeCloseTo(80, 3);
    // Clockwise: the image's NW corner swings to the north-east.
    expect(g.corners[0].lng).toBeGreaterThan(center.lng);
    expect(g.corners[0].lat).toBeGreaterThan(center.lat);
  });
  it('bearing is normalised to [0, 360)', () => {
    expect(overlayGeometry({ center, widthM: 1, heightM: 1, rotationDeg: 370 }).bearing).toBeCloseTo(10, 9);
    expect(normalizeBearing(-90)).toBe(270);
    expect(normalizeBearing(NaN)).toBe(0);
    expect(overlayGeometry({ center, widthM: 1, heightM: 1 }).bearing).toBe(0);
  });
});

describe('searchPlots', () => {
  const plots = [{ plotNumber: '12' }, { plotNumber: '120' }, { plotNumber: ' 12 ' }, { plotNumber: '1' }, { plotNumber: 'A-12' }, { plotNumber: null }];
  it('trims and returns exact matches before prefix matches, duplicates included', () => {
    expect(searchPlots(plots, ' 12 ').map(p => p.plotNumber)).toEqual(['12', ' 12 ', '120']);
  });
  it('is case-insensitive', () => {
    expect(searchPlots(plots, 'a-1').map(p => p.plotNumber)).toEqual(['A-12']);
  });
  it('empty query → no results', () => {
    expect(searchPlots(plots, '   ')).toEqual([]);
  });
});

describe('plotStatusColor', () => {
  it('ON: available green, booked + sold red, on-hold yellow, unknown → available', () => {
    expect(plotStatusColor('available', true).fill).toBe('#22c55e');
    expect(plotStatusColor('booked', true).fill).toBe('#ef4444');
    expect(plotStatusColor('sold', true).fill).toBe('#ef4444');
    expect(plotStatusColor('on-hold', true).fill).toBe('#eab308');
    expect(plotStatusColor('weird', true).fill).toBe('#22c55e');
    expect(plotStatusColor(undefined, true).fill).toBe('#22c55e');
  });
  it('OFF: beige for every status', () => {
    for (const s of ['available', 'booked', 'sold', 'on-hold']) {
      expect(plotStatusColor(s, false)).toEqual({ fill: PLOT_OFF_FILL, stroke: PLOT_OFF_STROKE });
    }
    expect(PLOT_OFF_FILL).toBe('#E8D9B5');
  });
  it('hexWithAlpha', () => {
    expect(hexWithAlpha('#22c55e', 0.5)).toBe('rgba(34,197,94,0.5)');
    expect(hexWithAlpha('bad', 0.5)).toBe('bad');
  });
});

describe('text + intents', () => {
  it('plotSummaryText', () => {
    expect(plotSummaryText({ plotNumber: '12' }, 'Green Valley')).toBe('Plot 12, Green Valley');
    expect(plotSummaryText({ plotNumber: ' 7 ' }, '')).toBe('Plot 7');
  });
  it('directionsUrl follows PropertyMap per platform', () => {
    expect(directionsUrl(21.1, 79.2, 'android').url).toBe('google.navigation:q=21.1,79.2');
    expect(directionsUrl(21.1, 79.2, 'ios').url).toBe('maps://app?daddr=21.1,79.2');
    const web = directionsUrl(21.1, 79.2, 'web');
    expect(web.url).toBe('https://www.google.com/maps/dir/?api=1&destination=21.1,79.2');
    expect(directionsUrl(21.1, 79.2, 'android').fallback).toBe(web.url);
  });
  it('zoom gates', () => {
    expect(isLabelZoom(0.003)).toBe(true);
    expect(isLabelZoom(0.02)).toBe(false);
    expect(isLabelZoom(NaN)).toBe(false);
    expect(isAreaLabelZoom(0.008)).toBe(true);
  });
  it('plotShareUrl', () => {
    expect(plotShareUrl('green valley')).toBe('https://homeintown.ai/plots?slug=green%20valley');
  });
});

describe('normalizePublicLayout', () => {
  it('fills contract defaults for an almost empty body', () => {
    const l = normalizePublicLayout({ id: 'p1', slug: 's' });
    expect(l.plots).toEqual([]);
    expect(l.overlay).toBeNull();
    expect(l.media).toEqual({ coverImage: null, galleryImages: [], brochurePdf: null, videos: [] });
    expect(l.cta).toEqual({ buttonText: null, whatsappNumber: null, callNumber: null });
    expect(l.counts).toEqual({ available: 0, booked: 0, sold: 0, onHold: 0, total: 0 });
    expect(l.lat).toBeNull();
  });
  it('defaults plot status, nulls bad area, drops unusable paths, recomputes counts', () => {
    const l = normalizePublicLayout({
      plots: [
        { id: 'a', plotNumber: ' 1 ', path: RECT_16x9, areaSqm: 0 },
        { id: 'b', plotNumber: '2', path: RECT_16x9, status: 'sold', areaSqm: 144, facing: 'east' },
        { id: 'c', plotNumber: '3', path: RECT_16x9.slice(0, 2) },
        { id: 'd', plotNumber: '4', path: [{ lat: NaN, lng: 1 }, ...RECT_16x9.slice(0, 2)] },
      ],
    });
    expect(l.plots.map(p => p.id)).toEqual(['a', 'b']);
    expect(l.plots[0]).toMatchObject({ plotNumber: '1', status: 'available', areaSqm: null, facing: null, label: null });
    expect(l.plots[1]).toMatchObject({ status: 'sold', areaSqm: 144, facing: 'east' });
    expect(l.counts).toEqual({ available: 1, booked: 0, sold: 1, onHold: 0, total: 2 });
  });
  it('keeps server counts and maps overlay + media urls', () => {
    const l = normalizePublicLayout({
      counts: { available: 5, booked: 1, sold: 0, onHold: 0, total: 6 },
      overlay: { image: { url: 'https://x/o.png' }, center: { lat: 21, lng: 79 }, widthM: 120, heightM: 80, rotationDeg: 370 },
      media: { coverImage: { url: 'https://x/c.jpg' }, galleryImages: ['https://x/g.jpg', { url: 'https://x/h.jpg' }, null] },
    });
    expect(l.counts.total).toBe(6);
    // previewUrl/detailUrl/imageSize/corners are the Phase 1 additions (R10.2);
    // a legacy overlay without them reads as null for each (R23.3).
    expect(l.overlay).toEqual({
      imageUrl: 'https://x/o.png', previewUrl: null, detailUrl: null, imageSize: null, corners: null,
      center: { lat: 21, lng: 79 }, widthM: 120, heightM: 80, rotationDeg: 10, opacity: 0.85,
    });
    expect(l.media.coverImage).toBe('https://x/c.jpg');
    expect(l.media.galleryImages).toEqual(['https://x/g.jpg', 'https://x/h.jpg']);
  });
  it('an overlay without an image or size is null', () => {
    expect(normalizePublicLayout({ overlay: { image: null, center: { lat: 1, lng: 1 }, widthM: 1, heightM: 1 } }).overlay).toBeNull();
    expect(normalizePublicLayout({ overlay: { image: { url: 'https://x' }, center: { lat: 1, lng: 1 }, widthM: 0, heightM: 1 } }).overlay).toBeNull();
  });
  it('a legacy 2-point polyline road is kept, a 2-point polygon road is not', () => {
    const two = RECT_16x9.slice(0, 2);
    const l = normalizePublicLayout({ roads: [{ id: 'r1', geometryType: 'polyline', path: two }, { id: 'r2', path: two }] });
    expect(l.roads.map(r => r.id)).toEqual(['r1']);
  });
});

describe('map framing', () => {
  it('layoutCenter: project pin first, then boundary/plots', () => {
    const base = normalizePublicLayout({ plots: [{ id: 'a', path: RECT_16x9 }] });
    expect(layoutCenter({ ...base, lat: 1, lng: 2 })).toEqual({ lat: 1, lng: 2 });
    expect(layoutCenter(base)!.lat).toBeCloseTo(21.14584047, 7);
    expect(layoutCenter(normalizePublicLayout({}))).toBeNull();
  });
  it('regionForLayout frames the plots with a floor delta', () => {
    const r = regionForLayout(normalizePublicLayout({ plots: [{ id: 'a', path: RECT_16x9 }] }))!;
    expect(r.latitude).toBeCloseTo(21.14584047, 7);
    expect(r.latitudeDelta).toBe(0.0015);
  });
});

describe('countSavedPlots', () => {
  it('counts saved, non-deleted subplots only', () => {
    expect(countSavedPlots([
      { type: 'subplot', saved: true },
      { type: 'subplot', saved: true, deleted: true },
      { type: 'subplot' },
      { type: 'road', saved: true },
      null,
    ])).toBe(1);
    expect(countSavedPlots(undefined)).toBe(0);
  });
});

// Task 15.2: the detail sheet leaves out missing facts instead of printing
// "—", "Plot ?", or a stored 'undefined' / 'null' string.
describe('plotDetailRows / plotTitle', () => {
  const BAD = /undefined|null|NaN|—/;

  it('full plot: area, sides, facing (capitalised) and note', () => {
    const rows = plotDetailRows({ path: RECT_16x9, areaSqm: 144, facing: 'east', label: 'Corner plot' });
    expect(rows.map(r => r.label)).toEqual(['Area', 'Sides', 'Facing', 'Note']);
    expect(rows[0].value).toBe('1,550 sq ft · 144.0 m²');
    expect(rows[2].value).toBe('East');
    rows.forEach(r => expect(r.value).not.toMatch(BAD));
  });

  it('drops rows with no real value, including placeholder strings', () => {
    const rows = plotDetailRows({ path: [], areaSqm: null, facing: 'undefined', label: 'null' });
    expect(rows).toEqual([]);
  });

  it('degenerate path with no stored area shows no area row', () => {
    const p = RECT_16x9[0];
    const rows = plotDetailRows({ path: [p, p, p], areaSqm: 0, facing: null, label: null });
    expect(rows.find(r => r.label === 'Area')).toBeUndefined();
    rows.forEach(r => expect(r.value).not.toMatch(BAD));
  });

  it('title hides a missing plot number', () => {
    expect(plotTitle({ plotNumber: '12' })).toBe('Plot 12');
    expect(plotTitle({ plotNumber: '' })).toBe('Plot');
    expect(plotTitle({ plotNumber: 'undefined' })).toBe('Plot');
    expect(plotTitle({ plotNumber: null })).toBe('Plot');
  });
});
