// uploadPlotmapImage over a fake XMLHttpRequest. No real network, no real file.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => 'tkn'), set: jest.fn(), clear: jest.fn() } }));

export {};

class FakeXHR {
  static last: FakeXHR | null = null;
  static count = 0;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: any = null;
  upload: { onprogress?: (e: any) => void } = {};
  status = 0;
  responseText = '';
  resp: Record<string, string> = {};
  aborted = false;
  onload: (() => Promise<void> | void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() { FakeXHR.count += 1; }
  open(m: string, u: string) { this.method = m; this.url = u; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  getResponseHeader(k: string) { return this.resp[k] ?? null; }
  send(b: any) { this.body = b; FakeXHR.last = this; }
  abort() { this.aborted = true; this.onabort?.(); }
  async respond(status: number, body: any, headers: Record<string, string> = {}) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.resp = headers;
    await this.onload?.();
  }
}

class FakeFormData {
  entries: Array<[string, any]> = [];
  append(k: string, v: any) { this.entries.push([k, v]); }
  get(k: string) { return this.entries.find(([x]) => x === k)?.[1]; }
}

const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('plotMapUpload', () => {
  let up: typeof import('../plotMapUpload');
  let apiMod: typeof import('../api');
  let editor: typeof import('../plotMapEditor');

  beforeEach(() => {
    jest.resetModules();
    FakeXHR.last = null;
    FakeXHR.count = 0;
    (global as any).XMLHttpRequest = FakeXHR;
    (global as any).FormData = FakeFormData;
    up = require('../plotMapUpload');
    apiMod = require('../api');
    editor = require('../plotMapEditor');
  });
  afterEach(() => { jest.useRealTimers(); });

  const start = async (asset: any = { uri: 'file:///c/plan.png', name: 'plan.png', mimeType: 'image/png' }, onProgress?: (p: number) => void) => {
    const h = up.uploadPlotmapImage({ projectId: 'p1', asset, onProgress });
    h.promise.catch(() => undefined); // asserted by the test; avoid an unhandled rejection warning
    await tick();
    return { h, xhr: FakeXHR.last! };
  };

  it('posts multipart fields file / projectId / type=plotmap-image with Bearer and no Content-Type', async () => {
    const { h, xhr } = await start();
    h.abort(); // clears the 60 s stall timer so jest can exit
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toMatch(/\/files\/proxy-upload$/);
    expect(xhr.headers.Authorization).toBe('Bearer tkn');
    expect(Object.keys(xhr.headers).map((k) => k.toLowerCase())).not.toContain('content-type');
    expect(xhr.body.get('projectId')).toBe('p1');
    expect(xhr.body.get('type')).toBe('plotmap-image');
    expect(xhr.body.get('file')).toEqual({ uri: 'file:///c/plan.png', name: 'plan.png', type: 'image/png' });
  });

  describe('MIME rule', () => {
    it('uses asset.mimeType when present and renames to the matching extension', () => {
      expect(up.resolveUploadMeta({ uri: 'file:///a', name: 'a.png', mimeType: 'image/jpeg' })).toEqual({ name: 'a.jpg', type: 'image/jpeg' });
      expect(up.resolveUploadMeta({ uri: 'file:///a', name: 'b.jpg', mimeType: 'image/png' })).toEqual({ name: 'b.png', type: 'image/png' });
      expect(up.resolveUploadMeta({ uri: 'file:///a', mimeType: 'image/jpg' })).toEqual({ name: 'plan.jpg', type: 'image/jpeg' });
    });
    it('without mimeType: .png -> image/png / plan.png, anything else -> image/jpeg / plan.jpg', () => {
      expect(up.resolveUploadMeta({ uri: 'file:///x/abc.png' })).toEqual({ name: 'plan.png', type: 'image/png' });
      expect(up.resolveUploadMeta({ uri: 'file:///x/abc.jpeg' })).toEqual({ name: 'plan.jpg', type: 'image/jpeg' });
      expect(up.resolveUploadMeta({ uri: 'content://media/1' })).toEqual({ name: 'plan.jpg', type: 'image/jpeg' });
    });
    it('PDF and WebP are not uploadable', () => {
      expect(up.resolveUploadMeta({ uri: 'file:///a.pdf', mimeType: 'application/pdf' })).toBeNull();
      expect(up.resolveUploadMeta({ uri: 'file:///a.webp', mimeType: 'image/webp' })).toBeNull();
    });
  });

  it('a PDF is never sent as plotmap-image: rejected before any request', async () => {
    const h = up.uploadPlotmapImage({ projectId: 'p1', asset: { uri: 'file:///a.pdf', name: 'a.pdf', mimeType: 'application/pdf' } });
    await expect(h.promise).rejects.toMatchObject({ code: 'NOT_IMAGE' });
    expect(FakeXHR.count).toBe(0);
  });

  it('reports progress 0-100 and resolves with the parsed response', async () => {
    const seen: number[] = [];
    const { h, xhr } = await start(undefined, (p) => seen.push(p));
    xhr.upload.onprogress!({ lengthComputable: true, loaded: 25, total: 100 });
    xhr.upload.onprogress!({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.upload.onprogress!({ lengthComputable: false, loaded: 1, total: 0 });
    await xhr.respond(200, { fileKey: 'projects/p1/plotmap-image/x.png', fileUrl: 'https://r2/x.png', width: 1200, height: 900 });
    await expect(h.promise).resolves.toEqual({
      fileKey: 'projects/p1/plotmap-image/x.png', fileUrl: 'https://r2/x.png', width: 1200, height: 900,
    });
    expect(seen).toEqual([25, 100]);
  });

  it('a 200 without fileKey is a bad response, not a success', async () => {
    const { h, xhr } = await start();
    await xhr.respond(200, { ok: true });
    await expect(h.promise).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('a 401 calls the registered session-expired handler exactly once', async () => {
    const handler = jest.fn();
    apiMod.setSessionExpiredHandler(handler);
    const { h, xhr } = await start();
    await xhr.respond(401, { error: 'Unauthorized' });
    await expect(h.promise).rejects.toMatchObject({ status: 401 });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe('429 Retry-After', () => {
    it('is read from the XHR header (12 s)', async () => {
      const { h, xhr } = await start();
      await xhr.respond(429, { error: 'Too many requests' }, { 'Retry-After': '12' });
      const e: any = await h.promise.catch((x) => x);
      expect(e).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 12 });
      expect(editor.describeFromError('upload', e).disableMs).toBe(12_000);
    });
    it('falls back to 60 s when the header is missing', async () => {
      const { h, xhr } = await start();
      await xhr.respond(429, { error: 'Too many requests' });
      const e: any = await h.promise.catch((x) => x);
      expect(e.retryAfterSeconds).toBe(60);
      expect(editor.describeFromError('upload', e).disableMs).toBe(60_000);
    });
  });

  describe('HTTP error mapping (code when present, status otherwise)', () => {
    const run = async (status: number, body: any) => {
      const { h, xhr } = await start();
      await xhr.respond(status, body);
      const e: any = await h.promise.catch((x) => x);
      return { e, d: editor.describeFromError('upload', e) };
    };
    it('413 TOO_LARGE and 422 IMAGE_UNREADABLE by code', async () => {
      expect((await run(413, { error: 'Too large', code: 'TOO_LARGE' })).d.retryable).toBe(false);
      expect((await run(422, { error: 'x', code: 'IMAGE_UNREADABLE' })).d.message).toMatch(/padhi nahi/);
    });
    it('413 with a non-JSON body still maps by status', async () => {
      const { d } = await run(413, '<html>Payload Too Large</html>');
      expect(d.message).toMatch(/25 MB/);
    });
    it('400 without a code shows the server text', async () => {
      expect((await run(400, { error: 'File content does not match its type' })).d.message).toBe('File content does not match its type');
    });
    it('403 without a code is fatal-forbidden; 404 / 409 are fatal-unavailable', async () => {
      expect((await run(403, { error: 'Forbidden' })).d.fatal).toBe('forbidden');
      expect((await run(404, { error: 'x', code: 'PLOTMAP_NOT_AVAILABLE' })).d.fatal).toBe('unavailable');
      expect((await run(409, { error: 'x', code: 'NOT_PLOT_PROJECT' })).d.fatal).toBe('unavailable');
    });
    it('500 with detail does not leak the detail', async () => {
      const { d } = await run(500, { error: 'Upload failed', detail: 'S3 AccessDenied arn:aws:secret' });
      expect(d.message).not.toMatch(/S3|arn/);
      expect(d.retryable).toBe(true);
    });
  });

  it('network error is status 0', async () => {
    const { h, xhr } = await start();
    xhr.onerror!();
    const e: any = await h.promise.catch((x) => x);
    expect(e).toMatchObject({ status: 0, code: 'NETWORK' });
    expect(editor.describeFromError('upload', e).message).toMatch(/Network/);
  });

  it('aborts after 60 s without progress, and progress re-arms the timer', async () => {
    jest.useFakeTimers();
    const h = up.uploadPlotmapImage({ projectId: 'p1', asset: { uri: 'file:///c/plan.png', mimeType: 'image/png' } });
    const settled = h.promise.catch((x) => x);
    await jest.advanceTimersByTimeAsync(0);
    const xhr = FakeXHR.last!;
    await jest.advanceTimersByTimeAsync(50_000);
    xhr.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 10 });
    await jest.advanceTimersByTimeAsync(50_000);
    expect(xhr.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(10_001);
    expect(xhr.aborted).toBe(true);
    await expect(settled).resolves.toMatchObject({ code: 'STALL', status: 0 });
  });

  it('abort() from the caller rejects with ABORTED', async () => {
    const { h, xhr } = await start();
    h.abort();
    expect(xhr.aborted).toBe(true);
    await expect(h.promise).rejects.toMatchObject({ code: 'ABORTED' });
  });
});
