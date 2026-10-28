// UGC moderation: moderationApi request shapes, idempotent duplicates, the
// graceful 404 on today's backend, and delete-account never triggering the
// global session-expired logout.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

describe('moderationApi', () => {
  let api: typeof import('../api');
  let mod: typeof import('../moderationApi');
  let fetchMock: jest.Mock;
  beforeEach(() => {
    jest.resetModules();
    fetchMock = jest.fn(async () => response(201, { report: { id: 'r1', status: 'open' }, duplicate: false }));
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    api = require('../api');
    mod = require('../moderationApi');
  });

  it('create posts {targetType,targetId,reason,note} (+roomId) to /reports', async () => {
    const out = await mod.reportsApi.create({ targetType: 'group_message', targetId: 'm1', reason: 'spam', note: 'x', roomId: 'room1' });
    expect(out).toEqual({ report: { id: 'r1', status: 'open' }, duplicate: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/reports$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ targetType: 'group_message', targetId: 'm1', reason: 'spam', note: 'x', roomId: 'room1' });
    expect(init.headers.Authorization).toBe('Bearer tkn');
  });

  it('200 duplicate resolves too (idempotent)', async () => {
    fetchMock.mockImplementation(async () => response(200, { report: { id: 'r1', status: 'dismissed' }, duplicate: true }));
    await expect(mod.reportsApi.create({ targetType: 'user', targetId: 'u1', reason: 'fraud' }))
      .resolves.toEqual({ report: { id: 'r1', status: 'dismissed' }, duplicate: true });
  });

  it('404 Route not found ⇒ isEndpointMissing; a coded 404 is not', async () => {
    fetchMock.mockImplementation(async () => response(404, { error: 'Route not found' }));
    const e = await mod.reportsApi.create({ targetType: 'user', targetId: 'u1', reason: 'spam' }).catch(x => x);
    expect(mod.isEndpointMissing(e)).toBe(true);
    expect(mod.isNetworkError(e)).toBe(false);
    fetchMock.mockImplementation(async () => response(404, { error: 'NOT_FOUND', message: 'Not found' }));
    const e2 = await mod.reportsApi.create({ targetType: 'user', targetId: 'u1', reason: 'spam' }).catch(x => x);
    expect(mod.isEndpointMissing(e2)).toBe(false);
  });

  it('a TypeError is a network error', () => {
    expect(mod.isNetworkError(new TypeError('Network request failed'))).toBe(true);
  });

  it('deleteAccount 401 does NOT call the session-expired handler (authFlow)', async () => {
    const handler = jest.fn();
    api.setSessionExpiredHandler(handler);
    fetchMock.mockImplementation(async () => response(401, { error: 'Not authorized - Invalid token' }));
    await expect(mod.accountApi.deleteAccount('1234')).rejects.toMatchObject({ status: 401 });
    expect(handler).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/auth\/delete-account$/);
    expect(JSON.parse(init.body)).toEqual({ mpin: '1234' });
  });

  it('deleteAccount 200 maps the body', async () => {
    fetchMock.mockImplementation(async () => response(200, { deleted: true, alreadyDeleted: false, phoneReleased: true }));
    await expect(mod.accountApi.deleteAccount('1234')).resolves.toEqual({ deleted: true, alreadyDeleted: false, phoneReleased: true });
  });

  it('blocks list / block / unblock hit the right routes', async () => {
    fetchMock.mockImplementation(async () => response(200, { blocks: [{ userId: 'u2', name: 'B', role: 'agent', companyName: '', createdAt: 't' }] }));
    await expect(mod.blocksApi.list()).resolves.toEqual([{ userId: 'u2', name: 'B', role: 'agent', companyName: '', createdAt: 't' }]);
    fetchMock.mockImplementation(async () => response(201, { block: { userId: 'u2', createdAt: 't' }, created: true }));
    await expect(mod.blocksApi.block('u2')).resolves.toEqual({ created: true, createdAt: 't' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ userId: 'u2' });
    fetchMock.mockImplementation(async () => response(200, { removed: true }));
    await expect(mod.blocksApi.unblock('u2')).resolves.toEqual({ removed: true });
    expect(String(fetchMock.mock.calls[2][0])).toMatch(/\/blocks\/u2$/);
    expect(fetchMock.mock.calls[2][1].method).toBe('DELETE');
  });

  it('admin act sends PATCH {action, note}', async () => {
    fetchMock.mockImplementation(async () => response(200, { report: { id: 'r1', status: 'dismissed' }, cascaded: 2, result: {} }));
    const out = await mod.adminReportsApi.act('r1', 'dismiss', '  ok ');
    expect(out.cascaded).toBe(2);
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: 'dismiss', note: 'ok' });
  });
});
