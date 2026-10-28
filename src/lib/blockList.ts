// UGC moderation: the signed-in user's block list, as a module store.
//
// The server already filters a blocked user's group messages out of REST
// reads, but live `group_message` socket events are not filtered per viewer,
// so the client needs the list to drop them (design §5.1 / §9.2). One store is
// shared by GroupChatEmbedded, ChatEmbedded, ModerationSheet and the Blocked
// users screen, so a block in one place is reflected everywhere at once.
//
// Snapshots are IMMUTABLE: every change builds a new Set, a new array and a
// new snapshot object, so useSyncExternalStore sees a new reference exactly
// when something changed and the same reference otherwise (a mutated Set in
// place would never re-render anything).

import { useSyncExternalStore } from 'react';
import { blocksApi, BlockEntry } from './moderationApi';
import { isEndpointMissing } from './moderation';

export interface BlockSnapshot {
  ids: ReadonlySet<string>;
  entries: readonly BlockEntry[];
  loaded: boolean;
  /** The backend does not have /api/blocks yet (404 Route not found). */
  unsupported: boolean;
}

const EMPTY: BlockSnapshot = { ids: new Set<string>(), entries: [], loaded: false, unsupported: false };

let snapshot: BlockSnapshot = EMPTY;
let inFlight: Promise<BlockSnapshot> | null = null;
// Bumped by clearBlockList (logout / account deletion), so a load that started
// for the previous account can never write its list into the next one.
let generation = 0;
const listeners = new Set<() => void>();

function commit(entries: readonly BlockEntry[], patch?: Partial<BlockSnapshot>) {
  snapshot = {
    ids: new Set(entries.map(e => e.userId)),
    entries: [...entries],
    loaded: true,
    unsupported: false,
    ...patch,
  };
  listeners.forEach(l => { try { l(); } catch { /* a listener must not break the others */ } });
}

export function getSnapshot(): BlockSnapshot {
  return snapshot;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Loads once per session (deduped while in flight). Never throws: this runs in
 * the background on screen mount. A 404 means the server predates the feature
 * (empty + unsupported); a network error keeps whatever was known.
 */
export function loadBlocks(force = false): Promise<BlockSnapshot> {
  if (inFlight) return inFlight;
  if (snapshot.loaded && !force) return Promise.resolve(snapshot);
  const gen = generation;
  inFlight = blocksApi.list()
    .then(list => {
      if (gen === generation) commit(list);
      return snapshot;
    })
    .catch((e: unknown) => {
      if (gen === generation && isEndpointMissing(e)) commit([], { unsupported: true });
      return snapshot;
    })
    .finally(() => { if (gen === generation) inFlight = null; });
  return inFlight;
}

/** Throws the ApiError so the caller can show it; the store changes only on success. */
export async function blockUser(entry: { userId: string; name?: string; role?: string; companyName?: string }): Promise<void> {
  const gen = generation;
  const res = await blocksApi.block(entry.userId);
  if (gen !== generation) return;
  if (snapshot.ids.has(entry.userId)) return;
  commit([
    { userId: entry.userId, name: entry.name || '', role: entry.role || '', companyName: entry.companyName || '', createdAt: res.createdAt },
    ...snapshot.entries,
  ]);
}

export async function unblockUser(userId: string): Promise<void> {
  const gen = generation;
  await blocksApi.unblock(userId);
  if (gen !== generation) return;
  commit(snapshot.entries.filter(e => e.userId !== userId));
}

export function clearBlockList(): void {
  generation += 1;
  inFlight = null;
  snapshot = EMPTY;
  listeners.forEach(l => { try { l(); } catch { /* ignore */ } });
}

/** The whole snapshot (Blocked users screen). */
export function useBlockList(): BlockSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Just the id set (chat screens). Same reference until the list changes. */
export function useBlockedIds(): ReadonlySet<string> {
  return useBlockList().ids;
}
