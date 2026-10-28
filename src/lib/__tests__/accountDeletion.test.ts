// UGC moderation: on-device cleanup after account deletion (design §9.7).
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///doc/' }));

import { ACCOUNT_LOCAL_KEYS, runLocalAccountCleanup, LocalCleanupDeps } from '../accountDeletion';
import { POST_DRAFT_KEY, POSTED_LIST_KEY, DISAPPEAR_KEY, CHAT_CLEARED_BEFORE_ID_KEY, OWNER_KEY } from '../storage';
import { PROFILE_STORAGE_KEY } from '../groupChat/avatars';

function deps(calls: string[], failing: string[] = []): LocalCleanupDeps {
  const step = (name: string) => () => {
    calls.push(name);
    if (failing.includes(name)) throw new Error(`boom ${name}`);
  };
  const asyncStep = (name: string) => async () => { step(name)(); };
  return {
    disconnectSocket: step('disconnectSocket'),
    clearToken: asyncStep('clearToken'),
    removeKeys: async (keys) => { calls.push(`removeKeys:${keys.length}`); if (failing.includes('removeKeys')) throw new Error('x'); },
    deleteAvatarDir: asyncStep('deleteAvatarDir'),
    clearCaches: step('clearCaches'),
    clearBlockList: step('clearBlockList'),
    resetSession: step('resetSession'),
  };
}

describe('ACCOUNT_LOCAL_KEYS', () => {
  it('is built from the storage.ts / avatars.ts constants', () => {
    expect(ACCOUNT_LOCAL_KEYS).toEqual([POST_DRAFT_KEY, POSTED_LIST_KEY, DISAPPEAR_KEY, CHAT_CLEARED_BEFORE_ID_KEY, OWNER_KEY, PROFILE_STORAGE_KEY]);
    expect(ACCOUNT_LOCAL_KEYS).toEqual([
      'hit_ai_post_draft', 'hit_ai_posted_list', 'hit_ai_disappear_ms',
      'hit_ai_chat_cleared_before_id', 'hit_ai_storage_owner', 'room_profile_pictures',
    ]);
  });
});

describe('runLocalAccountCleanup', () => {
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { (console.warn as jest.Mock).mockRestore(); });

  it('runs every step in the exact order', async () => {
    const calls: string[] = [];
    const out = await runLocalAccountCleanup(deps(calls));
    expect(calls).toEqual(['disconnectSocket', 'clearToken', 'removeKeys:6', 'deleteAvatarDir', 'clearCaches', 'clearBlockList', 'resetSession']);
    expect(out.failed).toEqual([]);
  });

  it('a throwing step does not stop later ones, and it never throws', async () => {
    const calls: string[] = [];
    const out = await runLocalAccountCleanup(deps(calls, ['disconnectSocket', 'removeKeys', 'deleteAvatarDir']));
    expect(calls).toHaveLength(7);
    expect(calls[calls.length - 1]).toBe('resetSession');
    expect(out.failed).toEqual(['disconnectSocket', 'removeKeys', 'deleteAvatarDir']);
    // Only step names are logged.
    for (const c of (console.warn as jest.Mock).mock.calls) expect(String(c[0])).not.toMatch(/boom/);
  });
});
