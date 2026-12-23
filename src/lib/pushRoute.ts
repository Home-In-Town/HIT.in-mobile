// Decides where a tapped push notification should take the user. Pure (no React, no native
// module) so it is unit-tested; the hook that calls it does the actual navigation.
//
// The server sends `data` as strings only (an FCM rule), so `isUniversal` arrives as '1' / '0'.

export interface PushTarget {
  roomId: string;
  /** The universal room lives on the Lead Match tab; every other room opens from My Group. */
  isUniversal: boolean;
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/**
 * A group-message push -> the room to open, or null for anything else. The id is checked
 * as a Mongo ObjectId so a malformed or forged payload cannot put junk into a route param.
 */
export function parsePushTap(data: unknown): PushTarget | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'group_message') return null;
  const roomId = typeof d.roomId === 'string' ? d.roomId.trim() : '';
  if (!OBJECT_ID.test(roomId)) return null;
  return { roomId, isUniversal: d.isUniversal === '1' };
}
