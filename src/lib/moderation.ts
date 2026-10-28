// UGC moderation: pure helpers for Report / Block / admin Reports / Delete account.
//
// There was no moderation surface in the app before this: Google Play requires
// in-app reporting and blocking for apps with chat, and in-app account deletion
// for apps that create accounts. Everything here is pure (no React, no fetch,
// no native module) so jest can cover the decisions in the node environment
// without rendering — the screens and sheets only wire these up.
//
// Errors are duck-typed (`status` number + `code` string, the ApiError shape
// from api.ts) instead of `instanceof ApiError`, so this file imports nothing
// at runtime from api.ts (which pulls in expo-constants) and stays testable.

import type { ApiError } from './api';

// ── Constants ────────────────────────────────────────────────

/**
 * The ONLY place the support address appears in the app (design §14.1).
 * PLACEHOLDER until the user confirms the mailbox; the web deletion page uses
 * the same value.
 */
export const SUPPORT_EMAIL = 'support@homeintown.in';

export type ReportReason = 'spam' | 'abuse' | 'fraud' | 'inappropriate' | 'other';
export type ReportTargetType = 'group_message' | 'chat_message' | 'user' | 'project';
export type ReportAction = 'dismiss' | 'delete_message' | 'deactivate_user' | 'unpublish_project';
export type ReportStatus = 'open' | 'actioned' | 'dismissed';

/** Labels in picker order; values are the backend `REPORT_REASONS` enum. */
export const REPORT_REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam' },
  { value: 'abuse', label: 'Abusive or harassment' },
  { value: 'fraud', label: 'Fraud or scam' },
  { value: 'inappropriate', label: 'Inappropriate or sexual' },
  { value: 'other', label: 'Other' },
];

export const REPORT_NOTE_MAX = 500;

export function reasonLabel(reason: string | null | undefined): string {
  return REPORT_REASONS.find(r => r.value === reason)?.label || String(reason || 'Other');
}

export const TARGET_TYPE_LABELS: Record<ReportTargetType, string> = {
  group_message: 'Group message',
  chat_message: '1:1 message',
  user: 'User',
  project: 'Listing',
};

/** The project's role-check pattern; every client admin check here uses it. */
export function isAdminRole(role: unknown): boolean {
  return (role == null ? '' : String(role)).trim().toLowerCase() === 'admin';
}

export function validateReportNote(note: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = (note || '').trim();
  if (value.length > REPORT_NOTE_MAX) return { ok: false, error: `Note ${REPORT_NOTE_MAX} characters se chhota rakhein.` };
  return { ok: true, value };
}

// ── Error shape helpers ──────────────────────────────────────

type ErrLike = Partial<Pick<ApiError, 'status' | 'code' | 'message' | 'data'>>;

function asErr(e: unknown): ErrLike | null {
  if (e && typeof e === 'object' && typeof (e as ErrLike).status === 'number') return e as ErrLike;
  return null;
}

/**
 * The server's generic 404 (`{ error: 'Route not found' }`), i.e. today's
 * production backend that does not have the new routes yet. A route that
 * EXISTS answers its own coded 404 (NOT_FOUND, USER_NOT_FOUND…) instead.
 */
export function isEndpointMissing(e: unknown): boolean {
  const a = asErr(e);
  return !!a && a.status === 404 && a.code === 'Route not found';
}

/** Anything that is not an HTTP answer: fetch's TypeError, a timeout, etc. */
export function isNetworkError(e: unknown): boolean {
  return !asErr(e);
}

const NETWORK_RETRY = 'Network error. Dobara try karein.';

// ── Block filtering and menus ────────────────────────────────

/** System notices are never hidden; everything a blocked user sent is. */
export function isHiddenByBlock(
  msg: { messageType?: string; sender?: { id?: string } | null },
  ids: ReadonlySet<string>,
): boolean {
  if (!ids.size || msg.messageType === 'system') return false;
  const sid = msg.sender?.id ? String(msg.sender.id) : '';
  return !!sid && ids.has(sid);
}

export type ModerationMenuAction = 'report' | 'block' | 'unblock' | 'delete';

// Server-generated message types: nobody "sent" them, so there is nothing to
// report or block (the server answers NOT_REPORTABLE for system anyway).
const SERVER_MESSAGE_TYPES = new Set(['system', 'unit_update', 'site_visit', 'project_announcement']);

export function buildMessageActions(o: {
  isMe: boolean;
  canDelete: boolean;
  senderRole?: string;
  messageType?: string;
  isBlocked: boolean;
}): ModerationMenuAction[] {
  if (SERVER_MESSAGE_TYPES.has(o.messageType || '')) return [];
  // Own message: only delete — you cannot report or block yourself.
  if (o.isMe) return o.canDelete ? ['delete'] : [];
  const out: ModerationMenuAction[] = ['report'];
  // Admins cannot be blocked (server CANNOT_BLOCK_ADMIN, design §4.3), so the
  // entry is hidden instead of offering a button that always fails.
  if (!isAdminRole(o.senderRole)) out.push(o.isBlocked ? 'unblock' : 'block');
  if (o.canDelete) out.push('delete');
  return out;
}

export function buildUserActions(o: { isMe: boolean; role?: string; isBlocked: boolean }): ModerationMenuAction[] {
  if (o.isMe) return [];
  const out: ModerationMenuAction[] = ['report'];
  if (!isAdminRole(o.role)) out.push(o.isBlocked ? 'unblock' : 'block');
  return out;
}

// ── Message strings (design §9.9) ────────────────────────────

export function reportErrorMessage(e: unknown, targetType?: ReportTargetType): string {
  if (isNetworkError(e)) return NETWORK_RETRY;
  if (isEndpointMissing(e)) return 'Report abhi bheja nahi ja saka. Thodi der baad try karein.';
  const a = asErr(e)!;
  if (a.status === 429) return a.message || 'Bahut zyada reports. Thodi der baad try karein.';
  switch (a.code) {
    case 'NOT_FOUND': return 'Yeh content ab available nahi hai.';
    case 'CANNOT_REPORT_SELF':
      return targetType === 'project' ? 'Aap apni khud ki listing report nahi kar sakte.' : 'Aap khud ko report nahi kar sakte.';
    case 'NOT_REPORTABLE': return 'Isse report nahi kiya ja sakta.';
    default: return 'Report nahi bhej paye. Dobara try karein.';
  }
}

export function blockErrorMessage(e: unknown, op: 'block' | 'unblock' = 'block'): string {
  if (isNetworkError(e)) return NETWORK_RETRY;
  if (isEndpointMissing(e)) return 'Block feature abhi available nahi hai.';
  const a = asErr(e)!;
  if (a.status === 429) return a.message || 'Bahut zyada requests. Thodi der baad try karein.';
  switch (a.code) {
    case 'CANNOT_BLOCK_ADMIN': return 'Admin ko block nahi kiya ja sakta. Aap report kar sakte hain.';
    case 'CANNOT_BLOCK_SELF': return 'Aap khud ko block nahi kar sakte.';
    case 'USER_NOT_FOUND': return 'Yeh user ab available nahi hai.';
    case 'BLOCK_LIMIT_REACHED': return 'Aap 500 se zyada log block nahi kar sakte.';
    default: return op === 'unblock' ? 'Unblock nahi ho paya. Dobara try karein.' : 'Block nahi ho paya. Dobara try karein.';
  }
}

export function adminActionErrorMessage(e: unknown): string {
  if (isNetworkError(e)) return NETWORK_RETRY;
  if (isEndpointMissing(e)) return 'Reports server update ke baad dikhenge.';
  const a = asErr(e)!;
  if (a.status === 429) return a.message || 'Bahut zyada requests. Thodi der baad try karein.';
  switch (a.code) {
    case 'ALREADY_REVIEWED': return 'Yeh report pehle hi kisi admin ne review kar di hai.';
    case 'LAST_ADMIN': return 'Last active admin ko deactivate nahi kiya ja sakta.';
    case 'TARGET_NOT_FOUND': return 'Yeh content / user ab maujood nahi hai.';
    case 'CANNOT_REVIEW_OWN': return 'Apne baare mein report kisi aur admin ko review karne dein.';
    case 'CANNOT_ACTION_SELF': return 'Aap khud ko deactivate nahi kar sakte.';
    case 'ACTION_NOT_APPLICABLE': return 'Yeh action is report par lagu nahi hota.';
    case 'NOT_REPORTABLE': return 'Is target par yeh action nahi ho sakta.';
    case 'REPORT_NOT_FOUND': return 'Report nahi mili.';
    default:
      if (a.status === 403) return 'Sirf admins ke liye.';
      return a.message || 'Action nahi ho paya. Dobara try karein.';
  }
}

// ── Account deletion outcome (design §9.7) ───────────────────

export type DeleteAccountOutcome =
  | { kind: 'deleted'; phoneReleased: boolean }
  | { kind: 'wrong_mpin'; message: string }
  | { kind: 'last_admin'; message: string }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'deactivated'; message: string }
  | { kind: 'unavailable'; message: string }
  | { kind: 'network'; message: string }
  | { kind: 'session'; message: string }
  | { kind: 'failed'; message: string };

/** 200 body → outcome. `phoneReleased` defaults to true (the 200 contract). */
export function deleteAccountSuccessOutcome(r: { phoneReleased?: boolean } | null | undefined): DeleteAccountOutcome {
  return { kind: 'deleted', phoneReleased: r?.phoneReleased !== false };
}

export function classifyDeleteAccountError(e: unknown): DeleteAccountOutcome {
  if (isNetworkError(e)) return { kind: 'network', message: 'Network error. Internet check karke dobara try karein.' };
  if (isEndpointMissing(e)) {
    return { kind: 'unavailable', message: `Account deletion abhi app se available nahi hai. ${SUPPORT_EMAIL} par email karein.` };
  }
  const a = asErr(e)!;
  const data = (a.data && typeof a.data === 'object') ? a.data as Record<string, unknown> : {};
  // The account IS deleted (anonymized, signed out); only background cleanup
  // is pending. Treated exactly like success on the device.
  if (a.status === 500 && a.code === 'DELETION_INCOMPLETE' && data.accountDeleted === true) {
    return { kind: 'deleted', phoneReleased: data.phoneReleased === true };
  }
  if (a.status === 403 && a.code === 'INVALID_MPIN') return { kind: 'wrong_mpin', message: 'Galat MPIN' };
  if (a.status === 403 && a.code === 'Account is deactivated') {
    return { kind: 'deactivated', message: `Aapka account deactivated hai. ${SUPPORT_EMAIL} par email karein.` };
  }
  if (a.status === 409 && a.code === 'LAST_ADMIN') {
    return { kind: 'last_admin', message: 'Aap last admin hain. Pehle kisi aur ko admin banayein.' };
  }
  if (a.status === 429) return { kind: 'rate_limited', message: a.message || 'Bahut zyada koshish. Baad mein try karein.' };
  if (a.status === 401) return { kind: 'session', message: 'Session khatam ho gaya. Dobara login karein.' };
  if (a.status === 400) return { kind: 'failed', message: 'MPIN 4 se 6 digits ka hona chahiye.' };
  return { kind: 'failed', message: 'Account delete nahi ho paya. Dobara try karein.' };
}

export function deleteAccountSuccessMessage(phoneReleased: boolean): string {
  return phoneReleased
    ? 'Aapka account delete ho gaya'
    : 'Aapka account delete ho gaya. Cleanup kuch der mein poora hoga, tab tak isi number se naya account nahi banega.';
}

// ── ModerationSheet state machine (design §9.5) ──────────────

export type SheetMode = 'menu' | 'report' | 'block' | 'done';

export interface ModerationSheetState {
  mode: SheetMode;
  phase: 'idle' | 'sending' | 'error';
  error: string | null;
  doneMessage: string | null;
  reason: ReportReason | null;
  note: string;
}

export type ModerationSheetEvent =
  | { type: 'open'; mode: Exclude<SheetMode, 'done'> }
  | { type: 'pick'; mode: Exclude<SheetMode, 'done'> }
  | { type: 'setReason'; reason: ReportReason }
  | { type: 'setNote'; note: string }
  | { type: 'submit' }
  | { type: 'succeeded'; message: string }
  | { type: 'failed'; message: string }
  | { type: 'reset' };

export const initialModerationSheetState: ModerationSheetState = {
  mode: 'menu', phase: 'idle', error: null, doneMessage: null, reason: null, note: '',
};

export function moderationSheetReducer(state: ModerationSheetState, ev: ModerationSheetEvent): ModerationSheetState {
  switch (ev.type) {
    case 'open':
      return { ...initialModerationSheetState, mode: ev.mode };
    case 'pick':
      if (state.phase === 'sending') return state;
      return { ...state, mode: ev.mode, phase: 'idle', error: null };
    case 'setReason':
      return { ...state, reason: ev.reason };
    case 'setNote':
      return { ...state, note: ev.note.slice(0, REPORT_NOTE_MAX) };
    case 'submit':
      // Ignored while a request is in flight: that is the double-submit guard.
      if (state.phase === 'sending') return state;
      return { ...state, phase: 'sending', error: null };
    case 'succeeded':
      return { ...state, mode: 'done', phase: 'idle', error: null, doneMessage: ev.message };
    case 'failed':
      // Keeps mode, reason and note so the user can retry without retyping.
      return { ...state, phase: 'error', error: ev.message };
    case 'reset':
      return initialModerationSheetState;
    default:
      return state;
  }
}

// ── Admin Reports (design §9.8) ──────────────────────────────

export interface ReportUserRef { id: string; name: string; role?: string; isActive?: boolean }

export interface ReportDTO {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  roomId: string | null;
  sessionId: string | null;
  reason: ReportReason;
  note: string;
  status: ReportStatus;
  actionTaken: ReportAction | null;
  actionNote: string;
  createdAt: string;
  reviewedAt: string | null;
  reporter: ReportUserRef | null;
  targetUser: ReportUserRef | null;
  reviewedBy: { id: string; name: string } | null;
  contentSnapshot: {
    text?: string;
    mediaUrls?: string[];
    senderId?: string | null;
    senderName?: string;
    messageType?: string;
    title?: string;
  } | null;
}

/** Detail-only live state of the target, used to enable buttons. */
export interface LiveTarget {
  exists: boolean;
  deleted?: boolean;
  roomName?: string;
  isActive?: boolean;
  role?: string | null;
  status?: string | null;
}

export const STATUS_CHIPS: readonly { key: ReportStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'actioned', label: 'Actioned' },
  { key: 'dismissed', label: 'Dismissed' },
];

export const ADMIN_PAGE_LIMIT = 20;

export function adminReportsQuery(status: ReportStatus, page: number, limit: number = ADMIN_PAGE_LIMIT): string {
  const p = Math.max(1, Math.floor(page) || 1);
  return `?status=${encodeURIComponent(status)}&page=${p}&limit=${limit}`;
}

export function hasMorePages(page: number, limit: number, total: number): boolean {
  return page * limit < total;
}

export const ADMIN_ACTION_LABELS: Record<ReportAction, string> = {
  dismiss: 'Dismiss',
  delete_message: 'Delete message',
  deactivate_user: 'Deactivate user',
  unpublish_project: 'Unpublish project',
};

/** Consequence text on the in-sheet confirm panel. */
export const ADMIN_CONFIRM_TEXT: Record<ReportAction, string> = {
  dismiss: 'Report dismiss karein?',
  delete_message: 'Message sabke liye delete ho jayega.',
  deactivate_user: 'User deactivate karein? Woh login nahi kar payenge.',
  // L3: an unpublish does not reach property cards already shared in groups.
  unpublish_project:
    'Project unpublish ho jayega; owner ise dobara publish kar sakta hai. Groups mein share kiye gaye property cards rehte hain; zarurat ho to unhe alag se report/delete karein.',
};

export function isDestructiveAction(a: ReportAction): boolean {
  return a !== 'dismiss';
}

/**
 * Which action buttons the detail shows. Presentation only — the server
 * re-checks everything (claim, applicability, last admin, CANNOT_REVIEW_OWN).
 * L6: nothing is offered on a report about the viewing admin.
 */
export function adminActionsFor(report: ReportDTO | null, liveTarget: LiveTarget | null, meId: string | undefined): ReportAction[] {
  if (!report || report.status !== 'open') return [];
  if (meId && report.targetUser?.id === meId) return [];
  const out: ReportAction[] = ['dismiss'];
  const isMessage = report.targetType === 'group_message' || report.targetType === 'chat_message';
  if (isMessage && liveTarget?.exists !== false && !liveTarget?.deleted) out.push('delete_message');
  const tu = report.targetUser;
  const userActive = report.targetType === 'user' && liveTarget
    ? liveTarget.isActive !== false && !liveTarget.deleted
    : tu?.isActive !== false;
  if (tu && tu.id !== meId && userActive) out.push('deactivate_user');
  if (report.targetType === 'project' && liveTarget?.status === 'published') out.push('unpublish_project');
  return out;
}

export function adminSuccessMessage(action: ReportAction, cascaded: number): string {
  const base = action === 'dismiss' ? 'Report dismiss kar diya' : 'Action ho gaya';
  return cascaded > 0 ? `${base} · ${cascaded} aur reports bhi close hui` : base;
}

export interface AdminDetailState {
  step: 'view' | 'confirm' | 'sending';
  pending: ReportAction | null;
  status: { kind: 'success' | 'error'; message: string } | null;
}

export type AdminDetailEvent =
  | { type: 'ask'; action: ReportAction }
  | { type: 'cancel' }
  | { type: 'confirm' }
  | { type: 'succeeded'; message: string }
  | { type: 'failed'; message: string }
  | { type: 'reset' };

export const initialAdminDetailState: AdminDetailState = { step: 'view', pending: null, status: null };

export function adminDetailReducer(state: AdminDetailState, ev: AdminDetailEvent): AdminDetailState {
  switch (ev.type) {
    case 'ask':
      if (state.step === 'sending') return state;
      return { step: 'confirm', pending: ev.action, status: null };
    case 'cancel':
      if (state.step === 'sending') return state;
      return { step: 'view', pending: null, status: null };
    case 'confirm':
      // Only from the confirm panel: no double submit, no confirm out of nowhere.
      if (state.step !== 'confirm') return state;
      return { ...state, step: 'sending' };
    case 'succeeded':
      return { step: 'view', pending: null, status: { kind: 'success', message: ev.message } };
    case 'failed':
      return { step: 'view', pending: null, status: { kind: 'error', message: ev.message } };
    case 'reset':
      return initialAdminDetailState;
    default:
      return state;
  }
}

/** Short relative time for list rows ("5m", "3h", "2d"). */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((now - t) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** 2-line snapshot preview for list rows. */
export function snapshotPreview(r: Pick<ReportDTO, 'contentSnapshot'>): string {
  const s = r.contentSnapshot;
  if (!s) return '';
  if (s.text) return s.text;
  if (s.mediaUrls && s.mediaUrls.length) return s.messageType === 'file' ? '📎 File' : '📷 Photo';
  return s.title || '';
}
