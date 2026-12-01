// vc19 crash: "undefined is not a function at socketOrigin" opened the error
// boundary when the Plot Map mounted. The origin helper must never throw and a
// socket failure must degrade to polling instead of reaching React.
const mockIo = jest.fn();
let mockApiUrl: unknown = 'https://host.example/api';
let mockConstants: any = { expoConfig: { extra: {} } };

jest.mock('socket.io-client', () => ({ io: (...a: any[]) => mockIo(...a) }));
jest.mock('expo-constants', () => ({ __esModule: true, get default() { return mockConstants; } }));
jest.mock('../api', () => ({ get API_URL() { return mockApiUrl; } }));

import { connectPlotMapSocket, deriveSocketOrigin } from '../plotMapSocket';

const handlers = () => ({ onStatus: jest.fn(), onLayout: jest.fn(), onDown: jest.fn() });

describe('deriveSocketOrigin', () => {
  it('strips the /api path with no URL class involved', () => {
    const realUrl = (global as any).URL;
    // Hermes/RN URL polyfill: `origin` is not implemented.
    (global as any).URL = class { constructor() { throw new Error('URL.origin not implemented'); } };
    try {
      expect(deriveSocketOrigin(null, 'https://sales.run.app/api')).toBe('https://sales.run.app');
      expect(deriveSocketOrigin(undefined, 'http://10.0.2.2:8080/api/')).toBe('http://10.0.2.2:8080');
    } finally {
      (global as any).URL = realUrl;
    }
  });

  it('prefers an explicit socketUrl, trimming trailing slashes', () => {
    expect(deriveSocketOrigin('https://ws.example///', 'https://x/api')).toBe('https://ws.example');
  });

  it('never throws on a missing or non-string API url (the original failure)', () => {
    for (const bad of [undefined, null, 42, {}, [], () => 1]) {
      const out = deriveSocketOrigin(bad, bad);
      expect(typeof out).toBe('string');
      expect(out).toMatch(/^https?:\/\//);
    }
  });
});

describe('connectPlotMapSocket never throws', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  beforeEach(() => {
    mockIo.mockReset();
    warn.mockClear();
    mockApiUrl = 'https://host.example/api';
    mockConstants = { expoConfig: { extra: {} } };
  });

  it('connects to /public-layout on the derived origin', () => {
    const sock = { on: jest.fn(), emit: jest.fn(), removeAllListeners: jest.fn(), disconnect: jest.fn() };
    mockIo.mockReturnValue(sock);
    const dispose = connectPlotMapSocket('slug', handlers());
    expect(mockIo.mock.calls[0][0]).toBe('https://host.example/public-layout');
    dispose();
    expect(sock.disconnect).toHaveBeenCalled();
  });

  it('API_URL undefined and Constants broken: still no throw', () => {
    mockApiUrl = undefined;
    mockConstants = undefined;
    mockIo.mockReturnValue({ on: jest.fn(), removeAllListeners: jest.fn(), disconnect: jest.fn() });
    expect(() => connectPlotMapSocket('slug', handlers())).not.toThrow();
    expect(mockIo.mock.calls[0][0]).toMatch(/^https:\/\/.+\/public-layout$/);
  });

  it('io() throwing degrades to polling: returns a no-op disposer and reports down', () => {
    mockIo.mockImplementation(() => { throw new TypeError('undefined is not a function'); });
    const h = handlers();
    let dispose: () => void = () => {};
    expect(() => { dispose = connectPlotMapSocket('slug', h); }).not.toThrow();
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(() => dispose()).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it('a throwing onDown does not escape either', () => {
    mockIo.mockImplementation(() => { throw new Error('boom'); });
    const h = handlers();
    h.onDown.mockImplementation(() => { throw new Error('handler'); });
    expect(() => connectPlotMapSocket('slug', h)).not.toThrow();
  });
});
