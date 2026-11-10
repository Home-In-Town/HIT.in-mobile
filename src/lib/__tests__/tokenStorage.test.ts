// vc6-vc8 login bounce: a SecureStore that throws OR silently returns null must not lose the token after login.
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => (mockStore.has(k) ? mockStore.get(k)! : null),
    setItem: async (k: string, v: string) => { mockStore.set(k, v); },
    removeItem: async (k: string) => { mockStore.delete(k); },
  },
}));

import * as mockSecure from 'expo-secure-store';
import { tokenStorage } from '../storage';
const secure = mockSecure as jest.Mocked<typeof mockSecure>;

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockStore.clear();
  secure.getItemAsync.mockReset();
  secure.setItemAsync.mockReset();
  secure.deleteItemAsync.mockReset();
  secure.deleteItemAsync.mockResolvedValue(undefined);
  await tokenStorage.clear();
});

describe('tokenStorage fallback', () => {
  it('reads back from SecureStore when it works, and mirrors to AsyncStorage', async () => {
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.getItemAsync.mockResolvedValue('tok');
    await tokenStorage.set('tok');
    expect(await tokenStorage.get()).toBe('tok');
    expect(mockStore.get('hit_token_fallback')).toBe('tok');
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('SecureStore get returns null after set -> get() returns the token (memory) and warns without the value', async () => {
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.getItemAsync.mockResolvedValue(null);
    await tokenStorage.set('tok-secret');
    expect(await tokenStorage.get()).toBe('tok-secret');
    expect(console.warn).toHaveBeenCalledWith('[tokenStorage] securestore readback mismatch');
    const logged = JSON.stringify((console.warn as jest.Mock).mock.calls);
    expect(logged).not.toContain('tok-secret');
  });

  it('fresh module (memory empty), SecureStore null, AsyncStorage holds token -> returns it', async () => {
    mockStore.set('hit_token_fallback', 'persisted');
    secure.getItemAsync.mockResolvedValue(null);
    let fresh!: typeof tokenStorage;
    jest.isolateModules(() => {
      fresh = require('../storage').tokenStorage;
    });
    expect(await fresh.get()).toBe('persisted');
  });

  it('keeps the token when SecureStore set and get both throw', async () => {
    secure.setItemAsync.mockRejectedValue(new Error('keystore'));
    secure.getItemAsync.mockRejectedValue(new Error('keystore'));
    await tokenStorage.set('tok');
    expect(await tokenStorage.get()).toBe('tok');
    expect(console.warn).toHaveBeenCalled();
    expect(mockStore.get('hit_token_fallback')).toBe('tok');
  });

  it('fresh module with SecureStore throwing falls back to AsyncStorage', async () => {
    mockStore.set('hit_token_fallback', 'persisted');
    secure.getItemAsync.mockRejectedValue(new Error('keystore'));
    let fresh!: typeof tokenStorage;
    jest.isolateModules(() => {
      fresh = require('../storage').tokenStorage;
    });
    expect(await fresh.get()).toBe('persisted');
  });

  it('clear removes every copy', async () => {
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.getItemAsync.mockResolvedValue(null);
    await tokenStorage.set('tok');
    await tokenStorage.clear();
    expect(secure.deleteItemAsync).toHaveBeenCalled();
    expect(mockStore.size).toBe(0);
    expect(await tokenStorage.get()).toBeNull();
  });
});
