// T8: plot-layout API surface. Pins (1) getLayout's cache / force / dedupe, so
// the viewer's focus + socket + poll refetches collapse into one request and a
// write is never followed by a pre-write map; (2) patchPlotStatus' exact
// request and that it invalidates both the project detail and the layouts;
// (3) transformProject's new builderId / layoutPlotCount fields.
// Backend is not deployed yet: these run against fetch mocks shaped like the
// contract in HIT_Backend/.agents/tasks/plot-layout-2026-10-26/backend-notes.md.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

const API = 'https://sales-website-backend-624770114041.asia-south1.run.app/api';

function res(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

type Deferred = { resolve: (v: any) => void; promise: Promise<any> };
function deferred(): Deferred {
  let resolve!: (v: any) => void;
  const promise = new Promise((r) => { resolve = r; });
  return { resolve, promise };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

const RECT = [
  { lat: 21.1458, lng: 79.0882 }, { lat: 21.1458, lng: 79.08835428 },
  { lat: 21.14588094, lng: 79.08835428 }, { lat: 21.14588094, lng: 79.0882 },
];
const layoutBody = (status = 'available') => ({
  id: 'p1', slug: 'green-valley', projectName: 'Green Valley',
  plots: [{ id: 'pl-1', plotNumber: '1', path: RECT, status, areaSqm: 144 }],
  counts: { available: status === 'available' ? 1 : 0, booked: 0, sold: status === 'sold' ? 1 : 0, onHold: 0, total: 1 },
});

describe('projectsApiExtended plot layout', () => {
  let api: typeof import('../api');
  let fetchMock: jest.Mock;
  let pending: Deferred[];

  beforeEach(() => {
    jest.resetModules();
    pending = [];
    fetchMock = jest.fn(() => {
      const d = deferred();
      pending.push(d);
      return d.promise;
    });
    (global as any).fetch = fetchMock;
    api = require('../api');
  });

  it('getLayout hits the public layout route and normalises the body', async () => {
    const p = api.projectsApiExtended.getLayout('green valley');
    await flush();
    expect(fetchMock.mock.calls[0][0]).toBe(`${API}/public/projects/green%20valley/layout`);
    pending[0].resolve(res(layoutBody()));
    const l = await p;
    expect(l.plots[0]).toMatchObject({ id: 'pl-1', status: 'available', facing: null });
    expect(l.overlay).toBeNull();
  });

  it('getLayout dedupes concurrent calls and serves the cache within the TTL', async () => {
    const a = api.projectsApiExtended.getLayout('gv');
    const b = api.projectsApiExtended.getLayout('gv');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    pending[0].resolve(res(layoutBody()));
    await Promise.all([a, b]);
    await api.projectsApiExtended.getLayout('gv');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('getLayout force bypasses the cache', async () => {
    const a = api.projectsApiExtended.getLayout('gv');
    await flush();
    pending[0].resolve(res(layoutBody()));
    await a;
    const b = api.projectsApiExtended.getLayout('gv', { force: true });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    pending[1].resolve(res(layoutBody('sold')));
    expect((await b).plots[0].status).toBe('sold');
  });

  it('a draft (404) rejects with ApiError status 404 and is not cached', async () => {
    const a = api.projectsApiExtended.getLayout('draft');
    await flush();
    pending[0].resolve(res({ message: 'Page not found' }, 404));
    await expect(a).rejects.toMatchObject({ status: 404, message: 'Page not found' });
    const b = api.projectsApiExtended.getLayout('draft');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    pending[1].resolve(res(layoutBody()));
    await b;
  });

  it('patchPlotStatus sends PATCH {status} with Bearer to the plot route', async () => {
    const p = api.projectsApiExtended.patchPlotStatus('p1', 'pl 1', 'sold');
    await flush();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API}/projects/p1/plots/pl%201/status`);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ status: 'sold' });
    expect(init.headers.Authorization).toBe('Bearer tkn');
    pending[0].resolve(res({
      plot: { id: 'pl 1', plotNumber: '1', path: RECT, status: 'sold', areaSqm: 144, facing: 'east', label: null, linked: true },
      unit: { _id: 'u1', kind: 'plot', label: '1', status: 'sold' },
      counts: { available: 0, booked: 0, sold: 1, onHold: 0, total: 1 },
      changed: true,
    }));
    const out = await p;
    expect(out.plot).toMatchObject({ id: 'pl 1', status: 'sold', linked: true });
    expect(out.unit).toMatchObject({ _id: 'u1', status: 'sold', kind: 'plot' });
    expect(out.counts.sold).toBe(1);
    expect(out.changed).toBe(true);
  });

  it('patchPlotStatus invalidates the cached layout and project detail', async () => {
    const l1 = api.projectsApiExtended.getLayout('gv');
    const d1 = api.projectsApiExtended.getById('p1');
    await flush();
    pending[0].resolve(res(layoutBody()));
    pending[1].resolve(res({ _id: 'p1', projectName: 'Green Valley' }));
    await Promise.all([l1, d1]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const w = api.projectsApiExtended.patchPlotStatus('p1', 'pl-1', 'sold');
    await flush();
    pending[2].resolve(res({ plot: { id: 'pl-1', path: RECT, status: 'sold', linked: false }, unit: null, counts: {}, changed: true }));
    await w;

    const l2 = api.projectsApiExtended.getLayout('gv');
    const d2 = api.projectsApiExtended.getById('p1');
    await flush();
    // Both refetched: before the fix a cached pre-write map would be served.
    expect(fetchMock).toHaveBeenCalledTimes(5);
    pending[3].resolve(res(layoutBody('sold')));
    pending[4].resolve(res({ _id: 'p1' }));
    expect((await l2).plots[0].status).toBe('sold');
    await d2;
  });

  it('a layout fetch in flight during a write does not refill the cache', async () => {
    const stale = api.projectsApiExtended.getLayout('gv');
    await flush();
    const w = api.projectsApiExtended.patchPlotStatus('p1', 'pl-1', 'sold');
    await flush();
    pending[1].resolve(res({ plot: null, unit: null, counts: {}, changed: true }));
    await w;
    pending[0].resolve(res(layoutBody('available')));
    await stale;
    const next = api.projectsApiExtended.getLayout('gv');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    pending[2].resolve(res(layoutBody('sold')));
    expect((await next).plots[0].status).toBe('sold');
  });

  it('a 403 surfaces as ApiError status 403 (the screen shows the permission toast)', async () => {
    const p = api.projectsApiExtended.patchPlotStatus('p1', 'pl-1', 'booked');
    await flush();
    pending[0].resolve(res({ message: 'You do not have permission to modify this project' }, 403));
    await expect(p).rejects.toBeInstanceOf(api.ApiError);
    await expect(p).rejects.toMatchObject({ status: 403 });
  });

  describe('transformProject (via getById)', () => {
    const load = async (raw: any) => {
      const p = api.projectsApiExtended.getById(String(raw._id), { force: true });
      await flush();
      pending[pending.length - 1].resolve(res(raw));
      return p;
    };
    it('maps a bare builder id', async () => {
      expect((await load({ _id: 'a', builder: 'u-b' })).builderId).toBe('u-b');
    });
    it('maps a populated builder', async () => {
      expect((await load({ _id: 'b', builder: { _id: 'u-b2', name: 'X' } })).builderId).toBe('u-b2');
    });
    it('missing builder → empty string', async () => {
      expect((await load({ _id: 'c' })).builderId).toBe('');
      expect((await load({ _id: 'c2', builder: null })).builderId).toBe('');
    });
    it('layoutPlotCount counts saved, non-deleted subplots', async () => {
      const p = await load({
        _id: 'd',
        layoutEntities: [
          { type: 'subplot', saved: true }, { type: 'subplot', saved: true },
          { type: 'subplot', saved: true, deleted: true }, { type: 'subplot', saved: false },
          { type: 'road', saved: true },
        ],
      });
      expect(p.layoutPlotCount).toBe(2);
      expect((await load({ _id: 'e' })).layoutPlotCount).toBe(0);
    });
  });
});
