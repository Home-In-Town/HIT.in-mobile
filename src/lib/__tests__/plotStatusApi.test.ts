// Status PATCH outcomes for PlotDetailSheet (409 / 401 / 403 / counts).
import { patchPlotStatus, toLegendCounts } from '../plotStatusApi';
import { statusControlMode } from '../statusControl';

function mockFetch(status: number, body?: unknown): typeof fetch {
  return jest.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => {
      if (body === undefined) throw new Error('no body');
      return body;
    },
  }) as unknown as typeof fetch;
}

const base = {
  baseUrl: 'https://api.test/api',
  projectId: 'p1',
  plotId: 'plot9',
  status: 'sold' as const,
  token: 'tok',
};

describe('patchPlotStatus', () => {
  it('builds the PATCH request with bearer token and body', async () => {
    const f = mockFetch(200, { plot: { status: 'sold' }, counts: null, changed: true });
    await patchPlotStatus({ ...base, fetchImpl: f });
    const [url, init] = (f as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.test/api/projects/p1/plots/plot9/status');
    expect(init.method).toBe('PATCH');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual({ status: 'sold' });
  });

  it('409 is a conflict and keeps the control usable', async () => {
    const r = await patchPlotStatus({
      ...base,
      fetchImpl: mockFetch(409, { message: 'Plot changed while saving, reload and try again' }),
    });
    expect(r.kind).toBe('conflict');
    // the sheet records '409' for this result
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: '409' }),
    ).toBe('edit');
  });

  it('400 returns the server message and keeps the control usable', async () => {
    const r = await patchPlotStatus({
      ...base,
      fetchImpl: mockFetch(400, { message: 'status must be one of: available' }),
    });
    expect(r).toEqual({ kind: 'client', message: 'status must be one of: available' });
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: '4xx' }),
    ).toBe('edit');
  });

  it.each([
    [401, '401'],
    [403, '403'],
  ])('%i is an auth failure and hides the control', async (code, tag) => {
    const r = await patchPlotStatus({ ...base, fetchImpl: mockFetch(code, {}) });
    expect(r).toEqual({ kind: 'auth', code: tag });
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: tag as '401' | '403' }),
    ).toBe('read-only');
  });

  it('5xx and network failures are classified separately', async () => {
    expect((await patchPlotStatus({ ...base, fetchImpl: mockFetch(503, {}) })).kind).toBe('server');
    const failing = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    expect((await patchPlotStatus({ ...base, fetchImpl: failing })).kind).toBe('network');
  });

  it('uses plot.status and counts from the response, not the requested status', async () => {
    const counts = { available: 4, booked: 1, sold: 2, onHold: 3, total: 10 };
    const r = await patchPlotStatus({
      ...base,
      status: 'sold',
      fetchImpl: mockFetch(200, { plot: { status: 'booked' }, counts, changed: true }),
    });
    expect(r).toEqual({ kind: 'ok', status: 'booked', counts });
  });

  it('a 200 without plot.status is not treated as success', async () => {
    const r = await patchPlotStatus({ ...base, fetchImpl: mockFetch(200, { changed: false }) });
    expect(r.kind).toBe('server');
  });
});

describe('toLegendCounts', () => {
  it('maps the server onHold key to the legend on-hold key', () => {
    expect(toLegendCounts({ available: 4, booked: 1, sold: 2, onHold: 3, total: 10 })).toEqual({
      available: 4,
      booked: 1,
      sold: 2,
      'on-hold': 3,
    });
  });
});
