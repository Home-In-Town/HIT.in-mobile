// UGC moderation: the block-list store — dedupe, graceful 404, mutate only on
// server success, immutable snapshots.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

const LIST = { blocks: [{ userId: 'u1', name: 'A', role: 'agent', companyName: '', createdAt: 't' }] };

describe('blockList store', () => {
  let store: typeof import('../blockList');
  let fetchMock: jest.Mock;
  beforeEach(() => {
    jest.resetModules();
    fetchMock = jest.fn(async () => response(200, LIST));
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    store = require('../blockList');
  });

  it('dedupes concurrent loads into one request', async () => {
    await Promise.all([store.loadBlocks(), store.loadBlocks(), store.loadBlocks()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().ids.has('u1')).toBe(true);
    await store.loadBlocks();
    expect(fetchMock).toHaveBeenCalledTimes(1); // already loaded, not forced
    await store.loadBlocks(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('404 Route not found ⇒ empty + unsupported, no throw', async () => {
    fetchMock.mockImplementation(async () => response(404, { error: 'Route not found' }));
    const snap = await store.loadBlocks();
    expect(snap.unsupported).toBe(true);
    expect(snap.ids.size).toBe(0);
    expect(snap.loaded).toBe(true);
  });

  it('network error keeps the last snapshot', async () => {
    await store.loadBlocks();
    const before = store.getSnapshot();
    fetchMock.mockImplementation(async () => { throw new TypeError('Network request failed'); });
    await expect(store.loadBlocks(true)).resolves.toBe(before);
    expect(store.getSnapshot()).toBe(before);
  });

  it('block / unblock mutate only on success', async () => {
    await store.loadBlocks();
    fetchMock.mockImplementation(async () => response(400, { error: 'CANNOT_BLOCK_ADMIN', message: 'no' }));
    await expect(store.blockUser({ userId: 'u2' })).rejects.toMatchObject({ code: 'CANNOT_BLOCK_ADMIN' });
    expect(store.getSnapshot().ids.has('u2')).toBe(false);

    fetchMock.mockImplementation(async () => response(201, { block: { userId: 'u2', createdAt: 't2' }, created: true }));
    await store.blockUser({ userId: 'u2', name: 'B' });
    expect(store.getSnapshot().ids.has('u2')).toBe(true);

    fetchMock.mockImplementation(async () => { throw new TypeError('offline'); });
    await expect(store.unblockUser('u2')).rejects.toBeInstanceOf(TypeError);
    expect(store.getSnapshot().ids.has('u2')).toBe(true);

    fetchMock.mockImplementation(async () => response(200, { removed: true }));
    await store.unblockUser('u2');
    expect(store.getSnapshot().ids.has('u2')).toBe(false);
  });

  it('snapshot identity: stable with no change, new (with a new Set) after a mutation', async () => {
    await store.loadBlocks();
    const a = store.getSnapshot();
    expect(store.getSnapshot()).toBe(a);
    fetchMock.mockImplementation(async () => response(201, { block: { userId: 'u3', createdAt: 't' }, created: true }));
    await store.blockUser({ userId: 'u3' });
    const b = store.getSnapshot();
    expect(b).not.toBe(a);
    expect(b.ids).not.toBe(a.ids);
    expect(a.ids.has('u3')).toBe(false); // old snapshot untouched
  });

  it('subscribers are notified; clearBlockList empties and drops an in-flight load', async () => {
    const l = jest.fn();
    const unsub = store.subscribe(l);
    await store.loadBlocks();
    expect(l).toHaveBeenCalled();
    let release: (v: unknown) => void = () => {};
    fetchMock.mockImplementation(() => new Promise(r => { release = r; }));
    const pending = store.loadBlocks(true);
    // fetch runs after authHeaders() resolves, so wait for the request to start.
    while (fetchMock.mock.calls.length < 2) await new Promise(r => setTimeout(r, 0));
    store.clearBlockList();
    expect(store.getSnapshot().ids.size).toBe(0);
    expect(store.getSnapshot().loaded).toBe(false);
    release(response(200, LIST));
    await pending;
    expect(store.getSnapshot().ids.size).toBe(0); // previous account's list never lands
    unsub();
  });
});
