// plotMapApi request shapes against addendum section 8 (E1, E2, E11-E19).
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

function response(status: number, body: any) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

describe('plotMapApi', () => {
  let api: typeof import('../plotMapApi');
  let fetchMock: jest.Mock;
  const call = (i = 0) => {
    const [url, init] = fetchMock.mock.calls[i];
    return {
      url: String(url),
      method: init?.method || 'GET',
      body: init?.body ? JSON.parse(init.body) : undefined,
      headers: init?.headers as Record<string, string>,
    };
  };

  beforeEach(() => {
    jest.resetModules();
    fetchMock = jest.fn(async () => response(200, {}));
    (global as any).fetch = fetchMock;
    api = require('../plotMapApi');
  });

  // ?sheets=1 is opt-in on the server: without it a multi-sheet layout arrives as sheet 0 only.
  it('E1 is public: no Authorization header', async () => {
    await api.fetchPublicPlotMap('green-valley-plots');
    expect(call().url).toMatch(/\/public\/projects\/green-valley-plots\/plotmap\?sheets=1$/);
    expect(call().headers.Authorization).toBeUndefined();
  });

  // The poll stays parameter-free: its statuses map is layout-wide either way.
  it('E1 poll sends ?since=', async () => {
    await api.pollPublicPlotMap('green-valley-plots', 7);
    expect(call().url).toMatch(/plotmap\?since=7$/);
  });

  it('E2 sends the Bearer token', async () => {
    await api.fetchPlotMap('p1');
    expect(call().url).toMatch(/\/projects\/p1\/plotmap\?sheets=1$/);
    expect(call().headers.Authorization).toBe('Bearer tkn');
  });

  it('E11 sends Idempotency-Key and note; 201 is not a replay, 200 is', async () => {
    fetchMock.mockImplementationOnce(async () => response(201, { booking: { id: 'b1' } }));
    const a = await api.createBooking('p1', 'pl1', 'KEY-1', '  client ready ');
    expect(call().url).toMatch(/\/projects\/p1\/plotmap\/plots\/pl1\/bookings$/);
    expect(call().method).toBe('POST');
    expect(call().headers['Idempotency-Key']).toBe('KEY-1');
    expect(call().body).toEqual({ note: 'client ready' });
    expect(a.replayed).toBe(false);

    fetchMock.mockImplementationOnce(async () => response(200, { booking: { id: 'b1' } }));
    const b = await api.createBooking('p1', 'pl1', 'KEY-1');
    expect(call(1).body).toEqual({});
    expect(b.replayed).toBe(true);
  });

  it('a coded 409 becomes a PlotMapError with the machine code, not the sentence', async () => {
    fetchMock.mockImplementationOnce(async () =>
      response(409, { error: 'Plot is not available', code: 'PLOT_NOT_AVAILABLE' }));
    await expect(api.createBooking('p1', 'pl1', 'K')).rejects.toMatchObject({
      status: 409, code: 'PLOT_NOT_AVAILABLE',
    });
  });

  it('NOT_ELIGIBLE keeps its reason', async () => {
    fetchMock.mockImplementationOnce(async () =>
      response(403, { error: 'Not eligible', code: 'NOT_ELIGIBLE', reason: 'NOT_VERIFIED_AGENT' }));
    await expect(api.createBooking('p1', 'pl1', 'K')).rejects.toMatchObject({
      code: 'NOT_ELIGIBLE', reason: 'NOT_VERIFIED_AGENT',
    });
  });

  it('a fetch failure becomes status 0 (retry with the same key)', async () => {
    fetchMock.mockImplementationOnce(async () => { throw new TypeError('Network request failed'); });
    await expect(api.cancelBooking('p1', 'b1')).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
  });

  it('E12-E17 paths and bodies', async () => {
    await api.cancelBooking('p1', 'b1');
    expect(call(0).url).toMatch(/\/plotmap\/bookings\/b1\/cancel$/);
    await api.approveBooking('p1', 'b1');
    expect(call(1).url).toMatch(/\/plotmap\/bookings\/b1\/approve$/);
    await api.rejectBooking('p1', 'b1', ' nahi ');
    expect(call(2).body).toEqual({ reason: 'nahi' });
    await api.releasePlot('p1', 'pl1', 3);
    expect(call(3).url).toMatch(/\/plotmap\/plots\/pl1\/release$/);
    expect(call(3).body).toEqual({ expectedStatusVersion: 3 });
    await api.markPlotSold('p1', 'pl1');
    expect(call(4).url).toMatch(/\/plotmap\/plots\/pl1\/mark-sold$/);
    expect(call(4).body).toEqual({});
    await api.listOwnerBookings('p1', { status: 'pending', limit: 20 });
    expect(call(5).url).toMatch(/\/plotmap\/bookings\?status=pending&limit=20$/);
    await api.listMyBookings('p1');
    expect(call(6).url).toMatch(/\/plotmap\/bookings\/mine\?page=1&limit=20$/);
  });
});
