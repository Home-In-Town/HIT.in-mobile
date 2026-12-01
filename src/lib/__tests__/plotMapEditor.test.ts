// Pure Layout Editor logic (design 6, 7, 9, 11.1).
import {
  LOW_QUALITY_SCORE, applyEditResult, blockerText, canEditNumber, canGenerate, canPublish, describeEditorError,
  describeFromError, describeSheetProblem, flagLabel, flaggedPlotIds, isOldServerEditError, nextAfterEdit,
  nextUploadable, nonPlotShapes, qualityNotice, resolveAfterPublishConflict, resolveEditorView, reviewRows,
  sheetActions, sheetNeedsAttention, validatePick, validatePlotNumber, warningText,
  type EditorOp,
} from '../plotMapEditor';
import { computeViewport, frozenViewport } from '../plotMapViewport';
import type { DraftPlot, LayoutListItem } from '../../types/plotmapEditor';

const item = (id: string, state: LayoutListItem['state'], extra: Partial<LayoutListItem> = {}): LayoutListItem => ({
  id, state, ...extra,
});
const sq = (x: number, y: number, w = 0.1) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];
const plot = (id: string, number: string | null, extra: Partial<DraftPlot> = {}): DraftPlot => ({
  id, key: id, number, kind: 'plot', poly: sq(0.1, 0.1), ...extra,
});

describe('resolveEditorView', () => {
  it('empty list -> empty, and asks for the live probe', () => {
    const r = resolveEditorView([]);
    expect(r.view).toBe('empty');
    expect(r.needsProbe).toBe(true);
  });

  it('generating wins over review, live and failed', () => {
    const r = resolveEditorView([
      item('f', 'failed'), item('g', 'generating'), item('r', 'review'), item('p', 'published', { isLive: true }),
    ]);
    expect(r).toMatchObject({ view: 'generating', layoutId: 'g' });
  });

  it('review wins over live', () => {
    expect(resolveEditorView([item('r', 'review'), item('p', 'published', { isLive: true })]).view).toBe('review');
  });

  it('[failed(newest), published(isLive)] -> live with the banner flag (reason read first)', () => {
    const noFailureYet = resolveEditorView([item('f', 'failed'), item('p', 'published', { isLive: true })]);
    expect(noFailureYet).toMatchObject({ view: 'live', layoutId: 'p', banner: true, failureReadId: 'f' });
    const timeout = resolveEditorView([
      item('f', 'failed', { failure: { code: 'TIMEOUT' } }), item('p', 'published', { isLive: true }),
    ]);
    expect(timeout).toMatchObject({ view: 'live', banner: true });
    expect(timeout.failureReadId).toBeUndefined();
  });

  it('CANCELLED newest + live -> live with banner false', () => {
    const r = resolveEditorView([
      item('f', 'failed', { failure: { code: 'CANCELLED' } }), item('p', 'published', { isLive: true }),
    ]);
    expect(r).toMatchObject({ view: 'live', banner: false });
  });

  it('live is the newest (no failed after it) -> no banner', () => {
    const r = resolveEditorView([item('p', 'published', { isLive: true }), item('f', 'failed')]);
    expect(r).toMatchObject({ view: 'live', banner: false });
  });

  it('failed-only -> failed view, reads the failure once; CANCELLED alone -> neutral note', () => {
    expect(resolveEditorView([item('f', 'failed')], 'none')).toMatchObject({
      view: 'failed', layoutId: 'f', neutralNote: false, failureReadId: 'f',
    });
    const c = resolveEditorView([item('f', 'failed', { failure: { code: 'CANCELLED' } })], 'none');
    expect(c).toMatchObject({ view: 'failed', neutralNote: true });
    expect(c.failureReadId).toBeUndefined();
  });

  it('archived layouts are ignored', () => {
    expect(resolveEditorView([item('a', 'archived')], 'none').view).toBe('empty');
  });

  describe('live probe (E5 is limited to 20 items)', () => {
    const noLive = [item('f', 'failed', { failure: { code: 'TIMEOUT' } })];
    it("probe 'live' with no isLive item -> live from E2", () => {
      expect(resolveEditorView(noLive, 'live')).toMatchObject({ view: 'live', liveFromProbe: true, needsProbe: false });
    });
    it("probe 'none' -> failed / empty, no further probe", () => {
      expect(resolveEditorView(noLive, 'none')).toMatchObject({ view: 'failed', needsProbe: false });
      expect(resolveEditorView([], 'none')).toMatchObject({ view: 'empty', needsProbe: false });
    });
    it('probe undefined (not run or it failed) -> failed / empty and needsProbe', () => {
      expect(resolveEditorView(noLive, undefined)).toMatchObject({ view: 'failed', needsProbe: true });
    });
    it('is not requested when an isLive item exists or a draft exists', () => {
      expect(resolveEditorView([item('p', 'published', { isLive: true })]).needsProbe).toBe(false);
      expect(resolveEditorView([item('r', 'review')]).needsProbe).toBe(false);
    });
  });

  it('E9 NOT_DRAFT + list with an isLive layout and no draft -> live with the already-published notice', () => {
    const r = resolveAfterPublishConflict([item('p', 'published', { isLive: true })]);
    expect(r).toEqual({ view: 'live', notice: 'Layout pehle hi publish ho chuka hai' });
    expect(resolveAfterPublishConflict([item('r', 'review')])).toEqual({ view: 'review', notice: null });
  });
});

describe('validatePick', () => {
  const png = { name: 'a.png', mimeType: 'image/png', width: 2000, height: 1500, fileSize: 1000 };
  const ctx = { currentCount: 0, maxSheets: 10 };

  it('long side boundaries 599 / 600 / 1499 / 1500', () => {
    expect(validatePick({ ...png, width: 599, height: 500 }, ctx)).toMatchObject({ ok: false, code: 'IMAGE_TOO_SMALL' });
    expect(validatePick({ ...png, width: 600, height: 500 }, ctx)).toMatchObject({ ok: true, warning: expect.any(String) });
    expect(validatePick({ ...png, width: 1499, height: 500 }, ctx)).toMatchObject({ ok: true, warning: expect.any(String) });
    const good = validatePick({ ...png, width: 1500, height: 500 }, ctx);
    expect(good).toEqual({ ok: true });
  });

  it('25 MB boundary', () => {
    expect(validatePick({ ...png, fileSize: 25 * 1024 * 1024 }, ctx).ok).toBe(true);
    expect(validatePick({ ...png, fileSize: 25 * 1024 * 1024 + 1 }, ctx)).toMatchObject({ ok: false, code: 'TOO_LARGE' });
  });

  it('PDF is rejected with the PDF hint, by mime and by extension', () => {
    const byMime = validatePick({ name: 'plan', mimeType: 'application/pdf' }, ctx);
    expect(byMime).toMatchObject({ ok: false, code: 'PDF' });
    expect((byMime as any).message).toMatch(/PDF hai\?/);
    expect(validatePick({ name: 'plan.pdf', mimeType: null }, ctx)).toMatchObject({ ok: false, code: 'PDF' });
  });

  it('only png/jpeg: webp and unknown are blocked; jpg by extension is fine', () => {
    expect(validatePick({ ...png, mimeType: 'image/webp', name: 'a.webp' }, ctx)).toMatchObject({ ok: false, code: 'NOT_IMAGE' });
    expect(validatePick({ name: 'a.jpg', width: 2000, height: 2000 }, ctx).ok).toBe(true);
  });

  it('count over the limit; default limit is 10; missing size and dimensions are not blocked', () => {
    expect(validatePick(png, { currentCount: 10, maxSheets: 10 })).toMatchObject({ ok: false, code: 'TOO_MANY_SHEETS' });
    expect(validatePick(png, { currentCount: 9 }).ok).toBe(true);
    expect(validatePick(png, { currentCount: 10 })).toMatchObject({ ok: false, code: 'TOO_MANY_SHEETS' });
    expect(validatePick({ name: 'a.png', mimeType: 'image/png' }, ctx)).toEqual({ ok: true });
  });
});

describe('upload queue helpers', () => {
  it('starts at most 2 at a time', () => {
    const rows = [
      { id: 'a', status: 'uploading' }, { id: 'b', status: 'queued' }, { id: 'c', status: 'queued' },
    ];
    expect(nextUploadable(rows, 2)).toEqual(['b']);
    expect(nextUploadable([{ id: 'x', status: 'queued' }, { id: 'y', status: 'queued' }, { id: 'z', status: 'queued' }])).toEqual(['x', 'y']);
  });
  it('Generate needs one done row and nothing uploading', () => {
    expect(canGenerate([{ status: 'done' }, { status: 'failed' }])).toBe(true);
    expect(canGenerate([{ status: 'done' }, { status: 'uploading' }])).toBe(false);
    expect(canGenerate([{ status: 'failed' }])).toBe(false);
    expect(canGenerate([])).toBe(false);
  });
});

describe('validatePlotNumber', () => {
  it('trims, upper-cases, limits characters and length', () => {
    expect(validatePlotNumber('  12a ')).toEqual({ ok: true, value: '12A' });
    expect(validatePlotNumber('A-12/3')).toEqual({ ok: true, value: 'A-12/3' });
    expect(validatePlotNumber('1'.repeat(20))).toMatchObject({ ok: true });
    expect(validatePlotNumber('1'.repeat(21))).toMatchObject({ ok: false });
    expect(validatePlotNumber('12.5')).toMatchObject({ ok: false });
    expect(validatePlotNumber('   ')).toMatchObject({ ok: false });
  });
});

describe('applyEditResult', () => {
  const base = {
    plots: [plot('p1', '1'), plot('p2', '1', { flags: ['dup_number'] }), plot('p3', '3')],
    version: 4,
    blockers: [{ code: 'DUP_NUMBER', plotIds: ['p1', 'p2'], count: 2 }],
  };

  it('number edit patches the plot, bumps the version and replaces blockers (with reflagged)', () => {
    const out = applyEditResult(base, { plotId: 'p1' }, {
      plot: { id: 'p1', number: '2', flags: [] },
      reflagged: [{ id: 'p2', flags: [] }],
      layout: { version: 5, blockers: [] },
    });
    expect(out.version).toBe(5);
    expect(out.blockers).toEqual([]);
    expect(out.plots.find((p) => p.id === 'p1')!.number).toBe('2');
    expect(out.plots.find((p) => p.id === 'p2')!.flags).toEqual([]);
    expect(out.plots.find((p) => p.id === 'p1')!.poly).toEqual(base.plots[0].poly); // geometry untouched
  });

  it('delete removes the plot', () => {
    const out = applyEditResult(base, { plotId: 'p3', deleted: true }, { layout: { version: 5, blockers: [] } });
    expect(out.plots.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('keeps version and blockers when the response has no layout', () => {
    const out = applyEditResult(base, { plotId: 'p1' }, { plot: { id: 'p1', number: '9' } });
    expect(out.version).toBe(4);
    expect(out.blockers).toBe(base.blockers);
  });

  it('kind change patches kind and cleared number', () => {
    const out = applyEditResult(base, { plotId: 'p1' }, { plot: { id: 'p1', kind: 'road', number: null }, layout: { version: 5 } });
    expect(out.plots[0]).toMatchObject({ kind: 'road', number: null });
  });

  it('frozen viewport stays the same after the outermost plot is deleted, new key recomputes', () => {
    const plots: DraftPlot[] = [
      plot('a', '1', { poly: sq(0.1, 0.1, 0.1) }),
      plot('b', '2', { poly: sq(0.7, 0.7, 0.1) }),
    ];
    const first = frozenViewport(null, 'L:0:1', () => computeViewport(plots));
    const after = applyEditResult({ plots, version: 1, blockers: [] }, { plotId: 'b', deleted: true }, { layout: { version: 2 } });
    const same = frozenViewport(first, 'L:0:1', () => computeViewport(after.plots));
    expect(same.box).toEqual(first.box);
    const fresh = frozenViewport(first, 'L:0:2', () => computeViewport(after.plots));
    expect(fresh.box).not.toEqual(first.box);
  });
});

describe('canPublish / actions / next step', () => {
  const ok = { layoutState: 'review', blockers: [], busy: false, version: 3 };
  it('needs review, no blockers, not busy, integer version', () => {
    expect(canPublish(ok)).toBe(true);
    expect(canPublish({ ...ok, blockers: [{ code: 'NO_NUMBER' }] })).toBe(false);
    expect(canPublish({ ...ok, busy: true })).toBe(false);
    expect(canPublish({ ...ok, locked: true })).toBe(false);
    expect(canPublish({ ...ok, layoutState: 'generating' })).toBe(false);
    expect(canPublish({ ...ok, version: 1.5 })).toBe(false);
    expect(canPublish({ ...ok, version: undefined })).toBe(false);
    expect(canPublish({ ...ok, version: 0 })).toBe(true);
    expect(canPublish({ ...ok, sheets: [{ state: 'generating' }] })).toBe(false);
  });

  it('Remove is hidden for the last sheet and in generating; Retry only in generating/review', () => {
    expect(sheetActions('review', 2)).toEqual({ retry: true, remove: true, discardInstead: false });
    expect(sheetActions('review', 1)).toEqual({ retry: true, remove: false, discardInstead: true });
    expect(sheetActions('generating', 3)).toEqual({ retry: true, remove: false, discardInstead: false });
    expect(sheetActions('failed', 1).retry).toBe(false);
  });

  it('E26 / E25 reload E6; an edit patches locally', () => {
    expect(nextAfterEdit('removeSheet')).toBe('reloadE6');
    expect(nextAfterEdit('retrySheet')).toBe('reloadE6');
    expect(nextAfterEdit('edit')).toBe('patch');
  });
});

describe('plot kinds and the review list', () => {
  const mixed: DraftPlot[] = [
    plot('p10', '10'), plot('p2', '2', { flags: ['no_number'] }), plot('c1', null, { kind: 'cp' }),
    plot('r1', null, { kind: 'road' }), plot('o1', null, { kind: 'other' }), plot('r2', null, { kind: 'road' }),
    plot('op', null, { kind: 'open' }),
  ];

  it('canEditNumber is true only for plot', () => {
    expect(canEditNumber({ kind: 'plot' })).toBe(true);
    for (const k of ['cp', 'road', 'open', 'other'] as const) expect(canEditNumber({ kind: k })).toBe(false);
  });

  it('nonPlotShapes lists road/open/other with kind + index labels and no plot/cp', () => {
    const out = nonPlotShapes(mixed);
    expect(out.map((x) => x.label)).toEqual(['Road 1', 'Other 1', 'Road 2', 'Open 1']);
    expect(out.map((x) => x.plot.id)).toEqual(['r1', 'o1', 'r2', 'op']);
  });

  it('Sab / Dhyan do / Anya shapes', () => {
    expect(reviewRows(mixed, 'all').map((p) => p.id)).toEqual(['p2', 'p10', 'c1']);
    expect(reviewRows(mixed, 'flagged').map((p) => p.id)).toEqual(['p2']);
    expect(reviewRows(mixed, 'other').map((p) => p.id)).toEqual(['r1', 'o1', 'r2', 'op']);
  });

  it('flagged ids = plots with flags + blocker plot ids', () => {
    const ids = flaggedPlotIds(mixed, [{ code: 'DUP_NUMBER', plotIds: ['p10'] }]);
    expect([...ids].sort()).toEqual(['p10', 'p2']);
  });
});

describe('isOldServerEditError', () => {
  const T = 'Send exactly one of number or deleted';
  it('true only for 400 INVALID_BODY with the old controller text', () => {
    expect(isOldServerEditError(400, 'INVALID_BODY', T)).toBe(true);
    expect(isOldServerEditError(400, 'INVALID_AREA', T)).toBe(false);
    expect(isOldServerEditError(400, 'INVALID_AREA_UNIT', 'x')).toBe(false);
    expect(isOldServerEditError(400, 'INVALID_KIND', 'x')).toBe(false);
    expect(isOldServerEditError(400, 'INVALID_BODY', 'Only plots have a number')).toBe(false);
    expect(isOldServerEditError(409, 'INVALID_BODY', T)).toBe(false);
  });
});

describe('blocker, warning and flag text', () => {
  it('known blockers get Hinglish text, unknown shows the server message', () => {
    for (const code of ['NO_PLOTS', 'NO_NUMBER', 'DUP_NUMBER', 'SHEET_FAILED']) {
      expect(blockerText({ code })).toMatch(/[a-z]/);
      expect(blockerText({ code, message: 'ENGLISH' })).not.toContain('ENGLISH');
    }
    expect(blockerText({ code: 'NO_NUMBER', count: 3 })).toContain('(3)');
    expect(blockerText({ code: 'WEIRD', message: 'Kuch aur' })).toBe('Kuch aur');
    expect(blockerText({ code: 'WEIRD' })).toMatch(/Publish/);
  });

  it('warningText: cross-check codes keep the 400-char server message whole', () => {
    const msg = '1, 2, 3 '.repeat(50).slice(0, 400);
    const t = warningText({ code: 'TABLE_ONLY_PLOT', message: msg });
    expect(t.severity).toBe('warning');
    expect(t.action).toBe('check_plots');
    expect(t.serverMessage).toBe(msg);
    expect(warningText({ code: 'LOW_RESOLUTION' }).text).toMatch(/chhoti/);
    expect(warningText({ code: 'NEW_CODE', message: 'Server text' }).text).toBe('Server text');
  });

  it('flagLabel maps known flags and falls back to the code', () => {
    expect(flagLabel('dup_number')).toMatch(/dobara/);
    expect(flagLabel({ code: 'weird', message: 'Msg' })).toBe('Msg');
    expect(flagLabel('weird')).toBe('weird');
  });
});

describe('describeSheetProblem', () => {
  const failed = (code?: string, message?: string) => ({ state: 'failed' as const, failure: code ? { code, message } : null });

  const table: Array<[string, string, string, string]> = [
    // code, action when generating/review, action when layout failed, severity
    ['NOT_A_PLOT_LAYOUT', 'sharper_image', 'reimport', 'error'],
    ['NO_PLOTS_FOUND', 'crop_drawing', 'reimport', 'error'],
    ['TIMEOUT', 'retry_sheet', 'reimport', 'error'],
    ['ENGINE_ERROR', 'retry_sheet', 'reimport', 'error'],
    ['TOO_MANY_PLOTS', 'phase_wise', 'reimport', 'error'],
    ['CANCELLED', 'reimport', 'reimport', 'neutral'],
    ['LOW_RESOLUTION', 'sharper_image', 'reimport', 'error'],
    ['IMAGE_TOO_SMALL', 'sharper_image', 'reimport', 'error'],
    ['IMAGE_UNREADABLE', 'sharper_image', 'reimport', 'error'],
  ];
  it.each(table)('%s', (code, whileDraft, whenFailed, severity) => {
    expect(describeSheetProblem(failed(code), 'review')).toMatchObject({ action: whileDraft, severity, rawCode: code });
    expect(describeSheetProblem(failed(code), 'generating').action).toBe(whileDraft);
    expect(describeSheetProblem(failed(code), 'failed').action).toBe(whenFailed);
  });

  it('TIMEOUT: retry only when E25 is accepted (generating/review)', () => {
    expect(describeSheetProblem(failed('TIMEOUT'), 'failed').action).toBe('reimport');
    expect(describeSheetProblem(failed('TIMEOUT'), 'review').action).toBe('retry_sheet');
    expect(describeSheetProblem(failed('TIMEOUT'), 'generating').action).toBe('retry_sheet');
  });

  it('unknown code and missing failure never throw, raw code kept', () => {
    const u = describeSheetProblem(failed('SOMETHING_NEW', 'engl'), 'review');
    expect(u).toMatchObject({ rawCode: 'SOMETHING_NEW', severity: 'error', action: 'retry_sheet', serverMessage: 'engl' });
    expect(describeSheetProblem(failed('SOMETHING_NEW'), 'failed').action).toBe('reimport');
    expect(() => describeSheetProblem({ state: 'failed' }, 'review')).not.toThrow();
    expect(describeSheetProblem({ state: 'failed' }, 'review').rawCode).toBeNull();
  });

  it('cross-check warnings on a done sheet are warnings with check_plots and the full message', () => {
    const msg = 'x'.repeat(400);
    const p = describeSheetProblem({ state: 'done', warnings: [{ code: 'DRAWING_ONLY_PLOT', message: msg }] }, 'review');
    expect(p).toMatchObject({ severity: 'warning', action: 'check_plots', serverMessage: msg });
  });

  it('cross-check warnings alone do not set the tab warning dot; other warnings and quality do', () => {
    expect(sheetNeedsAttention({ state: 'done', warnings: [{ code: 'TABLE_ONLY_PLOT' }, { code: 'DRAWING_ONLY_PLOT' }] })).toBe(false);
    expect(sheetNeedsAttention({ state: 'done', warnings: [{ code: 'LOW_RESOLUTION' }] })).toBe(true);
    expect(sheetNeedsAttention({ state: 'done', quality: { score: 10 } })).toBe(true);
    expect(sheetNeedsAttention({ state: 'failed' })).toBe(true);
    expect(sheetNeedsAttention({ state: 'done' })).toBe(false);
  });
});

describe('qualityNotice', () => {
  it('absent quality -> nothing; 60 -> nothing; 59 -> notice', () => {
    expect(LOW_QUALITY_SCORE).toBe(60);
    expect(qualityNotice(undefined)).toBeNull();
    expect(qualityNotice({})).toBeNull();
    expect(qualityNotice({ score: 60 })).toBeNull();
    expect(qualityNotice({ score: 59, grade: 'C' })).toMatchObject({ score: 59, grade: 'C' });
  });
  it('a failed check shows even with a good score, with its message verbatim', () => {
    const n = qualityNotice({ score: 90, checks: [{ code: 'A', ok: true, message: 'fine' }, { code: 'B', ok: false, message: 'Numbers kam' }] });
    expect(n).toMatchObject({ score: 90, messages: ['Numbers kam'] });
  });
});

describe('describeEditorError', () => {
  const d = (op: EditorOp, status: number, code?: string | null, serverMessage?: string, retryAfterSeconds?: number) =>
    describeEditorError(op, { status, code, serverMessage, retryAfterSeconds });

  describe('429 is decided by status first', () => {
    it('daily quota: QUOTA + server text with "poori ho gayi" -> shown verbatim, no wait', () => {
      const text = 'Aaj ki limit poori ho gayi, kal try karo';
      const r = d('generate', 429, 'QUOTA', text);
      expect(r.message).toBe(text);
      expect(r.retryable).toBe(false);
      expect(r.disableMs).toBe(0);
    });
    it("limiter 'QUOTA' with English text -> rate-limit text and a disable for Retry-After", () => {
      const r = d('edit', 429, 'QUOTA', 'Too many requests, please try again later.', 30);
      expect(r.message).toBe('Bahut jaldi jaldi ho gaya, thodi der baad try karo (30 sec)');
      expect(r.disableMs).toBe(30_000);
      expect(r.keepInput).toBe(true);
      expect(r.reload).toBe('none');
    });
    it('429 with no code (RATE_LIMITED / null) and no Retry-After -> 60 s', () => {
      for (const code of [null, 'RATE_LIMITED']) {
        const r = d('publish', 429, code, 'Too many requests', undefined);
        expect(r.disableMs).toBe(60_000);
        expect(r.message).toContain('Bahut jaldi jaldi ho gaya');
      }
    });
    it('upload 429 goes the same way', () => {
      expect(d('upload', 429, 'RATE_LIMITED', '', 12).disableMs).toBe(12_000);
    });
  });

  it('E25 QUOTA (non-429 status) and generator errors', () => {
    expect(d('retrySheet', 400, 'QUOTA').message).toBe('Aaj ki sheets ki limit poori ho gayi');
    expect(d('retrySheet', 503, 'GENERATOR_NOT_CONFIGURED').message).toBe('Generator abhi available nahi hai');
    expect(d('generate', 502, 'JOB_START_FAILED').message).toBe('Generator start nahi hua, dobara try karo');
    expect(d('retrySheet', 502, 'JOB_START_FAILED').message).toBe('Generator start nahi hua, dobara try karo');
  });

  it('E4 duplicate imageKey: INVALID_IMAGE_KEY or INVALID_BODY drop the key', () => {
    for (const code of ['INVALID_IMAGE_KEY', 'INVALID_BODY']) {
      const r = d('generate', 400, code, 'imageKey is not a plot-map image of this project');
      expect(r.message).toBe('Image sahi nahi mili, dobara upload karo');
      expect(r.dropKey).toBe(true);
    }
  });

  it('E4 ALREADY_RUNNING reloads E5; network on generate/publish is ambiguous and reloads E5', () => {
    expect(d('generate', 409, 'ALREADY_RUNNING').reload).toBe('E5');
    expect(d('generate', 0, 'NETWORK')).toMatchObject({ ambiguous: true, reload: 'E5' });
    expect(d('publish', 0, 'NETWORK')).toMatchObject({ ambiguous: true, reload: 'E5' });
    expect(d('edit', 0, 'NETWORK')).toMatchObject({ ambiguous: false, reload: 'none' });
  });

  it('E8: DUP_NUMBER does not reload and keeps the input; INVALID_NUMBER keeps input', () => {
    expect(d('edit', 409, 'DUP_NUMBER')).toMatchObject({ reload: 'none', keepInput: true });
    expect(d('edit', 400, 'INVALID_NUMBER')).toMatchObject({ reload: 'none', keepInput: true });
  });

  it('E8: LAYOUT_VERSION reloads E6 and keeps the input; NOT_DRAFT reloads E5; PLOT_NOT_FOUND reloads E6', () => {
    expect(d('edit', 409, 'LAYOUT_VERSION')).toMatchObject({ reload: 'E6', keepInput: true, message: 'Layout update ho gaya, refresh kiya' });
    expect(d('edit', 409, 'NOT_DRAFT').reload).toBe('E5');
    expect(d('edit', 404, 'PLOT_NOT_FOUND').reload).toBe('E6');
  });

  it('LAYOUT_PUBLISHING on E8, E10, E25, E26: no reload, input kept, 5 s disable', () => {
    for (const op of ['edit', 'discard', 'retrySheet', 'removeSheet'] as EditorOp[]) {
      expect(d(op, 409, 'LAYOUT_PUBLISHING')).toMatchObject({ reload: 'none', keepInput: true, disableMs: 5000 });
    }
    expect(d('publish', 409, 'LAYOUT_PUBLISHING').disableMs).toBe(5000);
  });

  it('E9: NOT_DRAFT reload E5, PUBLISH_BLOCKED reload E6, BOOKED_PLOTS_UNMATCHED stays, version conflict reload E6', () => {
    expect(d('publish', 409, 'NOT_DRAFT').reload).toBe('E5');
    expect(d('publish', 409, 'PUBLISH_BLOCKED').reload).toBe('E6');
    expect(d('publish', 409, 'BOOKED_PLOTS_UNMATCHED', 'Booked plots missing').message).toBe('Booked plots missing');
    expect(d('publish', 409, 'BOOKED_PLOTS_UNMATCHED').reload).toBe('none');
    expect(d('publish', 409, 'LAYOUT_VERSION')).toMatchObject({ reload: 'E6' });
  });

  it('LAYOUT_NOT_FOUND / SHEET_NOT_FOUND reload E5; E26 last sheet; E8 non-plot number', () => {
    expect(d('discard', 404, 'LAYOUT_NOT_FOUND')).toMatchObject({ reload: 'E5', message: 'Layout ya sheet ab nahi hai' });
    expect(d('removeSheet', 404, 'SHEET_NOT_FOUND').reload).toBe('E5');
    expect(d('removeSheet', 400, 'INVALID_BODY').message).toBe('Ye aakhri sheet hai, poora layout discard karo');
    expect(d('edit', 400, 'INVALID_BODY', 'Only plots have a number')).toMatchObject({ message: 'Is box ka number nahi hota', reload: 'E6' });
  });

  it('BE-1 validation codes are inline field errors and never switch the controls off', () => {
    expect(d('edit', 400, 'INVALID_AREA').message).toBe('Area 0 se zyada honi chahiye');
    expect(d('edit', 400, 'INVALID_AREA_UNIT').message).toBe('Unit chuno');
    expect(d('edit', 400, 'INVALID_KIND').message).toBe('Type galat hai');
    expect(d('edit', 400, 'INVALID_KIND').retryable).toBe(true);
  });

  it('old-server edit text -> not available, not retryable', () => {
    const r = d('edit', 400, 'INVALID_BODY', 'Send exactly one of number or deleted');
    expect(r.message).toBe('Ye edit abhi server par available nahi hai');
    expect(r.retryable).toBe(false);
  });

  it('E5: 404 / 403 are fatal views; 5xx and unknown show text', () => {
    expect(d('list', 404, 'PLOTMAP_NOT_AVAILABLE')).toMatchObject({ fatal: 'unavailable', message: 'Plot map is project ke liye enabled nahi hai' });
    expect(d('list', 403, 'FORBIDDEN')).toMatchObject({ fatal: 'forbidden', message: 'Aapko is kaam ka adhikar nahi hai' });
    expect(d('list', 403, null, 'Forbidden').fatal).toBe('forbidden');
    expect(d('list', 500, null).message).toMatch(/Server/);
    expect(d('list', 418, 'MYSTERY', 'raw english').message).toBe('raw english');
  });

  describe('upload: by code when present, by status otherwise', () => {
    it('413 / TOO_LARGE, 422 / IMAGE_UNREADABLE are row-level', () => {
      expect(d('upload', 413, 'TOO_LARGE').retryable).toBe(false);
      expect(d('upload', 413, null).message).toMatch(/25 MB/);
      expect(d('upload', 422, 'IMAGE_UNREADABLE').message).toMatch(/padhi nahi/);
    });
    it('400 without code shows the server text', () => {
      expect(d('upload', 400, null, 'File content does not match its type').message).toBe('File content does not match its type');
    });
    it('403 without code, 404, 409 are fatal for the project', () => {
      expect(d('upload', 403, null)).toMatchObject({ fatal: 'forbidden', message: 'Aapko is project mein upload ka adhikar nahi hai' });
      expect(d('upload', 404, 'PLOTMAP_NOT_AVAILABLE').fatal).toBe('unavailable');
      expect(d('upload', 409, 'NOT_PLOT_PROJECT').fatal).toBe('unavailable');
      expect(d('upload', 404, null).fatal).toBe('unavailable');
    });
    it('5xx never exposes the detail; status 0 is a network row', () => {
      const r = d('upload', 500, null, 'Upload failed: S3 secret detail');
      expect(r.message).not.toContain('S3');
      expect(r.retryable).toBe(true);
      expect(d('upload', 0, 'NETWORK').message).toMatch(/Network/);
    });
  });

  it('describeFromError reads the server text from the body and Retry-After off the error', () => {
    const err = Object.assign(new Error('Too many requests. Please try again in 12 seconds.'), {
      status: 429, code: 'QUOTA', data: { error: 'Too many requests, please try again later.' }, retryAfterSeconds: 12,
    });
    expect(describeFromError('edit', err).disableMs).toBe(12_000);
    const quota = Object.assign(new Error('Too many requests.'), {
      status: 429, code: 'QUOTA', data: { error: 'Aaj ki limit poori ho gayi' },
    });
    expect(describeFromError('generate', quota).message).toBe('Aaj ki limit poori ho gayi');
  });
});
