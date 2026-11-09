// Golden-file test for the shared Overlay_Transform in src/lib/plotLayout.ts
// (interactive-plot-layout design 7.3, R23.9).
//
// R23.9: ONE Overlay_Transform is written in three repos (HIT_Backend JS,
// HIT_Frontend .mjs, this mobile TS) and pinned by one golden fixture set. This
// is the HIT_Mobile half. It (a) runs every fixture case through the mobile
// transform at 1e-9° per coordinate and (b) asserts the SHA-256 of each fixture
// equals the SAME constant the backend test embeds, so an edit in one repo
// without the others fails in all three.
//
// The fixtures are copied byte-for-byte from HIT_Backend/tests/fixtures and
// pinned to LF by .gitattributes; hashing is done after a CRLF→LF normalisation
// so a Windows checkout that ignored the attribute cannot flip the hash on line
// endings alone.
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  corners, imageToGeo, solveTwoPoint, cornersToGroundOverlay,
  type LatLngLit, type Transform, type ImageSize,
} from '../plotLayout';

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const GOLDEN_FILE = path.join(FIXTURES_DIR, 'overlay-golden.v1.json');
const PUBLIC_FILE = path.join(FIXTURES_DIR, 'public-overlay.v1.json');

const TOL_DEG = 1e-9;

// The SAME two constants as HIT_Backend/tests/overlayTransform.golden.test.js.
const SHA: Record<string, string> = {
  'overlay-golden.v1.json': 'e3d64080aede3e91807c2765dfc6777d3353ce7e241801cac1f8fa0f8c9c002c',
  'public-overlay.v1.json': '76eae4f30b3f09142882ecdd8347fc354fb6ff7e79c46dc4f45f5d8a181b4e67',
};

const toLf = (text: string) => text.replace(/\r\n/g, '\n');
const sha256 = (text: string) => crypto.createHash('sha256').update(toLf(text), 'utf8').digest('hex');
const readRaw = (file: string) => fs.readFileSync(file, 'utf8');
const readJson = (file: string) => JSON.parse(readRaw(file));

const nearGeo = (actual: LatLngLit, expected: LatLngLit, label: string) => {
  const dLat = Math.abs(actual.lat - expected.lat);
  const dLng = Math.abs(actual.lng - expected.lng);
  if (dLat > TOL_DEG || dLng > TOL_DEG) {
    throw new Error(`geo mismatch at ${label}: Δlat=${dLat} Δlng=${dLng}`);
  }
  expect(dLat).toBeLessThanOrEqual(TOL_DEG);
  expect(dLng).toBeLessThanOrEqual(TOL_DEG);
};

const golden = readJson(GOLDEN_FILE);
const publicFixture = readJson(PUBLIC_FILE);

describe('overlay golden fixtures: SHA-256 (R23.9, LF-normalised)', () => {
  it('overlay-golden.v1.json matches the embedded constant', () => {
    expect(sha256(readRaw(GOLDEN_FILE))).toBe(SHA['overlay-golden.v1.json']);
  });
  it('public-overlay.v1.json matches the embedded constant', () => {
    expect(sha256(readRaw(PUBLIC_FILE))).toBe(SHA['public-overlay.v1.json']);
  });
});

describe('overlay golden fixtures: transform cases (R23.9, 1e-9 deg)', () => {
  const transformCases = (golden.cases as any[]).filter((c) => c.kind === 'transform');

  it('fixture is populated and tagged 1e-9', () => {
    expect(golden.toleranceDeg).toBe(TOL_DEG);
    expect(transformCases.length).toBeGreaterThan(0);
  });

  it.each(transformCases.map((c) => [c.id, c] as const))('%s: corners agree at 1e-9', (id, c) => {
    const got = corners(c.input.transform as Transform);
    expect(got).toHaveLength(c.expected.corners.length);
    (c.expected.corners as LatLngLit[]).forEach((exp, i) => nearGeo(got[i], exp, `${id} corner ${i}`));
  });

  it.each(transformCases.map((c) => [c.id, c] as const))('%s: imageToGeo samples agree at 1e-9', (id, c) => {
    const { transform, imageSize } = c.input as { transform: Transform; imageSize: ImageSize | null };
    // Legacy case has imageSize null → corners only, no pixel samples (R23.3).
    if (!imageSize) {
      expect(c.expected.imageToGeo).toHaveLength(0);
      return;
    }
    expect(c.expected.imageToGeo.length).toBeGreaterThan(0);
    (c.expected.imageToGeo as { image: { x: number; y: number }; geo: LatLngLit }[]).forEach((sample, i) => {
      const got = imageToGeo(transform, imageSize, sample.image);
      nearGeo(got, sample.geo, `${id} sample ${i}`);
    });
  });
});

describe('overlay golden fixtures: two-point cases (R23.9, 1e-9 deg)', () => {
  const twoPointCases = (golden.cases as any[]).filter((c) => c.kind === 'twoPoint');

  it('fixture has two-point cases', () => {
    expect(twoPointCases.length).toBeGreaterThan(0);
  });

  it.each(twoPointCases.map((c) => [c.id, c] as const))('%s: solveTwoPoint matches the fixture', (id, c) => {
    const { imageSize, p1, p2 } = c.input;
    const r = solveTwoPoint(imageSize, p1, p2);
    if (!c.expected.ok) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.check).toBe(c.expected.check);
      return;
    }
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const exp = c.expected.transform;
    nearGeo(r.transform.center, exp.center, `${id} center`);
    expect(Math.abs(r.transform.widthM - exp.widthM)).toBeLessThanOrEqual(TOL_DEG);
    expect(Math.abs(r.transform.heightM - exp.heightM)).toBeLessThanOrEqual(TOL_DEG);
    const dRot = Math.abs(r.transform.rotationDeg - exp.rotationDeg);
    expect(Math.min(dRot, Math.abs(360 - dRot))).toBeLessThanOrEqual(TOL_DEG);
    const got = corners(r.transform);
    (c.expected.corners as LatLngLit[]).forEach((cexp, i) => nearGeo(got[i], cexp, `${id} solved corner ${i}`));
  });
});

describe('cornersToGroundOverlay reconstructs the transform (design 7.4)', () => {
  // Every public overlay fixture carries the 4 server corners. Rebuilding the
  // centre/size/bearing from them must land back on the stored transform within
  // the 2 m tolerance (R9.6); here we hold it to a far tighter metres-scale bar
  // because the maths is the exact inverse at layout scale.
  const M_PER_DEG_LAT = (Math.PI / 180) * 6371008.8;
  it.each((publicFixture.cases as any[]).map((c) => [c.id, c.overlay] as const))('%s: recovers center/size/bearing', (_id, overlay) => {
    const g = cornersToGroundOverlay(overlay.corners);
    expect(g).not.toBeNull();
    if (!g) return;
    // Centre within ~1 mm.
    const dLatM = Math.abs(g.center.lat - overlay.center.lat) * M_PER_DEG_LAT;
    const dLngM = Math.abs(g.center.lng - overlay.center.lng) * M_PER_DEG_LAT * Math.cos(overlay.center.lat * Math.PI / 180);
    expect(dLatM).toBeLessThan(0.01);
    expect(dLngM).toBeLessThan(0.01);
    // Width/height within 1 mm of the stored metres.
    const widthM = (g.bounds.east - g.bounds.west) * M_PER_DEG_LAT * Math.cos(g.center.lat * Math.PI / 180);
    const heightM = (g.bounds.north - g.bounds.south) * M_PER_DEG_LAT;
    expect(Math.abs(widthM - overlay.widthM)).toBeLessThan(0.01);
    expect(Math.abs(heightM - overlay.heightM)).toBeLessThan(0.01);
    // Bearing within 1e-6°.
    const dB = Math.abs(g.bearing - overlay.rotationDeg);
    expect(Math.min(dB, 360 - dB)).toBeLessThan(1e-6);
  });

  it('returns null for missing or degenerate corners', () => {
    expect(cornersToGroundOverlay(null)).toBeNull();
    expect(cornersToGroundOverlay([])).toBeNull();
    expect(cornersToGroundOverlay([{ lat: 1, lng: 1 }, { lat: 1, lng: 1 }, { lat: 1, lng: 1 }])).toBeNull();
  });
});
