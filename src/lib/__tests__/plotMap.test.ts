// plotMap.ts against the shared contract fixture (plot-map-fixture.json, the same
// file web and backend test), plus the pan/zoom transform maths.
import fixture from '../fixtures/plot-map-fixture.json';
import {
  applyStatusEvent,
  applyStatuses,
  bookingAction,
  decidePollAction,
  describePlotMapError,
  hitTest,
  isPlotPropertyType,
  NOT_ELIGIBLE_LABEL,
  naturalCompare,
  newIdempotencyKey,
  normalisePlotNumber,
  searchPlots,
} from '../plotMap';
import {
  centerOn,
  clampTransform,
  fitContent,
  labelLevel,
  MAX_SCALE,
  normalizedToViewport,
  viewportToNormalized,
  zoomAt,
} from '../plotMapTransform';

const fx: any = fixture;
// The shared fixture's hitTest cases pin geometry for every polygon kind (cp and road
// included). The app default is now plots only, so these cases opt every kind in.
const ALL_KINDS: any[] = ['plot', 'cp', 'road', 'open', 'other'];

describe('normalisePlotNumber', () => {
  it.each(fx.normalise.cases as any[])('case %#', (c) => {
    const input = c.inputRepeat ? c.inputRepeat.char.repeat(c.inputRepeat.count) : c.input;
    const expected = c.expectedRepeat ? c.expectedRepeat.char.repeat(c.expectedRepeat.count) : c.expected;
    expect(normalisePlotNumber(input)).toBe(expected);
  });
});

describe('isPlotPropertyType', () => {
  it.each(fx.isPlotProject.cases as any[])('case %#', (c) => {
    expect(isPlotPropertyType(c.propertyType, c.projectType)).toBe(c.expected);
  });
  it('is an exact match, never a substring', () => {
    for (const t of ['Plotted Development', 'Island Villas', 'Highland Residency', 'Farm House']) {
      expect(isPlotPropertyType(t, null)).toBe(false);
    }
  });
});

describe('hitTest', () => {
  const plots = fx.payloads.public.plots;
  const { renderedWidthPx, renderedHeightPx, slopPx } = fx.hitTest;
  it.each(fx.hitTest.cases as any[])('case %#', (c) => {
    expect(hitTest(plots, c.x, c.y, { widthPx: renderedWidthPx, heightPx: renderedHeightPx, slopPx, kinds: ALL_KINDS })).toBe(c.expected);
  });
});

describe('searchPlots', () => {
  const plots = fx.payloads.public.plots;
  it.each(fx.search.cases as any[])('case %#', (c) => {
    expect(searchPlots(plots, c.query).map((p) => p.id)).toEqual(c.expected);
  });
});

describe('naturalCompare', () => {
  it('orders numbers numerically', () => {
    expect(['10', '2', '1A', '1'].sort(naturalCompare)).toEqual(['1', '1A', '2', '10']);
  });
});

describe('bookingAction (fixture bookButtonCases)', () => {
  const ctxFor = (viewer: string) => {
    if (viewer === 'anonymous' || viewer === 'public') {
      return { payload: fx.payloads.public, ctx: { signedIn: false, ownerSide: false } };
    }
    if (viewer === 'ownerSide') {
      return { payload: fx.payloads.ownerSide, ctx: { signedIn: true, ownerSide: true } };
    }
    const payload = fx.payloads[viewer];
    return {
      payload,
      ctx: { signedIn: true, ownerSide: false, viewer: payload.viewer, myRequests: payload.myRequests },
    };
  };
  it.each(fx.bookButtonCases as any[])('$viewer / plot $plot', (c) => {
    const { payload, ctx } = ctxFor(c.viewer);
    const plot = payload.plots.find((p: any) => p.id === c.plot);
    expect(plot).toBeDefined();
    // The master fixture stores the middle dot of 'Request bhej di · Cancel' double-encoded
    // (mojibake). Collapse any non-ASCII run to one dot so the test checks the contract,
    // not that encoding accident; reported in p4-verification.md.
    const fold = (s: string) => s.replace(/[^\x20-\x7e]+/g, '\u00b7');
    const got = bookingAction(plot, ctx);
    expect({ ...got, label: fold(got.label) }).toEqual({ ...c.expected, label: fold(c.expected.label) });
  });
});

describe('poll contract (fixture statusPoll)', () => {
  const held = { layoutId: fx.ids.layout, version: 3, seq: 7 };
  const opts = { ownerSide: false, hasOwnPending: false };

  it('unchanged -> noop', () => {
    expect(decidePollAction(held, fx.statusPoll.unchanged.response, opts)).toEqual({ kind: 'noop' });
  });

  it('changed -> repaint; broker with own pending also refetches', () => {
    const r = fx.statusPoll.changedPublic.response;
    const d = decidePollAction({ ...held, seq: 5 }, r, opts);
    expect(d).toMatchObject({ kind: 'repaint', seq: 7, alsoRefetch: false });
    expect(decidePollAction({ ...held, seq: 5 }, r, { ownerSide: false, hasOwnPending: true }))
      .toMatchObject({ alsoRefetch: true });
  });

  it('owner side always refetches after a repaint', () => {
    const d = decidePollAction({ ...held, seq: 5 }, fx.statusPoll.changedOwner.response, { ownerSide: true, hasOwnPending: false });
    expect(d).toMatchObject({ kind: 'repaint', alsoRefetch: true });
  });

  it('new layoutId/version -> refetch, statuses ignored', () => {
    const d = decidePollAction(fx.statusPoll.versionBump.clientHolds, fx.statusPoll.versionBump.response, opts);
    expect(d).toEqual({ kind: 'refetch' });
  });

  it('applyStatuses repaints from the map and updates owner pending counts', () => {
    const owner = fx.payloads.ownerSide.plots;
    const r = fx.statusPoll.changedOwner.response;
    const next = applyStatuses(owner, r.statuses, r.pending);
    const p2 = next.find((p: any) => p.id === '64f000000000000000001002');
    expect(p2!.pendingCount).toBe(2);
    const p4 = next.find((p: any) => p.id === '64f000000000000000001004');
    expect(p4!.status).toBe('sold');
  });

  it('applyStatusEvent: matches the layout, ignores others, keeps richer owner status', () => {
    const ev = fx.socketEvents.plotmap_status.payload;
    const plots = fx.payloads.public.plots;
    const r = applyStatusEvent(plots, held, ev);
    expect(r.applied).toBe(true);
    expect(r.plots.find((p: any) => p.id === '64f000000000000000001002')!.status).toBe('booked');
    expect(applyStatusEvent(plots, { ...held, layoutId: 'other' }, ev).applied).toBe(false);

    const owner = [{ ...fx.payloads.ownerSide.plots[3] }]; // sold
    const kept = applyStatusEvent(owner, held, {
      layoutId: held.layoutId, seq: 9, changes: [{ id: owner[0].id, status: 'booked' }],
    });
    expect(kept.plots[0].status).toBe('sold');
  });
});

describe('newIdempotencyKey', () => {
  it('is a UUID v4 the server regex accepts, and differs per call', () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).toMatch(re);
    expect(b).toMatch(re);
    expect(a).not.toBe(b);
  });
});

describe('describePlotMapError', () => {
  it('any 409 asks for a refresh', () => {
    expect(describePlotMapError(409, 'PLOT_NOT_AVAILABLE').refresh).toBe(true);
    expect(describePlotMapError(409, 'STATUS_CONFLICT').refresh).toBe(true);
    expect(describePlotMapError(409, 'SOMETHING_NEW').refresh).toBe(true);
  });
  it('a network failure keeps the same idempotency key; a 4xx does not', () => {
    expect(describePlotMapError(0, 'NETWORK').newKey).toBe(false);
    expect(describePlotMapError(503, null).newKey).toBe(false);
    expect(describePlotMapError(409, 'ALREADY_PENDING').newKey).toBe(true);
  });
  it('names the NOT_ELIGIBLE reason', () => {
    expect(describePlotMapError(403, 'NOT_ELIGIBLE', 'NOT_VERIFIED_AGENT').message).toMatch(/verified/);
  });
  it('every error code in the fixture is a known status family', () => {
    for (const [status, codes] of Object.entries(fx.errorCodes) as [string, string[]][]) {
      for (const code of codes) expect(describePlotMapError(Number(status), code).message.length).toBeGreaterThan(0);
    }
  });
});

describe('plotMapTransform (wrapper-transform pan/zoom prototype)', () => {
  // 400x800 phone viewport, 2000x1400 image -> fitted 400x280, centred vertically.
  const vw = 400;
  const vh = 800;
  const fit = fitContent(vw, vh, 2000, 1400);

  it('fits and centres the image', () => {
    expect(fit.cw).toBeCloseTo(400);
    expect(fit.ch).toBeCloseTo(280);
    expect(fit.ox).toBeCloseTo(0);
    expect(fit.oy).toBeCloseTo(260);
  });

  it('viewportToNormalized inverts normalizedToViewport at any transform', () => {
    const t = { scale: 3.2, tx: -120, ty: 40 };
    for (const [nx, ny] of [[0.1, 0.2], [0.5, 0.5], [0.93, 0.71]]) {
      const v = normalizedToViewport(t, nx, ny, fit);
      const n = viewportToNormalized(t, v.x, v.y, fit);
      expect(n.x).toBeCloseTo(nx, 6);
      expect(n.y).toBeCloseTo(ny, 6);
    }
  });

  it('identity: image corners land on the fitted box', () => {
    const tl = normalizedToViewport({ scale: 1, tx: 0, ty: 0 }, 0, 0, fit);
    const br = normalizedToViewport({ scale: 1, tx: 0, ty: 0 }, 1, 1, fit);
    expect(tl.x).toBeCloseTo(0);
    expect(tl.y).toBeCloseTo(260);
    expect(br.x).toBeCloseTo(400);
    expect(br.y).toBeCloseTo(540);
  });

  it('zoomAt keeps the content under the focal point fixed', () => {
    const t0 = { scale: 1.5, tx: 30, ty: -10 };
    const focal = { x: 250, y: 420 };
    const before = viewportToNormalized(t0, focal.x, focal.y, fit);
    const t1 = zoomAt(t0, focal.x, focal.y, 4.5, fit);
    const after = viewportToNormalized(t1, focal.x, focal.y, fit);
    expect(t1.scale).toBe(4.5);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('zoomAt clamps the scale to 1..8', () => {
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, 200, 400, 99, fit).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 2, tx: 0, ty: 0 }, 200, 400, 0.1, fit).scale).toBe(1);
  });

  it('clampTransform keeps at least 20% of the image on screen', () => {
    const far = clampTransform({ scale: 4, tx: 99999, ty: -99999 }, vw, vh, fit);
    const tl = normalizedToViewport(far, 0, 0, fit);
    const br = normalizedToViewport(far, 1, 1, fit);
    // scaled image is 1600 wide: at least 320 px (20%) stay inside the 400 px viewport
    const visibleW = Math.min(br.x, vw) - Math.max(tl.x, 0);
    expect(visibleW).toBeGreaterThanOrEqual(0.2 * 1600 - 1e-6);
    const visibleH = Math.min(br.y, vh) - Math.max(tl.y, 0);
    expect(visibleH).toBeGreaterThanOrEqual(0.2 * 1120 - 1e-6);
  });

  it('clampTransform leaves a sensible transform alone', () => {
    const t = { scale: 2, tx: -50, ty: 10 };
    expect(clampTransform(t, vw, vh, fit)).toEqual(t);
  });

  it('centerOn puts the plot in the middle of the viewport', () => {
    const t = centerOn(0.3, 0.4, 3, vw, vh, fit);
    const v = normalizedToViewport(t, 0.3, 0.4, fit);
    expect(v.x).toBeCloseTo(vw / 2, 4);
    expect(v.y).toBeCloseTo(vh / 2, 4);
  });

  it('labelLevel only changes at the thresholds', () => {
    expect([1, 1.4, 1.5, 2.4, 2.5, 3.9, 4, 8].map(labelLevel)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('a tap converts to the right plot after pan+zoom', () => {
    const plots = fx.payloads.public.plots;
    const t = zoomAt({ scale: 1, tx: 0, ty: 0 }, 100, 300, 3, fit);
    // where plot 1's label centre (0.125, 0.2) is on screen now
    const v = normalizedToViewport(t, 0.125, 0.2, fit);
    const n = viewportToNormalized(t, v.x, v.y, fit);
    expect(hitTest(plots, n.x, n.y, { widthPx: fit.cw * t.scale, heightPx: fit.ch * t.scale, slopPx: 12 }))
      .toBe('64f000000000000000001001');
  });
});

describe('cross-repo drift and leak guards', () => {
  // fixtureVersion 5 (multi-sheet). Previous pin: 9031b7a3... (version 4). The bytes
  // must equal the backend master, so .gitattributes keeps these files LF on Windows.
  it('fixture is the byte-identical master copy (same sha256 as backend and web)', () => {
    const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
    const buf = fs.readFileSync(path.join(__dirname, '../fixtures/plot-map-fixture.json'));
    expect(crypto.createHash('sha256').update(buf).digest('hex')).toBe('8c8699a54b553c9b440ad14c28d29f095ee7c77aa504358ab05faee1d563a4ff');
  });
  it('property-schema fixture is the byte-identical master copy', () => {
    const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
    const buf = fs.readFileSync(path.join(__dirname, '../fixtures/property-schema-fixture.json'));
    expect(crypto.createHash('sha256').update(buf).digest('hex')).toBe('4af0d573f3a876a25d36343f1ebc2ab2cbbbe77258cae4600409629d9266f4c7');
  });
  it('public payload carries no forbidden key anywhere', () => {
    const forbidden = new Set<string>(fx.publicAllowlist.forbiddenKeysAnywhere);
    const seen: string[] = [];
    const walk = (v: any, p: string) => {
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']'));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (forbidden.has(k)) seen.push(p + '.' + k); walk(x, p + '.' + k); }
    };
    walk(fx.payloads.public, 'public');
    expect(seen).toEqual([]);
  });
  it('mobile map components never read a private field off a public payload plot', () => {
    const fs = require('fs'); const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../../components/plotmap/PlotMapCanvas.tsx'), 'utf8');
    expect(src).not.toMatch(/\.(bookedBy|requesterSnapshot|phone|email)\b/);
  });
});

describe('hitTest kinds filter', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const road: any = { id: 'road', key: 'road', kind: 'road', poly: sq(0, 0.4, 1, 0.6) };
  const inRoad: any = { id: 'plot', key: 'plot', kind: 'plot', poly: sq(0.4, 0.45, 0.6, 0.55), status: 'available' };
  const cp: any = { id: 'cp', key: 'cp', kind: 'cp', poly: sq(0.0, 0.0, 0.2, 0.2) };
  const o = { widthPx: 1000, heightPx: 1000, slopPx: 12 };
  it('roads and other are not hit by default', () => {
    expect(hitTest([road], 0.1, 0.5, o)).toBeNull();
    expect(hitTest([cp], 0.1, 0.1, o)).toBeNull();
  });
  it('the slop pass also ignores unlisted kinds', () => {
    // 5px outside the road, inside the slop: hit before the filter, null now.
    expect(hitTest([road], 0.5, 0.395, o)).toBeNull();
    expect(hitTest([road], 0.5, 0.395, { ...o, kinds: ['road'] })).toBe('road');
  });
  it('a plot drawn inside a road is still hit, whichever comes first', () => {
    expect(hitTest([road, inRoad], 0.5, 0.5, o)).toBe('plot');
    expect(hitTest([road, inRoad], 0.5, 0.5, { ...o, kinds: ['plot', 'cp'] })).toBe('plot');
  });
  it('kinds can opt a kind back in', () => {
    expect(hitTest([cp], 0.1, 0.1, { ...o, kinds: ['plot', 'cp'] })).toBe('cp');
  });
});

describe('owner side booking label', () => {
  const plot: any = { id: 'p', key: 'p', kind: 'plot', poly: [], number: '1', status: 'available' };
  it('exposes the OWNER_SIDE text', () => {
    expect(NOT_ELIGIBLE_LABEL.OWNER_SIDE).toBe('Project owner side se request nahi bheji ja sakti.');
  });
  it('owner side sees owner actions, not a Book button', () => {
    expect(bookingAction(plot, { signedIn: true, ownerSide: true }).action).toBe('owner_actions');
  });
  it('a viewer reporting owner_side without ctx.ownerSide gets the OWNER_SIDE reason', () => {
    const r = bookingAction(plot, {
      signedIn: true, ownerSide: false, viewer: { role: 'owner_side', canRequest: false, reason: 'OWNER_SIDE' },
    });
    expect(r).toMatchObject({ action: 'not_eligible', enabled: false, label: NOT_ELIGIBLE_LABEL.OWNER_SIDE });
  });
  it('a plain user role can request when the server says canRequest', () => {
    const r = bookingAction(plot, {
      signedIn: true, ownerSide: false, viewer: { role: 'broker', canRequest: true, reason: null }, myRequests: [],
    });
    expect(r).toMatchObject({ action: 'request', enabled: true });
  });
  it('a ROLE_NOT_ALLOWED reason keeps its own text', () => {
    const r = bookingAction(plot, {
      signedIn: true, ownerSide: false, viewer: { role: 'broker', canRequest: false, reason: 'ROLE_NOT_ALLOWED' },
    });
    expect(r.label).toBe(NOT_ELIGIBLE_LABEL.ROLE_NOT_ALLOWED);
  });
});