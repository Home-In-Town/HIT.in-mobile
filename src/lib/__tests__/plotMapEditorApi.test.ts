// plotMapEditorApi request shapes against design 5.2 (E4-E10, E25, E26). Network is mocked.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

function response(status: number, body: any, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers[k] ?? headers[k.toLowerCase()] ?? null },
    json: async () => body,
  };
}

describe('plotMapEditorApi', () => {
  let api: typeof import('../plotMapEditorApi');
  let editor: typeof import('../plotMapEditor');
  let fetchMock: jest.Mock;
  const call = (i = 0) => {
    const [url, init] = fetchMock.mock.calls[i];
    return {
      url: String(url),
      method: init?.method || 'GET',
      raw: init?.body as string | undefined,
      body: init?.body ? JSON.parse(init.body) : undefined,
      headers: init?.headers as Record<string, string>,
    };
  };

  beforeEach(() => {
    jest.resetModules();
    fetchMock = jest.fn(async () => response(200, {}));
    (global as any).fetch = fetchMock;
    api = require('../plotMapEditorApi');
    editor = require('../plotMapEditor');
  });

  it('E4 sends only imageKey per sheet (never pdfPage), Bearer, POST', async () => {
    fetchMock.mockImplementationOnce(async () => response(202, { layoutId: 'L1', state: 'generating' }));
    const r = await api.generateLayout('p1', ['k1', 'k2']);
    expect(r.layoutId).toBe('L1');
    expect(call().url).toMatch(/\/projects\/p1\/plotmap\/generate$/);
    expect(call().method).toBe('POST');
    expect(call().body).toEqual({ sheets: [{ imageKey: 'k1' }, { imageKey: 'k2' }] });
    expect(call().raw).not.toContain('pdfPage');
    expect(call().headers.Authorization).toBe('Bearer tkn');
  });

  it('E5 / E6 are plain authenticated GETs', async () => {
    await api.listLayouts('p1');
    await api.getLayout('p1', 'L 1');
    expect(call(0)).toMatchObject({ method: 'GET' });
    expect(call(0).url).toMatch(/\/projects\/p1\/plotmap\/layouts$/);
    expect(call(1).url).toMatch(/\/projects\/p1\/plotmap\/layouts\/L%201$/);
    expect(call(1).headers.Authorization).toBe('Bearer tkn');
    expect(call(1).raw).toBeUndefined();
  });

  it('E7 cancel posts {}; E10 discard is a DELETE without body', async () => {
    await api.cancelLayout('p1', 'L1');
    await api.discardLayout('p1', 'L1');
    expect(call(0)).toMatchObject({ method: 'POST', body: {} });
    expect(call(0).url).toMatch(/layouts\/L1\/cancel$/);
    expect(call(1)).toMatchObject({ method: 'DELETE' });
    expect(call(1).raw).toBeUndefined();
    expect(call(1).url).toMatch(/layouts\/L1$/);
  });

  describe('E8 sends exactly one of number | deleted | kind | area(+areaUnit) plus expectedVersion', () => {
    it('number', async () => {
      await api.editPlot('p1', 'L1', 'pl1', { number: '12A' }, 3);
      expect(call()).toMatchObject({ method: 'PATCH', body: { number: '12A', expectedVersion: 3 } });
      expect(call().url).toMatch(/layouts\/L1\/plots\/pl1$/);
    });
    it('deleted', async () => {
      await api.editPlot('p1', 'L1', 'pl1', { deleted: true }, 0);
      expect(call().body).toEqual({ deleted: true, expectedVersion: 0 });
    });
    it('kind', async () => {
      await api.editPlot('p1', 'L1', 'pl1', { kind: 'road' }, 4);
      expect(call().body).toEqual({ kind: 'road', expectedVersion: 4 });
    });
    it('area with and without a unit', async () => {
      await api.editPlot('p1', 'L1', 'pl1', { area: 1200, areaUnit: 'sqft' }, 5);
      await api.editPlot('p1', 'L1', 'pl1', { area: 90 }, 5);
      expect(call(0).body).toEqual({ area: 1200, areaUnit: 'sqft', expectedVersion: 5 });
      expect(call(1).body).toEqual({ area: 90, expectedVersion: 5 });
    });
    it('a smuggled extra key is dropped, never both number and deleted', async () => {
      await api.editPlot('p1', 'L1', 'pl1', { number: '1', deleted: true } as any, 2);
      const keys = Object.keys(call().body).filter((k) => k !== 'expectedVersion');
      expect(keys).toHaveLength(1);
    });
    it('refuses a non-integer expectedVersion locally, without a request', async () => {
      for (const v of [1.5, -1, NaN, undefined as any, '3' as any]) {
        await expect(api.editPlot('p1', 'L1', 'pl1', { number: '1' }, v)).rejects.toMatchObject({ code: 'INVALID_BODY' });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('E9 always sends an integer expectedVersion and waits up to 60 s', async () => {
    const timeouts: number[] = [];
    const real = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...a: any[]) => {
      if (typeof ms === 'number') timeouts.push(ms);
      return real(fn, ms, ...a);
    }) as any);
    try {
      await api.publishLayout('p1', 'L1', 7);
    } finally {
      spy.mockRestore();
    }
    expect(call()).toMatchObject({ method: 'POST', body: { expectedVersion: 7 } });
    expect(call().url).toMatch(/layouts\/L1\/publish$/);
    expect(timeouts).toContain(60_000);
    await expect(api.publishLayout('p1', 'L1', 1.5)).rejects.toMatchObject({ code: 'INVALID_BODY' });
    await expect(api.publishLayout('p1', 'L1', undefined as any)).rejects.toMatchObject({ code: 'INVALID_BODY' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('E4 also uses the 60 s timeout; E5 keeps the 15 s default', async () => {
    const timeouts: number[] = [];
    const real = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...a: any[]) => {
      if (typeof ms === 'number') timeouts.push(ms);
      return real(fn, ms, ...a);
    }) as any);
    try {
      await api.generateLayout('p1', ['k']);
      const afterGenerate = timeouts.slice();
      await api.listLayouts('p1');
      expect(afterGenerate).toContain(60_000);
      expect(timeouts.slice(afterGenerate.length)).toContain(15_000);
    } finally {
      spy.mockRestore();
    }
  });

  it('E25 retry posts {}; E26 remove sends no body and no expectedVersion', async () => {
    await api.retrySheet('p1', 'L1', 2);
    await api.removeSheet('p1', 'L1', 2);
    expect(call(0)).toMatchObject({ method: 'POST', body: {} });
    expect(call(0).url).toMatch(/layouts\/L1\/sheets\/2\/retry$/);
    expect(call(1)).toMatchObject({ method: 'DELETE' });
    expect(call(1).raw).toBeUndefined();
    expect(call(1).url).toMatch(/layouts\/L1\/sheets\/2$/);
  });

  describe('error mapping', () => {
    it('keeps the machine code, and an old-server {kind} 400 differs from a BE-1 INVALID_AREA 400', async () => {
      fetchMock.mockImplementationOnce(async () =>
        response(400, { error: 'Send exactly one of number or deleted', code: 'INVALID_BODY' }));
      const old: any = await api.editPlot('p1', 'L1', 'pl1', { kind: 'road' }, 1).catch((e) => e);
      expect(old).toMatchObject({ status: 400, code: 'INVALID_BODY' });
      expect(editor.isOldServerEditError(old.status, old.code, old.data.error)).toBe(true);
      expect(editor.describeFromError('edit', old).retryable).toBe(false);

      fetchMock.mockImplementationOnce(async () => response(400, { error: 'area must be > 0', code: 'INVALID_AREA' }));
      const be1: any = await api.editPlot('p1', 'L1', 'pl1', { area: -1 }, 1).catch((e) => e);
      expect(be1.code).toBe('INVALID_AREA');
      expect(editor.isOldServerEditError(be1.status, be1.code, be1.data.error)).toBe(false);
      expect(editor.describeFromError('edit', be1).message).toBe('Area 0 se zyada honi chahiye');
    });

    it('409 codes stay distinct', async () => {
      for (const code of ['DUP_NUMBER', 'LAYOUT_VERSION', 'NOT_DRAFT', 'LAYOUT_PUBLISHING', 'PUBLISH_BLOCKED']) {
        fetchMock.mockImplementationOnce(async () => response(409, { error: 'x', code }));
        const e: any = await api.editPlot('p1', 'L1', 'pl1', { number: '1' }, 1).catch((x) => x);
        expect(e.code).toBe(code);
      }
    });

    it('limiter 429 with code QUOTA and English text is NOT the daily quota', async () => {
      fetchMock.mockImplementationOnce(async () =>
        response(429, { error: 'Too many requests, please try again later.', code: 'QUOTA' }, { 'Retry-After': '25' }));
      const e: any = await api.generateLayout('p1', ['k']).catch((x) => x);
      expect(e).toMatchObject({ status: 429, code: 'QUOTA', retryAfterSeconds: 25 });
      const d = editor.describeFromError('generate', e);
      expect(d.disableMs).toBe(25_000);
      expect(d.message).toContain('Bahut jaldi jaldi');
    });

    it('a 429 without code maps to RATE_LIMITED and defaults to 60 s', async () => {
      fetchMock.mockImplementationOnce(async () => response(429, { error: 'Too many requests' }));
      const e: any = await api.listLayouts('p1').catch((x) => x);
      expect(e.code).toBe('RATE_LIMITED');
      expect(editor.describeFromError('list', e).disableMs).toBe(60_000);
    });

    it('a failed fetch is status 0 (network)', async () => {
      fetchMock.mockImplementationOnce(async () => { throw new TypeError('Network request failed'); });
      const e: any = await api.generateLayout('p1', ['k']).catch((x) => x);
      expect(e).toMatchObject({ status: 0, code: 'NETWORK' });
    });
  });
});
