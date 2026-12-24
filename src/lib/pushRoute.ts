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

// ── Every other push type ────────────────────────────────────────────────────

export type PushNavTarget =
  | { kind: 'room'; roomId: string; isUniversal: boolean }
  | { kind: 'tab'; tab: 'leadmatch' | 'crm' }
  | { kind: 'screen'; path: string };

// Types are the Notification `type` values the server sends (plus group_message / chat_message /
// referral). Anything not listed opens the Notifications screen, so a type added on the server
// later still lands somewhere sensible instead of doing nothing.
const CRM_TYPES = new Set(['lead_stage_change', 'lead_assigned', 'lead_follow_up', 'referral']);
const LEAD_MATCH_TYPES = new Set(['lead_match', 'property_match', 'new_listing']);
const CHAT_TYPES = new Set(['chat_message', 'new_chat_message']);

/**
 * What a tapped push should open, or null when the push carries no type (the app just opens).
 * Pure: the hook does the navigation.
 */
export function resolvePushTap(data: unknown): PushNavTarget | null {
  if (!data || typeof data !== 'object') return null;
  const type = (data as Record<string, unknown>).type;
  if (typeof type !== 'string' || !type) return null;
  if (type === 'group_message') {
    const room = parsePushTap(data);
    // A group push with a bad id still opens the app on the bell screen rather than nowhere.
    return room ? { kind: 'room', ...room } : { kind: 'screen', path: '/(dashboard)/notifications' };
  }
  if (CRM_TYPES.has(type)) return { kind: 'tab', tab: 'crm' };
  if (LEAD_MATCH_TYPES.has(type)) return { kind: 'tab', tab: 'leadmatch' };
  if (CHAT_TYPES.has(type)) return { kind: 'screen', path: '/(dashboard)/chat' };
  return { kind: 'screen', path: '/(dashboard)/notifications' };
}
