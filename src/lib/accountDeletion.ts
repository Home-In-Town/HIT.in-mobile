// UGC moderation: the on-device cleanup after a successful account deletion
// (design §9.7).
//
// Logout alone is not enough here. Logout deliberately KEEPS the AI Assist keys
// (owner-scoped, storage.ts P6-03) so the same person signing back in keeps
// their posts; after a deletion the account is gone, so everything it left on
// the phone goes too. Every AsyncStorage key the app writes is listed, built
// from the exported constants so the list cannot drift from the writers.

import {
  POST_DRAFT_KEY, POSTED_LIST_KEY, DISAPPEAR_KEY, CHAT_CLEARED_BEFORE_ID_KEY, OWNER_KEY,
} from './storage';
import { PROFILE_STORAGE_KEY } from './groupChat/avatars';

export const ACCOUNT_LOCAL_KEYS: readonly string[] = [
  POST_DRAFT_KEY,
  POSTED_LIST_KEY,
  DISAPPEAR_KEY,
  CHAT_CLEARED_BEFORE_ID_KEY,
  OWNER_KEY,
  PROFILE_STORAGE_KEY,
];

export interface LocalCleanupDeps {
  disconnectSocket: () => void;
  clearToken: () => Promise<void>;
  removeKeys: (keys: readonly string[]) => Promise<void>;
  deleteAvatarDir: () => Promise<void>;
  clearCaches: () => void;
  clearBlockList: () => void;
  resetSession: () => void;
}

export const CLEANUP_STEPS = [
  'disconnectSocket', 'clearToken', 'removeKeys', 'deleteAvatarDir', 'clearCaches', 'clearBlockList', 'resetSession',
] as const;
export type CleanupStep = typeof CLEANUP_STEPS[number];

/**
 * Runs every step in order, each in its own try/catch. A failing step is
 * recorded (step name only — never a token or key value) and the next one
 * still runs, because the server side is already deleted: stopping half-way
 * would leave a signed-in shell of an account that no longer exists.
 * Never throws.
 */
export async function runLocalAccountCleanup(deps: LocalCleanupDeps): Promise<{ failed: CleanupStep[] }> {
  const failed: CleanupStep[] = [];
  const run = async (step: CleanupStep, fn: () => unknown) => {
    try {
      await fn();
    } catch {
      failed.push(step);
      console.warn(`[accountDeletion] local cleanup step failed: ${step}`);
    }
  };
  await run('disconnectSocket', () => deps.disconnectSocket());
  await run('clearToken', () => deps.clearToken());
  await run('removeKeys', () => deps.removeKeys(ACCOUNT_LOCAL_KEYS));
  await run('deleteAvatarDir', () => deps.deleteAvatarDir());
  await run('clearCaches', () => deps.clearCaches());
  await run('clearBlockList', () => deps.clearBlockList());
  await run('resetSession', () => deps.resetSession());
  return { failed };
}
