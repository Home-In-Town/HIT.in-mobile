// vc6 login bounce: a failing SecureStore must not lose the token after login.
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
  it('reads back from SecureStore when it works', async () => {
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.getItemAsync.mockResolvedValue('tok');
    await tokenStorage.set('tok');
    expect(await tokenStorage.get()).toBe('tok');
    expect(mockStore.size).toBe(0);
  });

  it('keeps the token when SecureStore set and get both throw', async () => {
    secure.setItemAsync.mockRejectedValue(new Error('keystore'));
    secure.getItemAsync.mockRejectedValue(new Error('keystore'));
    await tokenStorage.set('tok');
    expect(await tokenStorage.get()).toBe('tok');
    expect(console.warn).toHaveBeenCalled();
    expect(mockStore.get('hit_auth_token')).toBe('tok');
  });

  it('falls back when SecureStore set silently stores nothing (get returns null)', async () => {
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.getItemAsync.mockResolvedValue(null);
    await tokenStorage.set('tok');
    expect(await tokenStorage.get()).toBe('tok');
  });

  it('clear removes every copy', async () => {
    secure.setItemAsync.mockRejectedValue(new Error('keystore'));
    secure.getItemAsync.mockRejectedValue(new Error('keystore'));
    await tokenStorage.set('tok');
    await tokenStorage.clear();
    expect(await tokenStorage.get()).toBeNull();
  });
});
