// Multi-sheet helpers in plotMap.ts against fixtureVersion 5 of the shared
// plot-map fixture (sheetPayloads, sheetSearch), plus the leak guard on the
// new `?sheets=1` payloads.
import fixture from '../fixtures/plot-map-fixture.json';
import { plotsForSheet, searchAcrossSheets, sheetOfPlot, sheetsOf } from '../plotMap';

const fx: any = fixture;
const multi = fx.sheetPayloads.public;
const legacy = fx.sheetPayloads.legacySingleSheetsOne;

describe('sheetsOf', () => {
  it('multi-sheet payload: three sheets ordered by idx', () => {
    expect(sheetsOf(multi).map((s) => [s.idx, s.name])).toEqual([[0, 'Sheet 1'], [1, 'Phase 2'], [2, 'Phase 3']]);
  });
  it('orders by idx even when the server sends them shuffled', () => {
    const shuffled = { ...multi, sheets: [multi.sheets[2], multi.sheets[0], multi.sheets[1]] };
    expect(sheetsOf(shuffled).map((s) => s.idx)).toEqual([0, 1, 2]);
  });
  it('payload without sheets (old shape) is one virtual sheet 0 with the payload image', () => {
    const old = fx.payloads.public;
    const out = sheetsOf(old);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ idx: 0, name: 'Sheet 1', image: old.image });
  });
  it('single-sheet ?sheets=1 payload is one sheet (no tab strip)', () => {
    expect(sheetsOf(legacy)).toHaveLength(1);
    expect(sheetsOf(legacy)[0].name).toBe('Sheet 1');
  });
  it('sheets: [] falls back to the virtual sheet', () => {
    expect(sheetsOf({ ...multi, sheets: [] })).toHaveLength(1);
  });
});

describe('plotsForSheet / sheetOfPlot', () => {
  it('the per-sheet lists partition every plot exactly once', () => {
    const ids = sheetsOf(multi).flatMap((s) => plotsForSheet(multi.plots, s.idx).map((p: any) => p.id));
    expect(ids.sort()).toEqual(multi.plots.map((p: any) => p.id).sort());
  });
  it('a plot without `sheet` is on sheet 0', () => {
    const old = fx.payloads.public.plots;
    expect(plotsForSheet(old, 0)).toHaveLength(old.length);
    expect(plotsForSheet(old, 1)).toHaveLength(0);
  });
  it('sheetOfPlot resolves the sheet of a plot id, null for an unknown id', () => {
    expect(sheetOfPlot(multi.plots, '64f000000000000000001111')).toBe(2);
    expect(sheetOfPlot(multi.plots, '64f000000000000000001001')).toBe(0);
    expect(sheetOfPlot(multi.plots, 'nope')).toBeNull();
  });
});

describe('searchAcrossSheets (fixture sheetSearch)', () => {
  it.each(fx.sheetSearch.cases as any[])('query %j', (c) => {
    expect(searchAcrossSheets(multi.plots, c.query)).toEqual(c.expected);
  });
  it('never returns a non-plot (cp / road)', () => {
    const kinds = new Map(multi.plots.map((p: any) => [p.id, p.kind]));
    for (const q of ['1', '2', '4', '9', 'C']) {
      for (const h of searchAcrossSheets(multi.plots, q)) expect(kinds.get(h.plotId)).toBe('plot');
    }
  });
});

describe('?sheets=1 payloads carry only allowlisted keys (public leak guard)', () => {
  const allow = fx.publicAllowlist.sheetsMode;
  const forbidden = new Set<string>(fx.publicAllowlist.forbiddenKeysAnywhere);

  it('top level, sheet, sheet counts and plot keys stay inside the allowlist', () => {
    for (const payload of [multi, legacy]) {
      for (const k of Object.keys(payload)) expect(allow.topLevel).toContain(k);
      for (const sh of payload.sheets) {
        for (const k of Object.keys(sh)) expect(allow.sheet).toContain(k);
        for (const k of Object.keys(sh.counts)) expect(allow.sheetCounts).toContain(k);
      }
      for (const p of payload.plots) for (const k of Object.keys(p)) expect(allow.plot).toContain(k);
    }
  });
  it('no forbidden key at any depth', () => {
    const seen: string[] = [];
    const walk = (v: any, path: string) => {
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) { if (forbidden.has(k)) seen.push(`${path}.${k}`); walk(x, `${path}.${k}`); }
      }
    };
    walk(multi, 'public');
    walk(legacy, 'legacy');
    expect(seen).toEqual([]);
  });
});
