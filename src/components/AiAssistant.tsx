// AI Assistant (Lead Matching) — native port of the website's AiAssistantChat.
// Deterministic slot-filling chat: the backend drives the flow via message
// `template`s; this screen renders the right control for each template and
// posts answers. Mirrors web behavior: choice chips / intent cards, number+unit,
// phone (+91, prefill), text/location, skip, summary + edit, results cards,
// actions tray, progress bar, and a typing indicator.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, StyleSheet, Pressable, ActivityIndicator,
  TextInput, KeyboardAvoidingView, Platform, FlatList, Image, Linking,
} from 'react-native';
import {
  Send, Building2, MapPin, Check, Pencil, Plus, List as ListIcon,
  ArrowRight, CheckCircle2, CheckCheck, Undo2, Redo2, RotateCcw, XCircle, Users as UsersIcon,
  Eye, MessageCircle, Camera, Image as ImageIcon, FileText, BadgeCheck,
} from '../icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import PhotoCard from './PhotoCard';
import { leadChatApi, placesApi, PlacePrediction } from '../lib/api';
import { cleanAreaText } from '../lib/displayText';
import { isPlotData, plotSizeLabel } from '../lib/plotSummary';
import { postDraftStorage, chatClearedBeforeIdStorage } from '../lib/storage';
import { shouldAutoScrollToEnd } from '../lib/autoScroll';
import { isCleanIntentStart } from '../lib/aiIntentStart';
import { waUrl } from '../lib/phone';
import { useAuth } from '../lib/authContext';
import { useToast } from './Toast';
import { colors, WHATSAPP_GREEN } from '../theme';

const SKIP_VALUE = '__skipped__';
const TYPING_MS = 600;

// ── Types (loose — backend returns `any`) ──
interface Option { value: string; label: { en: string; hi: string } }
interface Template {
  slotId?: string;
  inputType?: string;
  options?: any;
  unit?: string[];
  skippable?: boolean;
  allowCustom?: boolean;
  // Backend allows an "Other" answer: one chip + a free-text box. Submitted as
  // { value: 'other', otherText } so the canonical value AND the words persist.
  allowOther?: boolean;
  prefill?: string;
  progress?: { current: number; total: number };
}

// Canonical "none of the above" value — must match OTHER_VALUE in the backend
// leadSlotSchema.
const OTHER_VALUE = 'other';

/** Format a rupee amount the way Indian real estate reads it. */
function fmtPrice(rupees?: number | null): string {
  if (!rupees || rupees <= 0) return '';
  if (rupees >= 1e7) return `₹${(rupees / 1e7).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (rupees >= 1e5) return `₹${(rupees / 1e5).toFixed(2).replace(/\.00$/, '')} L`;
  return `₹${rupees.toLocaleString('en-IN')}`;
}
interface Msg {
  _id: string;
  sender: any;
  content: string;
  messageType: 'text' | 'system';
  template?: Template;
  createdAt: string;
  // Photo / PDF the user attached from the chat bar. Shown in the transcript
  // on this device only: the lead-chat API accepts text answers, not files.
  attachment?: { kind: 'image' | 'pdf'; uri: string; name: string };
}

const INTENT_ICON: Record<string, string> = { sell: '🏷️', buy: '🔑', rent: '🏠' };

// The first question offers exactly three choices, in this order, with these
// one-word labels. Values stay 'buy' | 'sell' | 'rent' — the whole flow branches
// on them — only the presentation is fixed here.
const INTENT_ORDER = ['buy', 'sell', 'rent'] as const;
const INTENT_LABEL: Record<string, string> = { buy: 'Buy', sell: 'Sell', rent: 'Rent' };

// Slot types that get their own rich inline control (chips, unit picker, or the
// Places autocomplete) rather than being answered through a plain text box.
// Exported because the host (GroupChatEmbedded) must hide its own composer while
// one of these is on screen — otherwise two input rows stack up.
export const AI_RICH_CONTROL_TYPES = ['choice', 'multichoice', 'number', 'city', 'location'];
const RICH_CONTROL_TYPES = AI_RICH_CONTROL_TYPES;

// Flow states that accept no typed input at all (the user acts on a card).
export const AI_LOCKED_TYPES = ['summary', 'results', 'actions'];

/** Does this template render its own input, leaving no room for a composer? */
export function aiOwnsInput(template?: { inputType?: string } | null): boolean {
  const t = template?.inputType || '';
  return !!t && (AI_RICH_CONTROL_TYPES.includes(t) || AI_LOCKED_TYPES.includes(t));
}

// ── Reference-only quick answers ────────────────────────────────────────────
// Shown for slots the user would otherwise have to TYPE (number/text/location/
// phone). Tapping a chip submits exactly the same value the user would have
// typed — it does not change validation, branching, or any backend behavior.
// Choice/multichoice slots already get their chips from the backend template.
const NUMBER_SUGGESTIONS: Record<string, number[]> = {
  area: [500, 1000, 1500, 2000],
  expectedPrice: [25, 50, 75, 100],
};

const TEXT_SUGGESTIONS: Record<string, string[]> = {
  city: ['Nagpur', 'Pune', 'Mumbai', 'Nashik'],
  location: ['Besa', 'Manish Nagar', 'Wardha Road', 'Civil Lines', 'Saoner'],
};

// Build the tappable suggestion list for the active question.
// Returns [] when the slot has no suggestions (then nothing is rendered).
function buildSuggestions(
  template: Template | undefined,
  phonePrefill?: string,
): { label: string; value: any }[] {
  if (!template) return [];
  const slotId = template.slotId || '';
  const type = template.inputType || '';

  if (type === 'phone') {
    const p = String(template.prefill || phonePrefill || '').replace(/\D/g, '').slice(-10);
    return p.length === 10 ? [{ label: `📱 ${p}`, value: p }] : [];
  }

  if (type === 'number') {
    const unit = (template.unit && template.unit[0]) || '';
    return (NUMBER_SUGGESTIONS[slotId] || []).map((n) => ({
      label: unit ? `${n} ${unit}` : String(n),
      // Unit slots expect { value, unit } — same shape the typed path builds.
      value: unit ? { value: n, unit } : n,
    }));
  }

  if (type === 'text' || type === 'location') {
    return (TEXT_SUGGESTIONS[slotId] || []).map((v) => ({ label: v, value: v }));
  }

  return [];
}

function fmtTime(ts: string) {
  try { return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}

// Human label for a disappearing-messages duration (mirrors the settings sheet).
function disappearLabelFor(ms: number): string {
  switch (ms) {
    case 6 * 3600000: return '6 hours';
    case 12 * 3600000: return '12 hours';
    case 24 * 3600000: return '1 day';
    case 7 * 24 * 3600000: return '7 days';
    case 30 * 24 * 3600000: return '1 month';
    default: return 'Never';
  }
}

export type AiAssistantApi = {
  submitFreeText: (raw: string) => void;
  activeTemplate: Template | undefined;
  sending: boolean;
  typing: boolean;
  // End the current AI session: clears the transcript and resets the backend
  // flow, so starting again begins a brand-new conversation at step 1.
  endChat: () => void;
  // Leave AI mode. Also resets the conversation so re-entering starts fresh.
  exitChat: () => void;
  // Jump straight into the flow with the intent already chosen (sell/buy/rent),
  // so the assistant continues from the next question.
  startWithIntent: (intent: 'sell' | 'buy' | 'rent') => void;
  // Run matching on the collected requirement; reveals ALL matches with scores.
  runMatching: () => void;
  // Returns the property details the AI has collected so far (for the Post card).
  getPostDraft: () => AiPostDraft;
  // Clears the current post draft after the user posts it (stops re-triggering).
  clearDraft: () => void;
  // Returns the current collected params (for external matching)
  getCurrentParams: () => Record<string, any>;
};

export type AiPostDraft = {
  intent: string | null; // 'sell' | 'rent' | 'buy' | null
  isSellable: boolean;    // true when intent is sell/rent (a postable property)
  fields: { label: string; value: string }[]; // labeled details for the card
  title: string;          // e.g. "3BHK Apartment" or property type
  subtitle: string;       // e.g. "Civil Lines, Nagpur"
  price: string;          // formatted price if known
};

export default function AiAssistant({
  onViewLeads,
  onActiveChange,
  hideOwnChrome = false,
  onReady,
  onTemplateChange,
  disappearMs = 0,
  onViewProject,
  onViewInventoryMatch,
  onJoinProjectGroup,
}: {
  onViewLeads?: () => void;
  onActiveChange?: (active: boolean) => void;
  // Currently unused: the only reader was the dead "Add to Group" share path
  // (removed). Kept in the prop type so GroupChatEmbedded's call site stays
  // valid without touching it.
  groupContext?: { roomId: string; roomName: string };
  onMatchShared?: () => void;
  // When true (used inside the group), hide the assistant's own control bar and
  // free-text input; the host (group composer) drives text answers instead.
  // Choice/multichoice chips still render inline as part of the chat area.
  hideOwnChrome?: boolean;
  // Exposes an imperative API so the host can route its single input box here.
  onReady?: (api: AiAssistantApi) => void;
  // Fires whenever the active question changes. The host uses this to decide
  // whether to show its own composer, so it must be a STABLE callback (useCallback)
  // — an inline arrow would re-run the effect on every render.
  onTemplateChange?: (template: Template | undefined) => void;
  // WhatsApp-style disappearing messages: hide AI messages older than this many
  // ms. 0 = Never (default). Only affects display; backend thread is untouched.
  disappearMs?: number;
  // Match-card actions. The host owns the property detail sheet and the group
  // join flow, so the assistant only reports which card was acted on. When a
  // handler is absent its button is not rendered.
  onViewProject?: (projectId: string, projectName?: string) => void;
  onViewInventoryMatch?: (card: InventoryMatchCard) => void;
  onJoinProjectGroup?: (projectId: string) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();

  const [messages, setMessages] = useState<Msg[]>([]);
  // Mirror of `messages` so stable callbacks (e.g. resetConversation) can read
  // the latest transcript without being re-created on every message.
  const messagesRef = useRef<Msg[]>([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  // Latest active question template, for stable callbacks.
  const activeTemplateRef = useRef<Template | undefined>(undefined);
  // True while a Buy / Sell / Rent quick-start is running, so a second tap (or
  // the host re-draining its pending intent) cannot start a parallel reset.
  const intentStartingRef = useRef(false);
  // Coordinates of the city chosen in this conversation. Used to bias the
  // locality autocomplete to that city (Civil Lines in Nagpur, not elsewhere).
  const [cityGeo, setCityGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [flowState, setFlowState] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const [ended, setEnded] = useState(false);
  const sessionIdRef = useRef<string | null>(null);
  // Set the instant a confirm starts, so a rapid second tap cannot fire another
  // confirm and persist a duplicate lead. Cleared whenever a new/edited flow
  // makes confirming valid again.
  const confirmingRef = useRef(false);
  const scrollRef = useRef<FlatList<Msg>>(null);
  // Count of visible messages we last auto-scrolled for. Seeded to -1 so the
  // first render after a history load reports "history-load pass" to
  // shouldAutoScrollToEnd and does NOT yank the view — this subsumes the old
  // isRestoringHistoryRef flag, which only suppressed the single first
  // onContentSizeChange pass. Previous behavior: the transcript scrolled from
  // BOTH onContentSizeChange (every layout settle) AND two timed scrollDown()
  // calls inside reveal(); the two fought during the warm-ui multi-pass layout
  // and the chat flickered/jumped on open ('bohot scroll hota he
  // automatically'). Now a single length-driven effect is the only
  // steady-state scroll authority and scroll happens only on genuine new
  // messages, never on history restore.
  const scrolledCountRef = useRef(-1);
  // Last property draft the user described (persisted), so "Post" still works
  // after the AI session resets or the app restarts.
  const savedDraftRef = useRef<AiPostDraft | null>(null);
  // Signature of the last draft that was posted/cleared. Prevents the persist
  // effect from re-saving (and re-showing as "Ready to post") a draft the user
  // already posted — until a genuinely different draft is collected.
  const clearedSigRef = useRef<string | null>(null);
  // P6-03b (defence in depth behind the dashboard gate): keyed on the user id,
  // not run once on mount, so the draft is only read for a resolved user and a
  // late read can never land in a different user's session. Previously `[]`.
  useEffect(() => {
    savedDraftRef.current = null;
    if (!user?.id) return;
    let live = true;
    postDraftStorage.get().then((d) => { if (live && d) savedDraftRef.current = d; });
    return () => { live = false; };
  }, [user?.id]);

  // A stable signature for a draft (its field values), used to detect whether
  // the current draft is the same one the user already posted.
  const draftSig = (d: AiPostDraft | null): string =>
    d ? d.fields.map(f => `${f.label}=${f.value}`).join('|') : '';

  // ── Undo / Redo history ──
  // Each entry is a snapshot of the visible transcript + flow state. We push a
  // snapshot right before a state-changing action so Undo can restore it.
  type Snap = { messages: Msg[]; flowState: any };
  const [undoStack, setUndoStack] = useState<Snap[]>([]);
  const [redoStack, setRedoStack] = useState<Snap[]>([]);

  const snapshot = useCallback(() => {
    // BUG-13: the stack used to grow without bound; a long conversation
    // snapshots the whole transcript on every action, so memory ballooned.
    // Cap at 20: keep the newest 19 and make this the 20th (oldest is dropped).
    setUndoStack(prev => [...prev.slice(-19), { messages, flowState }]);
    setRedoStack([]); // any new action invalidates the redo history
  }, [messages, flowState]);

  const undo = useCallback(() => {
    setUndoStack(prev => {
      if (prev.length === 0) { toast.show('Kuch undo karne ko nahi hai', 'info'); return prev; }
      const last = prev[prev.length - 1];
      setRedoStack(r => [...r.slice(-19), { messages, flowState }]);
      setMessages(last.messages);
      setFlowState(last.flowState);
      return prev.slice(0, -1);
    });
  }, [messages, flowState, toast]);

  const redo = useCallback(() => {
    setRedoStack(prev => {
      if (prev.length === 0) { toast.show('Kuch redo karne ko nahi hai', 'info'); return prev; }
      const next = prev[prev.length - 1];
      setUndoStack(u => [...u.slice(-19), { messages, flowState }]);
      setMessages(next.messages);
      setFlowState(next.flowState);
      return prev.slice(0, -1);
    });
  }, [messages, flowState, toast]);

  // Every pending timer, so they can be cancelled on unmount. The assistant is
  // unmounted whenever the host leaves AI mode (Exit Chat / the AI Leads reset),
  // and a pending `reveal` timer would otherwise land setMessages/setTyping on an
  // unmounted component.
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  }, []);

  const later = useCallback((fn: () => void, delay: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      if (mountedRef.current) fn();
    }, delay);
    timersRef.current.push(id);
    return id;
  }, []);

  const scrollDown = useCallback((delay = 80) => {
    later(() => scrollRef.current?.scrollToEnd({ animated: true }), delay);
  }, [later]);

  // BUG-05: two rapid open() calls (e.g. the mount effect firing before the
  // previous call resolved) each started a fresh session and appended a second
  // Step-1 question, so the transcript got duplicate "What do you want?" bubbles.
  // Now the in-flight promise is shared: the second caller awaits the same run.
  const openInFlightRef = useRef<Promise<void> | null>(null);

  // ── Open — ALWAYS start a fresh session ──
  // We never show the previous AI Q&A / answers. We only keep the LATEST match
  // result (if one exists) so the user still sees their last matched property,
  // then we reset the flow to Step 1 so every open begins a brand-new session.
  // The backend history/match data is preserved (nothing is deleted).
  const open = useCallback(async () => {
    // BUG-05: return the in-flight promise so a concurrent caller waits on the
    // same setup rather than racing into a second newLead step-1 call.
    if (openInFlightRef.current) return openInFlightRef.current;
    const p = (async () => {
    setLoading(true);
    // Bulk history load — reset the scroll marker to -1 so the length-driven
    // effect treats the restored transcript as a history pass and does not yank
    // the view (replaces the old isRestoringHistoryRef flag). A later re-open
    // on a still-mounted component therefore also suppresses the reload scroll.
    scrolledCountRef.current = -1;
    try {
      const res = await leadChatApi.open();
      const sid = res.sessionId;
      sessionIdRef.current = sid;

      // Keep the persisted conversation so it survives app reopen (like
      // WhatsApp), but never show anything up to the "cleared" watermark — the
      // last message id present when the user explicitly ended/exited the chat.
      // The disappearing-messages filter then hides by age on top of this.
      const allHistory: Msg[] = res.messages || [];
      const clearedBeforeId = await chatClearedBeforeIdStorage.get();
      let history: Msg[] = allHistory;
      if (clearedBeforeId) {
        const idx = allHistory.findIndex((m) => m._id === clearedBeforeId);
        // Found → keep only what came after it. Not found (e.g. thread pruned)
        // → the watermark is stale, so show the thread as-is.
        if (idx >= 0) history = allHistory.slice(idx + 1);
      }

      // Does the transcript already end on a pending (unanswered) question? If so
      // we continue that flow instead of forcing a brand-new Step-1 question, so
      // reopening never wipes or duplicates the conversation.
      const lastMsg = history[history.length - 1];
      const endsOnPendingQuestion =
        !!lastMsg &&
        lastMsg.messageType === 'system' &&
        !!lastMsg.template &&
        lastMsg.template.inputType !== 'results' &&
        lastMsg.template.inputType !== 'summary';

      if (endsOnPendingQuestion) {
        // Resume the existing flow exactly where it left off.
        setFlowState(res.flowState);
        setMessages(history);
        // Mirror synchronously: startWithIntent reads this right after awaiting
        // open(), before React has rendered and run the mirror effect.
        messagesRef.current = history;
      } else {
        // Conversation was complete (or empty): append a fresh Step-1 question to
        // continue below the existing history, without deleting it.
        let freshQuestion: Msg | null = null;
        try {
          const fresh = await leadChatApi.newLead(sid);
          setFlowState(fresh.flowState);
          freshQuestion = fresh.message || null;
        } catch {
          setFlowState(res.flowState);
        }
        const next = freshQuestion ? [...history, freshQuestion] : history;
        setMessages(next);
        messagesRef.current = next; // see the synchronous mirror note above
      }
      // Clear undo/redo history so old state can't be restored.
      setUndoStack([]);
      setRedoStack([]);
    } catch (e: any) {
      toast.show(e?.message || 'Failed to open assistant', 'error');
    } finally {
      // scrolledCountRef stays at -1 until the length-driven effect advances it
      // on the first post-load render, so the restored transcript is treated as
      // a history pass and does not auto-scroll.
      setLoading(false);
    }
    })(); // end of p = (async () => { ... })()
    openInFlightRef.current = p;
    try { await p; } finally { openInFlightRef.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { open(); }, [open]);

  // Reveal assistant message(s) after a short "typing" delay.
  const reveal = useCallback((newMsgs: Msg[]) => {
    setTyping(true);
    // One scroll so the typing dots (rendered in the footer, not a message, so
    // the length-driven effect can't see them) are visible at the bottom.
    // Previously reveal() also called scrollDown() again after appending the
    // message; that second scroll now comes from the single length-driven
    // effect when visibleMessages grows, so the duplicate is removed — this is
    // what stopped the double-scroll flicker.
    scrollDown(60);
    later(() => {
      setMessages(prev => [...prev, ...newMsgs.filter(Boolean)]);
      setTyping(false);
    }, TYPING_MS);
  }, [scrollDown, later]);

  // ── Submit an answer for the active slot ──
  const submit = useCallback(async (slotId: string, value: any, displayText: string) => {
    const sid = sessionIdRef.current;
    if (!sid || sending) return;

    // Remember the city's coordinates so the next question (locality) can bias
    // its suggestions to that city.
    if (slotId === 'city' && value && typeof value === 'object'
        && value.latitude != null && value.longitude != null) {
      setCityGeo({ lat: value.latitude, lng: value.longitude });
    }

    snapshot();
    setSending(true);
    // Optimistic user bubble
    const optimistic: Msg = {
      _id: `tmp_${Date.now()}`, sender: user?.id || 'me',
      content: displayText, messageType: 'text', createdAt: new Date().toISOString(),
    };
    // The optimistic bubble is a new message, so the single length-driven
    // effect scrolls it into view — no explicit scrollDown() here (removing the
    // duplicate is part of killing the open-time double-scroll).
    setMessages(prev => [...prev, optimistic]);
    try {
      const res = await leadChatApi.answer({ sessionId: sid, slotId, value });
      setFlowState(res.flowState);
      // On a rejected answer the backend re-asks the SAME question. Show its
      // corrective hint first, otherwise the question just silently reappears
      // and the user has no idea what was wrong.
      reveal([(res as any).hintMessage, res.message].filter(Boolean) as Msg[]);
    } catch (e: any) {
      setMessages(prev => prev.filter(m => m._id !== optimistic._id));
      toast.show(e?.message || 'Could not submit answer', 'error');
    } finally {
      setSending(false);
    }
  }, [sending, user?.id, reveal, snapshot]);

  // ── Edit a slot from the summary ──
  const edit = useCallback(async (slotId: string) => {
    const sid = sessionIdRef.current;
    if (!sid || sending) return;
    // Editing reopens the flow, so confirming becomes valid again.
    confirmingRef.current = false;
    try {
      const res = await leadChatApi.edit({ sessionId: sid, slotId });
      setFlowState(res.flowState);
      reveal([res.message]);
    } catch (e: any) {
      toast.show(e?.message || 'Could not edit', 'error');
    }
  }, [sending, reveal]);

  // ── Confirm & find matches ──
  const confirm = useCallback(async () => {
    const sid = sessionIdRef.current;
    // Ref guard, not just `sending`: two taps in the same tick both read the old
    // state value, which is how duplicate leads got created.
    if (!sid || sending || confirmingRef.current) return;
    confirmingRef.current = true;
    snapshot();
    setSending(true);
    try {
      const res = await leadChatApi.confirm(sid);
      setFlowState(res.flowState);
      // Only ONE confirmation: the results message already states the outcome, so
      // the separate closing message is skipped (newer backends send null for it).
      reveal([res.resultsMessage, res.actionsMessage]);
    } catch (e: any) {
      toast.show(e?.message || 'Could not confirm', 'error');
    } finally {
      setSending(false);
    }
  }, [sending, reveal, snapshot]);

  // ── Start a fresh lead ──
  const newLead = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid || sending) return;
    confirmingRef.current = false; // a fresh lead may be confirmed again
    snapshot();
    setSending(true);
    try {
      const res = await leadChatApi.newLead(sid);
      setFlowState(res.flowState);
      reveal([res.message]);
    } catch (e: any) {
      toast.show(e?.message || 'Could not start a new requirement', 'error');
    } finally {
      setSending(false);
    }
  }, [sending, reveal, snapshot]);

  // ── Chat controls: End / Exit / Restart ──
  // Hard reset of the visible conversation. Moves the "cleared" watermark to
  // now (so nothing from this conversation is ever shown again) AND resets the
  // backend flow to a fresh step-1 question — otherwise re-opening would resume
  // the stale pending question. The backend thread itself is never deleted.
  const resetConversation = useCallback(async () => {
    const sid = sessionIdRef.current;

    // 1) Watermark the newest message we know about, so everything up to and
    //    including it is excluded from now on. Prefer the server-side tail so
    //    nothing posted before the reset can reappear.
    let lastId: string | null = null;
    if (sid) {
      try {
        const snap = await leadChatApi.open();
        const all: Msg[] = snap?.messages || [];
        lastId = all.length ? all[all.length - 1]._id : null;
      } catch { /* fall back to the local tail below */ }
    }
    if (!lastId) {
      const localTail = messagesRef.current;
      lastId = localTail.length ? localTail[localTail.length - 1]._id : null;
    }
    if (lastId) await chatClearedBeforeIdStorage.set(lastId);

    // 2) Reset the backend flow. This posts a brand-new intent question AFTER
    //    the watermark, so it becomes the first visible message next time.
    if (sid) {
      try { await leadChatApi.newLead(sid); } catch { /* non-fatal */ }
    }

    // 3) Clear local state. Guarded: this runs after two awaited network calls,
    //    by which time the host may already have unmounted us (Exit Chat does
    //    exactly that — it awaits exitChat() then flips aiMode off).
    if (!mountedRef.current) return;
    setMessages([]);
    messagesRef.current = [];
    activeTemplateRef.current = undefined;
    setFlowState(null);
    setUndoStack([]);
    setRedoStack([]);
    confirmingRef.current = false;
  }, []);

  // End Chat: clear the conversation and show the ended state. "Start new chat"
  // then begins at step 1 with no trace of the previous conversation.
  const endChat = useCallback(async () => {
    await resetConversation();
    setEnded(true);
    toast.show('Chat ended', 'info');
  }, [resetConversation, toast]);

  // Exit Chat: same reset, but the host leaves AI mode. Re-entering starts fresh.
  const exitChat = useCallback(async () => {
    await resetConversation();
    toast.show('Chat closed', 'info');
  }, [resetConversation, toast]);

  // Restart Chat: start a fresh requirement flow from scratch.
  const restartChat = useCallback(async () => {
    if (ended) { setEnded(false); await open(); return; }
    await resetConversation();
    await open();
  }, [ended, open, resetConversation]);

  // Reopen from the ended state — loads only post-watermark messages, i.e. the
  // fresh step-1 question created by the reset.
  const resumeChat = useCallback(async () => {
    setEnded(false);
    await open();
  }, [open]);

  // Start the flow with the intent already answered (from the Sell/Buy/Rent
  // quick-start). If the conversation is already past the intent question we
  // reset first, so the chosen intent always applies to a clean flow. The
  // answer goes through the normal submit path — no special-casing downstream.
  //
  // Previous behaviour, and why one chip tap reset the flow two or three times
  // (prod logs, 19 Dec 2026: open, open, new, new, open, open, answer, open,
  // new, open within ~12 s):
  //  - It awaited open() only when sessionIdRef was empty. open() sets the
  //    session id as soon as the first request returns, while its own newLead
  //    is still running, so this ran concurrently with the mount open().
  //  - It decided "already at the intent question?" from activeTemplateRef,
  //    which an effect updates only AFTER React renders. Read straight after
  //    `await open()` it was still stale, so the decision was wrong.
  //  - A fresh intent question with an older conversation above it counted as
  //    "at intent", so the old chat stayed on screen instead of starting over.
  // Now: wait for any in-flight open, decide from the synchronously mirrored
  // messages with isCleanIntentStart, and ignore re-entrant taps.
  const startWithIntent = useCallback(async (intentValue: 'sell' | 'buy' | 'rent') => {
    if (intentStartingRef.current) return;
    intentStartingRef.current = true;
    try {
      setEnded(false);
      if (openInFlightRef.current) await openInFlightRef.current;
      if (!sessionIdRef.current) await open();
      if (!sessionIdRef.current) return; // open failed; it already toasted

      if (!isCleanIntentStart(messagesRef.current)) {
        await resetConversation();
        await open();
      }
      if (!mountedRef.current) return;

      submit('intent', intentValue, INTENT_LABEL[intentValue] || intentValue);
    } finally {
      intentStartingRef.current = false;
    }
  }, [open, resetConversation, submit]);

  // The "Add to Group" picker (openAddToGroup / addToRoom / shareMatchToRoom,
  // its state and modal) lived here. Nothing ever called openAddToGroup, so
  // addTarget was always null, the modal never opened and addToRoom could not
  // run; it was removed as dead code (no user-visible change).

  // ── Matching (finding properties) ──
  // Runs the existing matching on the collected requirement (confirm → persists
  // lead + runs MatchEngine over real Projects/Marketplace data) and reveals ALL
  // matching properties with their score in the private AI panel. It does NOT
  // post anything to the group.
  const runMatching = useCallback(async () => {
    const sid = sessionIdRef.current;
    // BUG-35: previously only `sending` guarded against double-tap. `sending`
    // is async state — two rapid taps in the same tick both read the old `false`
    // value, so two confirm() calls raced. confirmingRef (a ref, synchronously
    // updated) now blocks the second tap immediately. The catch resets it so a
    // backend rejection (e.g. "answer more questions first") is retryable;
    // success leaves it true, like confirm(), until newLead/edit/reset clear it.
    if (!sid || sending || confirmingRef.current) return;
    confirmingRef.current = true;
    setSending(true);
    try {
      const res = await leadChatApi.confirm(sid);
      setFlowState(res.flowState);
      // Single confirmation — see confirm() above.
      reveal([res.resultsMessage, res.actionsMessage].filter(Boolean) as Msg[]);
      // Count BOTH sources: published projects and properties posted by other
      // members through the Sell flow.
      const matches: MatchCard[] = [
        ...(res.resultsMessage?.template?.options?.matches || []),
        ...(res.resultsMessage?.template?.options?.inventoryMatches || []),
      ];
      if (!matches.length) {
        // Not the user's fault — usually there simply isn't matching inventory
        // in that area/budget yet. The lead is saved and will match later.
        toast.show('Abhi is area/budget me koi property nahi hai. Lead save hai — match milte hi bata denge.', 'info');
      } else {
        toast.show(`${matches.length} matching ${matches.length === 1 ? 'property' : 'properties'} mili 🎯`, 'success');
      }
    } catch (e: any) {
      // Backend rejected (e.g. incomplete flow). Reset the ref so the user can
      // answer the remaining question and try again — without it they'd be
      // permanently blocked from matching in this session.
      confirmingRef.current = false;
      toast.show(e?.message || 'Pehle kuch aur sawaalon ke jawab dein, phir match karein.', 'info');
    } finally {
      setSending(false);
    }
  }, [sending, reveal, toast]);

  // ── Build a Post draft from the AI-collected details ──
  // Reuses the details the user already gave the assistant (no manual re-entry).
  // Prefers the labeled summary values (if the flow reached the summary), else
  // derives labeled fields from the raw collected slots.
  const getPostDraft = useCallback((): AiPostDraft => {
    const intent: string | null = flowState?.intent ?? null;
    const isSellable = intent === 'sell' || intent === 'rent';

    // Preferred source: latest summary message's labeled values.
    // Backwards scan instead of copy+reverse — this runs from an effect on every
    // message change.
    let summaryMsg: Msg | undefined;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.messageType === 'system' && m.template?.inputType === 'summary') { summaryMsg = m; break; }
    }
    const summaryValues: { slotId: string; label: string; display: string }[] =
      summaryMsg?.template?.options?.values || [];

    const SKIPPED = /^skip/i;
    let fields: { label: string; value: string }[] = [];

    if (summaryValues.length) {
      fields = summaryValues
        .filter(v => v.display && !SKIPPED.test(v.display))
        .map(v => ({ label: v.label, value: v.display }));
    } else {
      // Fallback: derive from raw slots with human labels.
      const slots = flowState?.slots || {};
      const LABELS: Record<string, string> = {
        propertyTypeDetailed: 'Property Type', propertyType: 'Property Type',
        category: 'Category', bhk: 'BHK', location: 'Location', city: 'City',
        area: 'Area', expectedPrice: 'Price', projectStatus: 'Status',
        possession: 'Possession', reraApproved: 'RERA', bankLoanAvailable: 'Bank Loan',
        amenities: 'Amenities', urgency: 'Urgency', contact: 'Contact',
      };
      const fmtSlot = (v: any): string => {
        if (v == null) return '';
        if (Array.isArray(v)) return v.join(', ');
        if (typeof v === 'object') return v.unit ? `${v.value} ${v.unit}` : String(v.value ?? '');
        return String(v);
      };
      fields = Object.entries(slots)
        .filter(([k]) => LABELS[k])
        .map(([k, v]) => ({ label: LABELS[k], value: fmtSlot(v) }))
        .filter(f => f.value && !SKIPPED.test(f.value));
    }

    const findVal = (labelRe: RegExp) => fields.find(f => labelRe.test(f.label))?.value || '';
    const title = findVal(/property type|type|bhk|category/i) || (isSellable ? 'Your Property' : 'Requirement');
    const loc = findVal(/location/i);
    const city = findVal(/city/i);
    const subtitle = [loc, city].filter(Boolean).join(', ');
    const price = findVal(/price/i);

    const live: AiPostDraft = { intent, isSellable, fields, title, subtitle, price };

    // A draft the user already posted must NOT reappear as "Ready to post".
    const liveIsCleared = live.isSellable && live.fields.length > 0 && draftSig(live) === clearedSigRef.current;

    // If the live session has a valid sellable draft (and it isn't the one just
    // posted), use it. Otherwise fall back to the last saved draft.
    if (live.isSellable && live.fields.length > 0 && !liveIsCleared) return live;
    if (savedDraftRef.current && savedDraftRef.current.fields.length > 0) {
      return savedDraftRef.current;
    }
    // Nothing postable (or the only draft was already posted).
    return { intent, isSellable: false, fields: [], title: live.title, subtitle: live.subtitle, price: live.price };
  }, [flowState, messages]);

  // Persist the sellable draft as it's collected, so it survives session resets.
  // Skip persisting the exact draft the user already posted (clearedSigRef).
  useEffect(() => {
    const d = getPostDraft();
    if (!d.isSellable || d.fields.length === 0) return;
    const sig = draftSig(d);
    if (sig === clearedSigRef.current) return;
    // Only touch AsyncStorage when the draft actually changed. This effect runs
    // on every message, so it previously re-serialised and rewrote an identical
    // draft on each assistant reply.
    if (sig === draftSig(savedDraftRef.current)) return;
    savedDraftRef.current = d;
    postDraftStorage.set(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowState, messages]);

  // Clear the current post draft after the user posts it — so it stops showing
  // as "Ready to post". Records its signature so the persist effect won't
  // re-save it until a genuinely different draft is collected.
  const clearDraft = useCallback(() => {
    const cur = savedDraftRef.current;
    clearedSigRef.current = draftSig(cur) || clearedSigRef.current;
    savedDraftRef.current = null;
    postDraftStorage.clear();
  }, []);

  // Returns the current collected params for external matching
  const getCurrentParams = useCallback((): Record<string, any> => {
    if (!flowState || !flowState.collected) return {};
    return { ...flowState.collected };
  }, [flowState]);

  // ── Disappearing messages ──
  // Honors the chosen duration exactly (WhatsApp-style): every message older
  // than the cutoff disappears — no exceptions. A ticking clock re-renders so
  // messages vanish live as they age out. 0 (Never) shows everything.
  // If the whole transcript ages out, the UI shows a "start fresh" prompt
  // instead of a broken half-conversation (see emptyAfterDisappear below).
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => {
    if (!disappearMs) return;
    // BUG-25: a 30 s interval re-rendered the transcript on a fixed schedule
    // regardless of when messages actually expire. For a 7-day window this fired
    // 20 160 times before the first message vanished. Now one setTimeout wakes
    // exactly at the next message's expiry timestamp, so renders only happen
    // when something is actually about to disappear. The effect re-schedules on
    // every message change — append-heavy but cheap (Math.min over a small array).
    const next = Math.min(...messages.map((m) => {
      const t = new Date(m.createdAt).getTime();
      return isNaN(t) ? Infinity : t + disappearMs;
    }));
    const id = setTimeout(() => setNowTick(Date.now()), Math.max(1000, next - Date.now()));
    return () => clearTimeout(id);
  }, [disappearMs, messages]);

  // Add a picked photo / PDF to the transcript as the user's own message.
  const addAttachment = useCallback((a: { kind: 'image' | 'pdf'; uri: string; name: string }) => {
    setMessages(prev => [...prev, {
      _id: `att_${Date.now()}`,
      sender: { id: user?.id, name: user?.name },
      content: a.kind === 'pdf' ? a.name : '',
      messageType: 'text',
      createdAt: new Date().toISOString(),
      attachment: a,
    }]);
  }, [user?.id, user?.name]);

  const visibleMessages = React.useMemo(() => {
    if (!disappearMs) return messages;
    const cutoff = nowTick - disappearMs;
    return messages.filter((m) => {
      const t = new Date(m.createdAt).getTime();
      return isNaN(t) || t >= cutoff;
    });
  }, [messages, disappearMs, nowTick]);

  // True when messages existed but all of them have now disappeared by age.
  const emptyAfterDisappear = !!disappearMs && messages.length > 0 && visibleMessages.length === 0;

  // Single scroll authority. Previously the transcript scrolled from both
  // onContentSizeChange (every layout settle) and two scrollDown() calls per
  // reveal(); those competing scrolls flickered on open. Now we scroll exactly
  // once whenever the visible message count actually grows — a bare re-render
  // (count unchanged) and the history-load pass (count ref seeded to -1) do not
  // scroll, which removes the jump. Deferral still goes through later() so a
  // pending scroll is cancelled on unmount (3632b0b reliability).
  useEffect(() => {
    const next = visibleMessages.length;
    if (shouldAutoScrollToEnd(scrolledCountRef.current, next)) {
      scrollDown(60);
    }
    // Always advance the marker (including the first history-load pass, which
    // flips -1 to the restored length so later appends are detected as growth).
    scrolledCountRef.current = next;
  }, [visibleMessages.length, scrollDown]);

  // Newest actions tray — only that one is rendered (see the render loop).
  const latestActionsId = React.useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      if (m.messageType === 'system' && m.template?.inputType === 'actions') return m._id;
    }
    return null;
  }, [visibleMessages]);

  // Stable renderItem for the transcript. Every callback it closes over is a
  // useCallback and every derived value a useMemo, so the memoised bubbles below
  // genuinely bail out instead of re-rendering with fresh prop identities.
  const renderTranscriptItem = useCallback(({ item: msg }: { item: Msg }) => {
    const isSystem = msg.messageType === 'system';
    const t = msg.template;

    if (isSystem && t?.inputType === 'summary') {
      return <SummaryBubble msg={msg} onEdit={edit} onConfirm={confirm} sending={sending} />;
    }
    if (isSystem && t?.inputType === 'results') {
      return (
        <ResultsBubble
          msg={msg}
          onViewProject={onViewProject}
          onViewInventoryMatch={onViewInventoryMatch}
          onJoinProjectGroup={onJoinProjectGroup}
        />
      );
    }
    if (isSystem && t?.inputType === 'actions') {
      // Only the newest tray is shown. Each completed lead appends one, so older
      // trays would otherwise stack up and look like duplicates.
      if (msg._id !== latestActionsId) return null;
      return <ActionsBubble msg={msg} onNewLead={newLead} onViewLeads={onViewLeads} disabled={sending} />;
    }

    return <TextBubble msg={msg} />;
  }, [edit, confirm, sending, newLead, onViewLeads, onViewProject, onViewInventoryMatch, onJoinProjectGroup, latestActionsId]);

  // The active template = last system message that carries one.
  // Scanned backwards in place: the previous `[...messages].reverse().find(...)`
  // copied and reversed the whole transcript on every render, including every
  // keystroke in the host composer.
  const activeTemplate = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.messageType === 'system' && m.template) return m.template;
    }
    return undefined;
  }, [messages]);
  // Mirror for stable callbacks (startWithIntent) that must not capture a stale
  // template from an earlier render.
  useEffect(() => { activeTemplateRef.current = activeTemplate; }, [activeTemplate]);
  const progress = activeTemplate?.progress;
  const progressPct = progress && progress.total ? Math.round((progress.current / progress.total) * 100) : 0;

  const showAnswerBar = !typing && activeTemplate?.inputType &&
    !AI_LOCKED_TYPES.includes(activeTemplate.inputType);

  // Tell the host which control is active so it can hide its own input while a
  // rich control owns the screen. Keyed on primitives, not object identity, so
  // this fires only on a real question change.
  useEffect(() => {
    onTemplateChange?.(activeTemplate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTemplate?.slotId, activeTemplate?.inputType, typing, onTemplateChange]);

  // ── Route a free-text answer through the correct backend call (mirrors the
  //    PersistentChatBar routing). Used by the host group composer when the
  //    assistant's own input is hidden. ──
  const submitFreeText = useCallback((raw: string) => {
    const trimmed = (raw || '').trim();
    if (!trimmed || sending || typing) return;
    const type = activeTemplate?.inputType;
    const slotId = activeTemplate?.slotId || '';
    const isCompleted = flowState?.status === 'completed';

    // No active question (completed / fresh) → start a new requirement.
    if (!activeTemplate || isCompleted) { newLead(); return; }
    // Locked states (summary/results/actions) → ignore free text.
    if (['summary', 'results', 'actions'].includes(type || '')) return;

    if (type === 'phone') {
      const digits = trimmed.replace(/\D/g, '').slice(0, 10);
      if (digits.length < 10) return;
      submit(slotId, digits, digits);
      return;
    }
    if (type === 'number') {
      const num = trimmed.replace(/[^\d.]/g, '');
      if (!num) return;
      const units = activeTemplate.unit || [];
      const value = units.length ? { value: num, unit: units[0] } : num;
      const display = units.length ? `${num} ${units[0]}` : num;
      submit(slotId, value, display);
      return;
    }
    // text / location / choice / multichoice free-text
    submit(slotId, trimmed, trimmed);
  }, [activeTemplate, flowState, sending, typing, submit, newLead]);

  // Expose the imperative API to the host (group composer) when requested.
  useEffect(() => {
    if (!onReady) return;
    onReady({ submitFreeText, activeTemplate, sending, typing, endChat, exitChat, startWithIntent, runMatching, getPostDraft, clearDraft, getCurrentParams });
  }, [onReady, submitFreeText, activeTemplate, sending, typing, endChat, exitChat, startWithIntent, runMatching, getPostDraft, clearDraft, getCurrentParams]);

  // Report to the parent whether a conversation is active (used to hide the
  // Overview welcome banner). Active = not ended, and the flow is in progress
  // or awaiting confirmation, or the user has already sent at least one message.
  // User answers are stored as messageType 'text'; assistant messages use 'system'.
  const hasUserMessage = messages.some(m => m.messageType === 'text');
  // Consider the chat "active" only once the user has actually engaged — i.e.
  // they sent at least one answer, or the flow reached confirmation/completion.
  // A brand-new thread (status 'in_progress' with only the greeting) still shows
  // the welcome banner.
  const isActiveChat = !ended && !loading &&
    (hasUserMessage ||
     flowState?.status === 'awaiting_confirmation' ||
     flowState?.status === 'completed');
  useEffect(() => {
    onActiveChange?.(isActiveChat);
  }, [isActiveChat, onActiveChange]);
  // Report inactive on unmount so the banner returns when leaving the tab.
  useEffect(() => () => { onActiveChange?.(false); }, [onActiveChange]);

  if (loading) {
    return (
      <View style={s.center}>
        <View style={s.botBubble}><Text style={{ fontSize: 25 }}>🤖</Text></View>
        <ActivityIndicator color={colors.brand} style={{ marginTop: 14 }} />
        <Text style={s.loadingText}>Assistant load ho raha hai…</Text>
      </View>
    );
  }

  // Ended state — chat closed by the user. The transcript has been cleared and
  // the backend flow reset, so "Start new chat" begins a genuinely fresh
  // conversation at step 1 (no old Q&A, no stale pending question).
  if (ended) {
    if (hideOwnChrome) {
      return (
        <View style={{ flex: 1, backgroundColor: colors.cream, justifyContent: 'center' }}>
          <View style={s.endedNote}>
            <Text style={s.endedNoteText}>Chat ended. Naya lead shuru karne ke liye tap karein.</Text>
            <Pressable onPress={resumeChat} style={s.endedStartBtn}>
              <RotateCcw size={13} color="#fff" />
              <Text style={s.endedStartText}>Start new chat</Text>
            </Pressable>
          </View>
        </View>
      );
    }
    return (
      <View style={s.center}>
        <View style={s.botBubble}><Text style={{ fontSize: 25 }}>👋</Text></View>
        <Text style={[s.loadingText, { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 16 }]}>Chat ended</Text>
        <Text style={[s.loadingText, { marginTop: 4 }]}>Naye lead ke liye chat dobara shuru karein.</Text>
        <Pressable onPress={resumeChat} style={cc.resumeBtn}>
          <RotateCcw size={15} color="#fff" />
          <Text style={cc.resumeText}>Start Chat</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.cream }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* ── Chat controls: Undo · Redo · Restart · End (hidden when host provides chrome) ── */}
      {!hideOwnChrome && (
      <View style={cc.bar}>
        <Pressable onPress={undo} disabled={undoStack.length === 0 || sending} style={[cc.btn, (undoStack.length === 0 || sending) && cc.btnDim]}>
          <Undo2 size={14} color={colors.muted2} />
          <Text style={cc.btnText}>Undo</Text>
        </Pressable>
        <Pressable onPress={redo} disabled={redoStack.length === 0 || sending} style={[cc.btn, (redoStack.length === 0 || sending) && cc.btnDim]}>
          <Redo2 size={14} color={colors.muted2} />
          <Text style={cc.btnText}>Redo</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={restartChat} disabled={sending} style={[cc.btn, sending && cc.btnDim]}>
          <RotateCcw size={14} color={colors.brand} />
          <Text style={[cc.btnText, { color: colors.brand }]}>Restart</Text>
        </Pressable>
        <Pressable onPress={endChat} style={[cc.btn, cc.btnEnd]}>
          <XCircle size={14} color={colors.red} />
          <Text style={[cc.btnText, { color: colors.red }]}>End</Text>
        </Pressable>
      </View>
      )}

      {/* Progress bar removed per design — chat starts directly. */}

      {/* Virtualized transcript. This was a ScrollView with a .map(), so every
          message stayed mounted for the life of the conversation and the whole
          list re-rendered on each keystroke. */}
      <FlatList
        ref={scrollRef}
        data={visibleMessages}
        keyExtractor={m => m._id}
        renderItem={renderTranscriptItem}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 16, gap: 6 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // No onContentSizeChange scroll. Previous behavior: this fired
        // scrollToEnd on EVERY content-size settle (guarded only for the very
        // first history pass via isRestoringHistoryRef), so it competed with the
        // timed scrollDown() calls inside reveal()/submit on every layout pass —
        // that race is what made the chat flicker/jump on open. The single
        // length-driven effect above is now the only steady-state scroll
        // authority, scrolling once per genuinely-new message.
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        ListFooterComponent={
          <>
            {/* Whole transcript aged out per the disappearing-messages setting. */}
            {emptyAfterDisappear && !typing && (
              <View style={s.endedNote}>
                <Text style={s.endedNoteText}>
                  Purane messages disappear ho gaye ({disappearLabelFor(disappearMs)}). Naya lead shuru karein.
                </Text>
                <Pressable onPress={restartChat} style={s.endedStartBtn}>
                  <RotateCcw size={13} color="#fff" />
                  <Text style={s.endedStartText}>Start new chat</Text>
                </Pressable>
              </View>
            )}

            {typing && (
              <View style={[mb.row, mb.rowThem]}>
                <View style={mb.avatar}><Text style={mb.avatarText}>H</Text></View>
                <View style={[mb.bubble, mb.bubbleThem, { flexDirection: 'row', gap: 5, paddingVertical: 14 }]}>
                  <TypingDot delay={0} /><TypingDot delay={150} /><TypingDot delay={300} />
                </View>
              </View>
            )}
          </>
        }
      />

      {/* Structured answer controls (choice chips / multichoice / number unit picker).
          TextControl and PhoneControl are intentionally excluded here — the
          PersistentChatBar below handles those input types directly. */}
      {/* Camera / Gallery / PDF, just above the message box. */}
      {!hideOwnChrome && <AttachBar onAttach={addAttachment} disabled={sending} />}

      {hideOwnChrome ? (
        // Inside the group: render the rich pickers inline (chips for choices,
        // Places autocomplete for city/locality). Remaining typed slots are
        // answered via the group's own input box, with tappable suggestions.
        showAnswerBar && activeTemplate && (
          RICH_CONTROL_TYPES.includes(activeTemplate.inputType || '') ? (
            <AnswerControl template={activeTemplate} disabled={sending} onSubmit={submit} cityGeo={cityGeo} />
          ) : (
            <SuggestionChips
              template={activeTemplate}
              disabled={sending || typing}
              onSubmit={submit}
              phonePrefill={user?.phone}
            />
          )
        )
      ) : (
        <>
          {showAnswerBar && activeTemplate &&
            !['text', 'phone'].includes(activeTemplate.inputType || '') && (
            <AnswerControl template={activeTemplate} disabled={sending} onSubmit={submit} cityGeo={cityGeo} />
          )}

          {/* Tappable reference answers for the remaining typed slots. */}
          {showAnswerBar && activeTemplate &&
            ['text', 'phone'].includes(activeTemplate.inputType || '') && (
            <SuggestionChips
              template={activeTemplate}
              disabled={sending || typing}
              onSubmit={submit}
              phonePrefill={user?.phone}
            />
          )}

          {/* ── Persistent chat input bar — only shown when AnswerControl is NOT visible,
              i.e. for text/phone slots, completed flow, or no active slot.
              This prevents two input fields appearing simultaneously. ── */}
          {!(showAnswerBar && activeTemplate &&
             !['text', 'phone'].includes(activeTemplate.inputType || '')) && (
            <PersistentChatBar
              activeTemplate={activeTemplate}
              flowState={flowState}
              disabled={sending || typing}
              onSubmitSlot={submit}
              onNewLead={newLead}
            />
          )}
        </>
      )}

    </KeyboardAvoidingView>
  );
}

// ── Suggestion chips (reference answers, tap to send) ──
// Purely a shortcut: submits the same value the user could type. Rendered only
// for slots that require typing, and only when suggestions exist for that slot.
function SuggestionChips({ template, disabled, onSubmit, phonePrefill }: {
  template: Template | undefined;
  disabled?: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
  phonePrefill?: string;
}) {
  const items = buildSuggestions(template, phonePrefill);
  if (!template || items.length === 0) return null;
  const slotId = template.slotId || '';

  return (
    <View style={sg.wrap}>
      <Text style={sg.label}>Suggestions — tap to send</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={sg.row}
        keyboardShouldPersistTaps="handled"
      >
        {items.map((it) => (
          <Pressable
            key={it.label}
            disabled={disabled}
            onPress={() => onSubmit(slotId, it.value, it.label)}
            style={[sg.chip, disabled && sg.chipDim]}
          >
            <Text style={sg.chipText}>{it.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const sg = StyleSheet.create({
  wrap: { paddingTop: 8, paddingBottom: 2, backgroundColor: colors.cream },
  label: { fontSize: 9.5, fontWeight: '800', color: colors.muted, letterSpacing: 0.4, paddingHorizontal: 12, marginBottom: 6, textTransform: 'uppercase' },
  row: { paddingHorizontal: 12, gap: 8, alignItems: 'center' },
  chip: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55`, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8 },
  chipDim: { opacity: 0.5 },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.brand },
});

// ── Typing dot ──
function TypingDot({ delay }: { delay: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    // `delay` was previously passed to a setTimeout with an empty body, so it did
    // nothing and all three dots blinked in unison. Offsetting the interval start
    // is what actually staggers them.
    let interval: ReturnType<typeof setInterval> | null = null;
    const start = setTimeout(() => {
      setOn(true);
      interval = setInterval(() => setOn(o => !o), 500);
    }, delay);
    return () => {
      clearTimeout(start);
      if (interval) clearInterval(interval);
    };
  }, [delay]);
  return <View style={[mb.dot, { opacity: on ? 1 : 0.3 }]} />;
}

// ═══════════ PERSISTENT CHAT INPUT BAR ═══════════
// Always visible at the bottom. Routes the user's text to the correct backend
// call depending on the current flow state / active template.
function PersistentChatBar({
  activeTemplate, flowState, disabled, onSubmitSlot, onNewLead,
}: {
  activeTemplate: Template | undefined;
  flowState: any;
  disabled: boolean;
  onSubmitSlot: (slotId: string, value: any, display: string) => void;
  onNewLead: () => void;
}) {
  const [text, setText] = useState('');
  const inputRef = useRef<any>(null);

  const type      = activeTemplate?.inputType;
  const slotId    = activeTemplate?.slotId || '';
  const isCompleted = flowState?.status === 'completed';

  // Derive placeholder and send semantics based on current flow state
  const getPlaceholder = (): string => {
    if (!activeTemplate || isCompleted) return 'Nayi requirement ke liye type karein…';
    if (type === 'text')     return 'Type your answer…';
    if (type === 'location') return 'e.g. Manish Nagar, Nagpur';
    if (type === 'phone')    return '10-digit mobile number';
    if (type === 'number')   return 'Enter amount (e.g. 50)';
    if (type === 'choice' || type === 'multichoice') return 'Ya yahan type karein…';
    if (type === 'summary')  return 'Details confirm karein (upar button se)';
    if (type === 'results')  return 'Results dekh lijiye…';
    if (type === 'actions')  return 'Kya karna chahte hain? (upar choose karein)';
    return 'Type karein…';
  };

  // Whether the bar should be read-only / show a hint instead of accepting input
  const isLocked = !!type && ['summary', 'results', 'actions'].includes(type);

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed || isLocked) return;

    // No active template (flow completed or awaiting new lead) → start a new one
    if (!activeTemplate || isCompleted) {
      setText('');
      onNewLead();
      return;
    }

    // Route by slot input type
    if (type === 'phone') {
      const digits = trimmed.replace(/\D/g, '').slice(0, 10);
      if (digits.length < 10) return; // invalid length — keep text so user sees it
      setText('');
      onSubmitSlot(slotId, digits, digits);
      return;
    }

    if (type === 'number') {
      const num = trimmed.replace(/[^\d.]/g, '');
      if (!num) return;
      const units = activeTemplate.unit || [];
      // Submit as the object shape the backend expects (same as NumberControl)
      const value = units.length ? { value: num, unit: units[0] } : num;
      const display = units.length ? `${num} ${units[0]}` : num;
      setText('');
      onSubmitSlot(slotId, value, display);
      return;
    }

    // text / location / choice / multichoice → free-text answer
    setText('');
    onSubmitSlot(slotId, trimmed, trimmed);
  };

  return (
    <View style={pcb.wrap}>
      <View style={[pcb.row, isLocked && pcb.rowLocked]}>
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          placeholder={getPlaceholder()}
          placeholderTextColor={colors.muted}
          style={pcb.input}
          editable={!isLocked && !disabled}
          keyboardType={type === 'phone' ? 'phone-pad' : type === 'number' ? 'numeric' : 'default'}
          returnKeyType="send"
          onSubmitEditing={handleSend}
          blurOnSubmit={false}
          multiline={false}
        />
        {isLocked ? (
          <View style={pcb.lockIcon}><Text style={{ fontSize: 16 }}>🔒</Text></View>
        ) : (
          <Pressable
            onPress={handleSend}
            disabled={disabled || !text.trim()}
            style={[pcb.sendBtn, (disabled || !text.trim()) && pcb.sendBtnDim]}
          >
            {disabled ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Send size={18} color="#fff" />
            )}
          </Pressable>
        )}
      </View>
      {/* Context hint line */}
      {isLocked && (
        <Text style={pcb.hint}>
          {type === 'summary'  ? '⬆ Upar "Confirm & Find Matches" tap karein' :
           type === 'results'  ? '⬆ Results dekh lijiye, phir aage choose karein' :
                                 '⬆ Upar se apna next step choose karein'}
        </Text>
      )}
      {(!activeTemplate || isCompleted) && !isLocked && (
        <Text style={pcb.hint}>💡 Kuch bhi type karein — nayi requirement shuru hogi</Text>
      )}
    </View>
  );
}

// ═══════════ ANSWER CONTROL ═══════════
function AnswerControl({ template, disabled, onSubmit, cityGeo }: {
  template: Template; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
  // Coordinates of the city already chosen in this conversation — biases the
  // locality autocomplete so "Civil Lines" resolves in the right city.
  cityGeo?: { lat: number; lng: number } | null;
}) {
  const slotId = template.slotId || '';
  const type = template.inputType;

  if (type === 'choice') return <ChoiceControl template={template} disabled={disabled} onSubmit={onSubmit} />;
  if (type === 'multichoice') return <MultiChoiceControl template={template} disabled={disabled} onSubmit={onSubmit} />;
  if (type === 'number') return <NumberControl slotId={slotId} units={template.unit || []} skippable={!!template.skippable} disabled={disabled} onSubmit={onSubmit} />;
  if (type === 'phone') return <PhoneControl slotId={slotId} prefill={template.prefill} disabled={disabled} onSubmit={onSubmit} />;
  // City + locality use the Places autocomplete control.
  if (type === 'city') return <PlaceControl slotId={slotId} kind="city" skippable={!!template.skippable} disabled={disabled} onSubmit={onSubmit} />;
  if (type === 'location') return <PlaceControl slotId={slotId} kind="area" cityGeo={cityGeo} skippable={!!template.skippable} disabled={disabled} onSubmit={onSubmit} />;
  return <TextControl slotId={slotId} inputType={type} allowCustom={!!template.allowCustom} skippable={!!template.skippable} disabled={disabled} onSubmit={onSubmit} />;
}

function SkipBtn({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={ac.skipBtn}>
      <Text style={ac.skipText}>Skip</Text>
    </Pressable>
  );
}

// choice: intent = big cards, else = chips. Supports allowCustom via a text field.
function ChoiceControl({ template, disabled, onSubmit }: {
  template: Template; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const slotId = template.slotId || '';
  const allOptions: Option[] = Array.isArray(template.options) ? template.options : [];
  const isIntent = slotId === 'intent';
  const [custom, setCustom] = useState('');
  const [otherOpen, setOtherOpen] = useState(false);

  // The backend may already include an "Other" option in its list. Pull it out so
  // it renders as ONE chip that opens the text box — previously the list chip and
  // a separate client-added chip both showed, with different behaviour.
  const backendOther = allOptions.find((o) => String(o.value).toLowerCase() === OTHER_VALUE);
  const options = allOptions.filter((o) => o !== backendOther);

  // Offer "Other" only when it can actually be accepted. Showing it on a fixed
  // enum slot was what trapped users in an endless re-ask loop.
  const allowOther = !isIntent && (!!backendOther || !!template.allowOther || !!template.allowCustom);

  const submitCustom = () => {
    const text = custom.trim();
    if (!text) return;
    if (backendOther || template.allowOther) {
      // Keep the canonical 'other' value AND the typed words.
      onSubmit(slotId, { value: backendOther?.value ?? OTHER_VALUE, otherText: text }, text);
    } else {
      onSubmit(slotId, text, text);
    }
    setCustom('');
    setOtherOpen(false);
  };

  return (
    <View style={ac.bar}>
      {/* Intent slot: exactly three simple chips — Buy / Sell / Rent.
          Shown in a fixed order and with fixed one-word labels regardless of the
          wording the backend sends, so this first step stays unambiguous. */}
      {isIntent ? (
        <View style={ac.intentRow}>
          {INTENT_ORDER
            .filter((v) => options.some((o) => o.value === v))
            .map((v) => (
              <Pressable
                key={v}
                disabled={disabled}
                onPress={() => onSubmit(slotId, v, INTENT_LABEL[v])}
                style={ac.intentChip}
              >
                <Text style={ac.intentChipIcon}>{INTENT_ICON[v] || '•'}</Text>
                <Text style={ac.intentChipLabel} numberOfLines={1}>{INTENT_LABEL[v]}</Text>
              </Pressable>
            ))}
        </View>
      ) : (
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 200 }} contentContainerStyle={ac.chipsWrap}>
        {options.map((opt) => {
          const label = opt.label?.hi || opt.label?.en || String(opt.value);
          return (
            <Pressable key={opt.value} disabled={disabled} onPress={() => onSubmit(slotId, opt.value, label)} style={ac.chip}>
              <Text style={ac.chipText}>{label}</Text>
            </Pressable>
          );
        })}

        {/* Single "Other" chip — reveals a free-text box below. */}
        {allowOther && (
          <Pressable disabled={disabled} onPress={() => setOtherOpen(o => !o)} style={[ac.chip, otherOpen && ac.chipOn]}>
            <Text style={[ac.chipText, otherOpen && ac.chipTextOn]}>
              {backendOther ? (backendOther.label?.en || 'Other') : 'Other'}
            </Text>
          </Pressable>
        )}
      </ScrollView>
      )}

      {allowOther && otherOpen && (
        <View style={ac.customRow}>
          <TextInput
            value={custom} onChangeText={setCustom} autoFocus
            placeholder="Type your answer…" placeholderTextColor={colors.muted}
            style={ac.input}
            onSubmitEditing={submitCustom}
            returnKeyType="send"
          />
          <SendBtn disabled={disabled || !custom.trim()} onPress={submitCustom} />
        </View>
      )}

      {template.skippable && <SkipBtn disabled={disabled} onPress={() => onSubmit(slotId, SKIP_VALUE, 'Skipped')} />}
    </View>
  );
}

function MultiChoiceControl({ template, disabled, onSubmit }: {
  template: Template; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const slotId = template.slotId || '';
  const options: Option[] = Array.isArray(template.options) ? template.options : [];
  const [selected, setSelected] = useState<string[]>([]);
  const [custom, setCustom] = useState('');

  const toggle = (v: string) => setSelected(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]);
  const addCustom = () => { const v = custom.trim(); if (v && !selected.includes(v)) setSelected(prev => [...prev, v]); setCustom(''); };
  const send = () => { if (selected.length) onSubmit(slotId, selected, selected.join(', ')); };

  return (
    <View style={ac.bar}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 180 }} contentContainerStyle={ac.chipsWrap}>
        {options.map((opt) => {
          const label = opt.label?.hi || opt.label?.en || String(opt.value);
          const on = selected.includes(opt.value);
          return (
            <Pressable key={opt.value} disabled={disabled} onPress={() => toggle(opt.value)} style={[ac.chip, on && ac.chipOn]}>
              <Text style={[ac.chipText, on && ac.chipTextOn]}>{label}</Text>
            </Pressable>
          );
        })}
        {selected.filter(v => !options.some(o => o.value === v)).map(v => (
          <Pressable key={v} disabled={disabled} onPress={() => toggle(v)} style={[ac.chip, ac.chipOn]}>
            <Text style={[ac.chipText, ac.chipTextOn]}>{v}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {template.allowCustom && (
        <View style={ac.customRow}>
          <TextInput value={custom} onChangeText={setCustom} placeholder="Add another…" placeholderTextColor={colors.muted} style={ac.input} onSubmitEditing={addCustom} />
          <Pressable onPress={addCustom} disabled={disabled || !custom.trim()} style={[ac.addBtn, (!custom.trim()) && { opacity: 0.4 }]}><Plus size={18} color="#fff" /></Pressable>
        </View>
      )}

      <View style={ac.mcActions}>
        {template.skippable && <SkipBtn disabled={disabled} onPress={() => onSubmit(slotId, SKIP_VALUE, 'Skipped')} />}
        <Pressable onPress={send} disabled={disabled || !selected.length} style={[ac.doneBtn, (!selected.length) && { opacity: 0.4 }]}>
          <Check size={15} color="#fff" />
          <Text style={ac.doneText}>Done{selected.length ? ` (${selected.length})` : ''}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function NumberControl({ slotId, units, skippable, disabled, onSubmit }: {
  slotId: string; units: string[]; skippable: boolean; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const [val, setVal] = useState('');
  const [unit, setUnit] = useState(units[0] || '');
  const send = () => {
    if (!val.trim()) return;
    const value = units.length ? { value: val.trim(), unit } : val.trim();
    const display = units.length ? `${val.trim()} ${unit}` : val.trim();
    onSubmit(slotId, value, display);
    setVal('');
  };
  return (
    <View style={ac.bar}>
      <View style={ac.inputRow}>
        <View style={ac.inputWrap}>
          <TextInput
            value={val} onChangeText={setVal}
            keyboardType="numeric" placeholder="Enter amount" placeholderTextColor={colors.muted}
            style={ac.input} onSubmitEditing={send}
          />
          {units.length > 0 && (
            <View style={ac.unitRow}>
              {units.map(u => (
                <Pressable key={u} onPress={() => setUnit(u)} style={[ac.unitBtn, unit === u && ac.unitBtnOn]}>
                  <Text style={[ac.unitText, unit === u && ac.unitTextOn]}>{u}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
        <SendBtn disabled={disabled || !val.trim()} onPress={send} />
      </View>
      {skippable && <SkipBtn disabled={disabled} onPress={() => onSubmit(slotId, SKIP_VALUE, 'Skipped')} />}
    </View>
  );
}

function PhoneControl({ slotId, prefill, disabled, onSubmit }: {
  slotId: string; prefill?: string; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const [val, setVal] = useState(prefill || '');
  const send = () => { if (val.trim().length >= 10) onSubmit(slotId, val.trim(), val.trim()); };
  return (
    <View style={ac.bar}>
      <View style={ac.inputRow}>
        <View style={ac.inputWrap}>
          <Text style={ac.prefix}>+91</Text>
          <TextInput
            value={val} onChangeText={(t) => setVal(t.replace(/\D/g, '').slice(0, 10))}
            keyboardType="phone-pad" maxLength={10} placeholder="10-digit mobile" placeholderTextColor={colors.muted}
            style={[ac.input, { paddingLeft: 4 }]} onSubmitEditing={send}
          />
        </View>
        <SendBtn disabled={disabled || val.trim().length < 10} onPress={send} />
      </View>
      {prefill ? <Text style={ac.hint}>Aapke profile ka number bhara hai — badal sakte hain.</Text> : null}
    </View>
  );
}

function TextControl({ slotId, inputType, allowCustom, skippable, disabled, onSubmit }: {
  slotId: string; inputType?: string; allowCustom: boolean; skippable: boolean; disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const [val, setVal] = useState('');
  const isLocation = inputType === 'location';
  const send = () => { if (val.trim()) { onSubmit(slotId, val.trim(), val.trim()); setVal(''); } };
  return (
    <View style={ac.bar}>
      <View style={ac.inputRow}>
        <View style={ac.inputWrap}>
          {isLocation && <MapPin size={16} color={colors.brand} style={{ marginRight: 6 }} />}
          <TextInput
            value={val} onChangeText={setVal}
            placeholder={isLocation ? 'e.g. Manish Nagar' : 'Type your answer'} placeholderTextColor={colors.muted}
            style={ac.input} onSubmitEditing={send}
          />
        </View>
        <SendBtn disabled={disabled || !val.trim()} onPress={send} />
      </View>
      {skippable && <SkipBtn disabled={disabled} onPress={() => onSubmit(slotId, SKIP_VALUE, 'Skipped')} />}
    </View>
  );
}

// ═══════════ PLACE CONTROL (city / locality autocomplete) ═══════════
// Type-ahead backed by Google Places (via our backend proxy). Picking a
// suggestion resolves the full address + coordinates and submits that whole
// object, so the lead stores a verified location instead of raw text.
// Free typing still works — if the user just hits send we submit plain text.
function PlaceControl({ slotId, kind, cityGeo, skippable, disabled, onSubmit }: {
  slotId: string;
  kind: 'city' | 'area';
  // Coordinates of the already-chosen city, used to bias locality results.
  cityGeo?: { lat: number; lng: number } | null;
  skippable: boolean;
  disabled: boolean;
  onSubmit: (slotId: string, value: any, display: string) => void;
}) {
  const [val, setVal] = useState('');
  const [preds, setPreds] = useState<PlacePrediction[]>([]);
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);
  // True once a lookup has finished for the current text. Lets us tell "still
  // typing" apart from "searched and genuinely found nothing".
  const [searched, setSearched] = useState(false);
  // One session token per lookup session keeps Google's billing to one session
  // instead of charging every keystroke separately.
  const sessionRef = useRef<string>(`s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
  const seqRef = useRef(0);

  // Debounced lookup — 300ms after typing stops.
  useEffect(() => {
    const q = val.trim();
    if (q.length < 2) { setPreds([]); setSearched(false); return; }
    const mySeq = ++seqRef.current;
    setBusy(true);
    const t = setTimeout(async () => {
      let list: PlacePrediction[] = [];
      try {
        list = await placesApi.autocomplete({
          input: q,
          kind,
          lat: kind === 'area' ? cityGeo?.lat ?? null : null,
          lng: kind === 'area' ? cityGeo?.lng ?? null : null,
          sessionToken: sessionRef.current,
        });
      } catch {
        list = []; // proxy unavailable / no API key — free typing still works
      }
      // Ignore results from a stale keystroke.
      if (mySeq === seqRef.current) { setPreds(list); setBusy(false); setSearched(true); }
    }, 300);
    return () => clearTimeout(t);
  }, [val, kind, cityGeo?.lat, cityGeo?.lng]);

  const pick = async (p: PlacePrediction) => {
    setResolving(true);
    try {
      const d = await placesApi.details(p.placeId, sessionRef.current);
      // Display: the locality/city name. Value: the full structured place.
      const display = p.mainText || d?.name || p.text;
      if (d) {
        onSubmit(slotId, {
          text: kind === 'city' ? (d.city || d.name || p.mainText) : (d.locality || d.name || p.mainText),
          placeId: d.placeId,
          formattedAddress: d.formattedAddress,
          latitude: d.latitude,
          longitude: d.longitude,
          city: d.city,
          state: d.state,
          postalCode: d.postalCode,
        }, display);
      } else {
        // Details lookup failed — still accept the chosen text.
        onSubmit(slotId, display, display);
      }
      setVal(''); setPreds([]); setSearched(false);
      // Session is consumed once details are fetched; start a fresh one.
      sessionRef.current = `s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    } finally {
      setResolving(false);
    }
  };

  const sendRaw = () => {
    const t = val.trim();
    if (!t) return;
    onSubmit(slotId, t, t);
    setVal(''); setPreds([]); setSearched(false);
  };

  // Tapping a quick city chip answers straight away — no lookup needed. The city
  // question is meant to be typed/tapped, not forced through autocomplete.
  const sendCity = (name: string) => onSubmit(slotId, name, name);

  const noMatches = searched && !busy && preds.length === 0 && val.trim().length >= 2;

  return (
    <View style={ac.bar}>
      {/* Suggestions — tap to pick. Rendered above the input, newest query first. */}
      {preds.length > 0 && (
        <ScrollView style={pc.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {preds.map((p) => (
            <Pressable key={p.placeId} style={pc.item} disabled={resolving} onPress={() => pick(p)}>
              <MapPin size={14} color={colors.brand} />
              <View style={{ flex: 1 }}>
                <Text style={pc.itemMain} numberOfLines={1}>{p.mainText}</Text>
                {!!p.secondaryText && <Text style={pc.itemSub} numberOfLines={1}>{p.secondaryText}</Text>}
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* City: quick-pick chips shown before typing starts. The city is meant to
          be typed or tapped — suggestions are a shortcut, not a requirement. */}
      {kind === 'city' && !val.trim() && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={pc.chipRow}
        >
          {(TEXT_SUGGESTIONS.city || []).map((c) => (
            <Pressable key={c} disabled={disabled} onPress={() => sendCity(c)} style={ac.chip}>
              <Text style={ac.chipText}>{c}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      <View style={ac.inputRow}>
        <View style={ac.inputWrap}>
          <MapPin size={16} color={colors.brand} style={{ marginRight: 6 }} />
          <TextInput
            value={val}
            onChangeText={setVal}
            placeholder={kind === 'city' ? 'Type a city, e.g. Nagpur' : 'Search area / locality…'}
            placeholderTextColor={colors.muted}
            style={ac.input}
            onSubmitEditing={sendRaw}
            autoCorrect={false}
            returnKeyType="send"
          />
          {(busy || resolving) && <ActivityIndicator size="small" color={colors.brand} />}
        </View>
        <SendBtn disabled={disabled || !val.trim() || resolving} onPress={sendRaw} />
      </View>

      {/* Nothing came back (no match, or the Places proxy is unavailable). Say so
          rather than leaving the user staring at an empty list. */}
      {noMatches && (
        <Text style={pc.note}>
          {kind === 'city'
            ? 'No suggestions — tap send to use what you typed.'
            : 'No map suggestions found. Tap send to use this locality as typed.'}
        </Text>
      )}

      {skippable && <SkipBtn disabled={disabled} onPress={() => onSubmit(slotId, SKIP_VALUE, 'Skipped')} />}
    </View>
  );
}

const pc = StyleSheet.create({
  list: { maxHeight: 190, marginBottom: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.line },
  itemMain: { fontSize: 13, fontWeight: '700', color: colors.ink },
  itemSub: { fontSize: 10.5, color: colors.muted2, marginTop: 1 },
  chipRow: { gap: 8, paddingBottom: 8, paddingRight: 4 },
  note: { fontSize: 10.5, color: colors.muted2, marginTop: 6, paddingHorizontal: 2 },
});

function SendBtn({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[ac.sendBtn, disabled && { opacity: 0.4 }]}>
      <Send size={18} color="#fff" />
    </Pressable>
  );
}

// ── Camera / Gallery / PDF attach bar (above the message box) ──
function AttachBar({ onAttach, disabled }: {
  onAttach: (a: { kind: 'image' | 'pdf'; uri: string; name: string }) => void;
  disabled?: boolean;
}) {
  const toast = useToast();
  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { toast.show('Camera permission needed', 'error'); return; }
    const r = await ImagePicker.launchCameraAsync({ quality: 0.7 });
    if (!r.canceled && r.assets?.[0]) onAttach({ kind: 'image', uri: r.assets[0].uri, name: r.assets[0].fileName || 'Photo' });
  };
  const fromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast.show('Photos permission needed', 'error'); return; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (!r.canceled && r.assets?.[0]) onAttach({ kind: 'image', uri: r.assets[0].uri, name: r.assets[0].fileName || 'Photo' });
  };
  const fromPdf = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    if (!r.canceled && r.assets?.[0]) onAttach({ kind: 'pdf', uri: r.assets[0].uri, name: r.assets[0].name || 'Document.pdf' });
  };
  const Item = ({ label, Icon, onPress }: { label: string; Icon: any; onPress: () => void }) => (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [att.item, (pressed || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button" accessibilityLabel={label}>
      <Icon size={16} color={colors.brand} />
      <Text style={att.label}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={att.bar}>
      <Item label="Camera" Icon={Camera} onPress={fromCamera} />
      <Item label="Gallery" Icon={ImageIcon} onPress={fromGallery} />
      <Item label="PDF" Icon={FileText} onPress={fromPdf} />
    </View>
  );
}

const att = StyleSheet.create({
  bar: { flexDirection: 'row', gap: 18, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 2, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line },
  item: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 },
  label: { fontSize: 12.5, fontWeight: '700', color: colors.brand },
  img: { width: 200, height: 150, borderRadius: 12, backgroundColor: colors.line },
  pdfRow: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 220 },
});

// ── Plain text bubble ──
// Memoised because it is the overwhelming majority of the transcript. Previously
// every bubble was rebuilt on each parent render, and with the transcript in a
// ScrollView none of them could unmount either — so a long conversation re-laid
// out entirely on every keystroke.
const TextBubble = React.memo(function TextBubble({ msg }: { msg: Msg }) {
  const isSystem = msg.messageType === 'system';
  return (
    <View style={[mb.row, isSystem ? mb.rowThem : mb.rowMe]}>
      {/* Warm-port: the assistant avatar used to be a 🤖 emoji; the reference
          shows a brand-orange 'H' chip (HomeInTown), matching ChatEmbedded. */}
      {isSystem && <View style={mb.avatar}><Text style={mb.avatarText}>H</Text></View>}
      <View style={[mb.bubble, isSystem ? mb.bubbleThem : mb.bubbleMe]}>
        {msg.attachment?.kind === 'image' ? (
          <Image source={{ uri: msg.attachment.uri }} style={att.img} resizeMode="cover" />
        ) : msg.attachment?.kind === 'pdf' ? (
          <Pressable onPress={() => Linking.openURL(msg.attachment!.uri).catch(() => {})} style={att.pdfRow} accessibilityRole="button" accessibilityLabel={`Open ${msg.attachment.name}`}>
            <FileText size={18} color="#fff" />
            <Text style={[mb.text, mb.textMe, { flexShrink: 1 }]} numberOfLines={2}>{msg.attachment.name}</Text>
          </Pressable>
        ) : (
          <Text style={[mb.text, isSystem ? mb.textThem : mb.textMe]}>{msg.content}</Text>
        )}
        {/* Own (user) messages get a CheckCheck "sent" tick beside the time,
            per the reference. System (assistant) messages keep time only. */}
        <View style={mb.metaRow}>
          <Text style={[mb.time, isSystem ? mb.timeThem : mb.timeMe]}>{fmtTime(msg.createdAt)}</Text>
          {!isSystem && <CheckCheck size={13} color="rgba(255,255,255,0.85)" />}
        </View>
      </View>
    </View>
  );
});

// ═══════════ SUMMARY BUBBLE ═══════════
const SummaryBubble = React.memo(function SummaryBubble({ msg, onEdit, onConfirm, sending }: {
  msg: Msg; onEdit: (slotId: string) => void; onConfirm: () => void; sending: boolean;
}) {
  const values: { slotId: string; label: string; display: string }[] = msg.template?.options?.values || [];
  return (
    <View style={[mb.row, mb.rowThem]}>
      <View style={mb.avatar}><Text style={mb.avatarText}>H</Text></View>
      <View style={sm.card}>
        <View style={sm.head}>
          <CheckCircle2 size={18} color="#fff" />
          <View>
            <Text style={sm.headTitle}>Confirm your details</Text>
            <Text style={sm.headSub}>Review karke matches paayein</Text>
          </View>
        </View>
        <View>
          {values.map((v) => (
            <View key={v.slotId} style={sm.valueRow}>
              <View style={{ flex: 1 }}>
                <Text style={sm.valueLabel}>{v.label}</Text>
                <Text style={sm.valueDisplay}>{v.display}</Text>
              </View>
              <Pressable onPress={() => onEdit(v.slotId)} style={sm.editBtn}>
                <Pencil size={13} color={colors.brand} />
                <Text style={sm.editText}>Edit</Text>
              </Pressable>
            </View>
          ))}
        </View>
        <Pressable onPress={onConfirm} disabled={sending} style={[sm.confirmBtn, sending && { opacity: 0.6 }]}>
          {sending ? <ActivityIndicator color="#fff" size="small" /> : (
            <>
              <Text style={sm.confirmText}>Confirm & Find Matches</Text>
              <ArrowRight size={16} color="#fff" />
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
});

// ═══════════ RESULTS BUBBLE ═══════════
// The server has always sent the rich fields below; the type only declared six of
// them, so the card had nothing to render but a name and a location.
export type MatchCard = {
  projectId: string;
  projectName: string;
  city?: string;
  location?: string;
  score: number;
  slug?: string;
  coverImageUrl?: string;
  startingPrice?: number;
  bhkOptions?: string[];
  /** Set for plot matches so the spec line shows plot size, not BHK. */
  projectType?: string;
  propertyType?: string;
  plotSizeRange?: string;
  projectStatus?: string;
  builderName?: string;
  builderCompany?: string;
  isVerifiedBuilder?: boolean;
  whatsappNumber?: string;
  callNumber?: string;
};

// A property posted through the AI "sell" conversation. These live as leads, not
// as published Projects, so they carry no projectId and can't be opened as a
// project page — but they ARE real supply and must be shown.
export type InventoryMatchCard = {
  leadId: string;
  projectName: string;
  city?: string;
  location?: string;
  score: number;
  startingPrice?: number;
  bhkOptions?: string[];
  area?: number | null;
  areaUnit?: string | null;
  builderName?: string;
  postedByRole?: string;
};

/** How many project matches show before "View all". */
const MATCH_PREVIEW_COUNT = 3;

/**
 * One project-match row: thumbnail (or a Building2 fallback), "Name - Locality"
 * with a % score pill, the spec line, the builder line, a full-width brand
 * Join Group and a WhatsApp button that only appears when a number was actually
 * published.
 *
 * Extracted verbatim out of ResultsBubble's `shownMatches.map` so the Matching
 * sheet in GroupChatEmbedded can render THIS card. That sheet used to draw its
 * own lookalike (a local `mts` card) which had drifted away from this one — no
 * cover image, no score pill, no Join Group — and was fed fabricated rows. There
 * must be exactly one match card in the app. Pure extraction: the markup and the
 * `rs` styles are byte-identical, so the AI Assist chat looks the same.
 */

export const MatchResultCard = React.memo(function MatchResultCard({ match: m, onJoinGroup, isJoined, green = false }: {
  match: MatchCard;
  onJoinGroup?: (projectId: string) => void;
  isJoined?: boolean;
  // Green PhotoCard variant (My Group "Your Matches" sheet). The AI chat bubble
  // keeps the compact row. The label stays "Join Group" / "View Group": the
  // button creates a deal room, it is not a chat.
  green?: boolean;
}) {
  const spec = [
    isPlotData(m) ? plotSizeLabel(m) : (m.bhkOptions || []).filter(Boolean).join('/'),
    m.projectStatus,
    m.startingPrice ? fmtPrice(m.startingPrice) : '',
  ].filter(Boolean).join(' · ');
  // "Skyline - Besa": the locality belongs with the name, so the row reads
  // as one identity instead of a name plus a separate pin line.
  const where = m.location || m.city || '';
  const title = where ? `${m.projectName || 'Project'} - ${where}` : (m.projectName || 'Project');
  const phone = String(m.whatsappNumber || m.callNumber || '').replace(/[^0-9]/g, '');

  if (green) {
    // Same reference photo card as the rest of the app; the score is in the tag.
    // Our spec chip keeps plot size for plot matches (incoming showed BHK only).
    return (
      <PhotoCard
        image={m.coverImageUrl || null}
        seed={m.projectId}
        tag={`HOME IN TOWN · ${Math.round(m.score)}% MATCH`}
        price={m.startingPrice ? fmtPrice(m.startingPrice) : undefined}
        chips={[isPlotData(m) ? plotSizeLabel(m) : (m.bhkOptions || []).filter(Boolean).join('/'), m.projectStatus || '']}
        title={m.projectName || 'Project'}
        location={where || undefined}
        imageHeight={170}
        plotImage={m.slug ? {
          slug: m.slug, projectId: m.projectId, name: m.projectName,
          propertyType: m.propertyType, projectType: m.projectType,
        } : undefined}
        style={{ marginBottom: 12 }}
        onPress={() => onJoinGroup?.(m.projectId)}
        footer={
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
              <Text style={[rs.matchBuilder, { flexShrink: 1 }]} numberOfLines={1}>{m.builderCompany || m.builderName || ''}</Text>
              {m.isVerifiedBuilder && <BadgeCheck size={13} color={colors.verifiedBlue} />}
            </View>
            <View style={rs.gAction}>
              <UsersIcon size={14} color={colors.brand} />
              <Text style={rs.gActionText}>{isJoined ? 'View Group' : 'Join Group'}</Text>
            </View>
          </View>
        }
      />
    );
  }

  return (
    <View style={rs.matchCard}>
      <View style={rs.matchTop}>
        {m.coverImageUrl ? (
          <Image source={{ uri: m.coverImageUrl }} style={rs.thumb} resizeMode="cover" />
        ) : (
          <View style={[rs.thumb, rs.thumbFallback]}>
            <Building2 size={18} color={colors.brand} />
          </View>
        )}

        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={rs.titleRow}>
            <Text style={rs.matchName} numberOfLines={1}>{title}</Text>
            <View style={rs.scorePill}>
              <Text style={rs.scorePillText}>{Math.round(m.score)}% Match</Text>
            </View>
          </View>
          {!!spec && <Text style={rs.matchSpec} numberOfLines={1}>{spec}</Text>}
          {!!(m.builderCompany || m.builderName) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[rs.matchBuilder, { flexShrink: 1 }]} numberOfLines={1}>{m.builderCompany || m.builderName}</Text>
              {m.isVerifiedBuilder && <BadgeCheck size={13} color={colors.verifiedBlue} />}
            </View>
          )}
        </View>
      </View>

      <View style={rs.actionRow}>
        <Pressable onPress={() => onJoinGroup?.(m.projectId)} style={[rs.actionBtn, isJoined ? rs.actionBtnSecondary : rs.actionBtnPrimary]}>
          <UsersIcon size={13} color={isJoined ? colors.brand : "#fff"} />
          <Text style={[rs.actionText, { color: isJoined ? colors.brand : '#fff' }]}>
            {isJoined ? 'View Group' : 'Join Group'}
          </Text>
        </Pressable>
        {/* Only offered when the builder actually published a number —
            a WhatsApp button that opens nothing is worse than no button. */}
        {!!phone && (
          <Pressable
            onPress={() => Linking.openURL(waUrl(phone)).catch(() => {})}
            style={[rs.actionBtn, rs.actionBtnWhatsapp]}
          >
            <MessageCircle size={13} color="#fff" />
            <Text style={[rs.actionText, { color: '#fff' }]}>WhatsApp</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const ResultsBubble = React.memo(function ResultsBubble({ msg, onViewProject, onViewInventoryMatch, onJoinProjectGroup }: {
  msg: Msg;
  onViewProject?: (projectId: string, projectName?: string) => void;
  onViewInventoryMatch?: (card: InventoryMatchCard) => void;
  onJoinProjectGroup?: (projectId: string) => void;
}) {
  const matches: MatchCard[] =
    msg.template?.options?.matches || [];
  const inventory: InventoryMatchCard[] =
    msg.template?.options?.inventoryMatches || [];
  const hasMatches = matches.length > 0 || inventory.length > 0;
  const totalCount = matches.length + inventory.length;

  // Backend PR #69 adds direction/matchCount/inventoryMatchCount to
  // template.options so we can branch the heading and card label correctly.
  // Falls back to computed lengths for older messages that pre-date the backend
  // change.
  const direction: string = msg.template?.options?.direction || '';
  const matchCount: number = msg.template?.options?.matchCount ?? matches.length;
  const inventoryMatchCount: number = msg.template?.options?.inventoryMatchCount ?? inventory.length;

  // Long match lists buried the conversation, so only the strongest few show
  // until the user asks for the rest.
  const [showAllMatches, setShowAllMatches] = useState(false);
  const shownMatches = showAllMatches ? matches : matches.slice(0, MATCH_PREVIEW_COUNT);

  // Previous behaviour: headTitle was always `${totalCount} Matches Found`, which
  // is wrong for a sell/rent post — the seller wants buyer leads, not other
  // projects to buy. Now we branch on direction so the label describes what was
  // actually found.
  const headTitle = (() => {
    if (!hasMatches) return 'Koi match nahi mila abhi — nayi leads aane par notify karenge';
    if (direction === 'sell' || direction === 'rent') {
      if (inventoryMatchCount > 0) return `Khareedne wale mile — ${inventoryMatchCount} buyer ${inventoryMatchCount === 1 ? 'lead' : 'leads'}`;
      return 'Koi match nahi mila abhi — nayi leads aane par notify karenge';
    }
    // buy direction: project matches
    return `${totalCount} ${totalCount === 1 ? 'Match' : 'Matches'} Found`;
  })();

  const headSub = (() => {
    if (direction === 'sell' || direction === 'rent') {
      return hasMatches ? 'Buyer leads from matching posts' : '';
    }
    return hasMatches ? 'Lead → Inventory auto-match' : (msg.content || '');
  })();

  return (
    <View style={[mb.row, mb.rowThem]}>
      <View style={mb.avatar}><Text style={mb.avatarText}>H</Text></View>
      <View style={{ flex: 1, gap: 8 }}>
        {/* Header states what happened and that it was automatic, rather than
            just counting rows. */}
        <View style={[rs.headCard, hasMatches && rs.headCardMatch]}>
          <View style={rs.headIcon}>
            <Text style={{ fontSize: 13 }}>{hasMatches ? '🔥' : '⏳'}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={rs.headTitle} numberOfLines={1}>
              {headTitle}
            </Text>
            <Text style={rs.headSub} numberOfLines={1}>
              {headSub}
            </Text>
          </View>
          {hasMatches && (
            <View style={rs.aiBadge}>
              <Text style={rs.aiBadgeText}>⚡ AI</Text>
            </View>
          )}
        </View>

        {shownMatches.map((m) => (
          <MatchResultCard key={m.projectId} match={m} onJoinGroup={onJoinProjectGroup} />
        ))}

        {/* Footer: what just happened, plus a way to see the rest when the list
            was trimmed. */}
        {hasMatches && (
          <View style={rs.footer}>
            <Text style={rs.footerText} numberOfLines={1}>
              Kisi ke paas lead, kisi ke paas inventory → auto
            </Text>
            {matches.length > MATCH_PREVIEW_COUNT && (
              <Pressable onPress={() => setShowAllMatches(v => !v)} hitSlop={6}>
                <Text style={rs.footerLink}>{showAllMatches ? 'Show less' : 'View all'}</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Sell direction: these are buyer leads (people wanting to buy), not
            other properties for sale. Buy direction: member-posted sell listings.
            The label and card body differ so the broker always knows which is which. */}
        {inventory.length > 0 && (
          <Text style={rs.sectionLabel}>
            {(direction === 'sell' || direction === 'rent')
              ? `Khareedne wale — ${inventory.length} buyer ${inventory.length === 1 ? 'lead' : 'leads'}`
              : `Also posted by members (${inventory.length})`}
          </Text>
        )}
        {inventory.map((m) => {
          // Sell/rent direction: these cards are buyer leads (people who want to buy).
          // Show lead name big, requirement compact, contact below.
          // Previously showed property type as title (wrong — that's what the SELLER has,
          // not meaningful for identifying the buyer lead).
          const isBuyerCard = direction === 'sell' || direction === 'rent';
          const reqParts = [
            m.projectName || '',
            m.location ? `📍 ${[m.location, m.city].filter(Boolean).join(', ')}` : '',
            m.startingPrice ? `💰 ${fmtPrice(m.startingPrice)}` : '',
            (() => { const a = cleanAreaText(m.area, m.areaUnit); return a ? `📐 ${a}` : ''; })(),
          ].filter(Boolean);

          return (
            <View key={m.leadId} style={[rs.cardCol, isBuyerCard ? rs.buyerLeadCard : rs.cardColLead]}>
              {isBuyerCard ? (
                // Compact buyer lead card: name big, requirement + contact below
                <View style={rs.buyerLeadInner}>
                  <View style={rs.buyerLeadTop}>
                    <View style={[rs.buyerLeadAvatar]}>
                      <UsersIcon size={16} color={colors.greenText} />
                    </View>
                    <View style={{ flex: 1 }}>
                      {/* Lead name — primary identifier */}
                      <Text style={rs.buyerLeadName} numberOfLines={1}>
                        {m.builderName || 'Buyer'}
                      </Text>
                      {/* Requirement summary */}
                      {reqParts.length > 0 && (
                        <Text style={rs.buyerLeadReq} numberOfLines={2}>
                          {reqParts.join('  ·  ')}
                        </Text>
                      )}
                    </View>
                    <View style={rs.buyerBadge}>
                      <Text style={rs.buyerBadgeText}>Buyer</Text>
                    </View>
                  </View>
                  {/* Contact buttons: phone + WhatsApp — only when phone is available */}
                  {!!(m as any).postedByPhone && (
                    <View style={rs.buyerLeadActions}>
                      <Pressable
                        style={rs.buyerLeadBtn}
                        onPress={() => {
                          const ph = ((m as any).postedByPhone as string).replace(/\D/g, '');
                          import('react-native').then(({ Linking }) => Linking.openURL(`tel:${ph}`));
                        }}
                      >
                        <Text style={rs.buyerLeadBtnText}>📞 Call</Text>
                      </Pressable>
                      <Pressable
                        style={[rs.buyerLeadBtn, rs.buyerLeadBtnWa]}
                        onPress={() => {
                          const ph = ((m as any).postedByPhone as string).replace(/\D/g, '');
                          const wa = ph.startsWith('91') ? ph : `91${ph}`;
                          import('react-native').then(({ Linking }) => Linking.openURL(`https://wa.me/${wa}`));
                        }}
                      >
                        <Text style={[rs.buyerLeadBtnText, { color: '#fff' }]}>💬 WhatsApp</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              ) : (
                // Buy direction: same as before — seller's inventory listing
                <View style={rs.cardTop}>
                  <View style={[rs.icon, { backgroundColor: colors.greenBg }]}>
                    <UsersIcon size={20} color={colors.greenText} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={rs.name} numberOfLines={1}>{m.projectName || 'Property'}</Text>
                    <Text style={rs.loc} numberOfLines={1}>
                      📍 {[m.location, m.city].filter(Boolean).join(', ') || '—'}
                    </Text>
                    <Text style={rs.loc} numberOfLines={1}>
                      {[
                        m.startingPrice ? `💰 ${fmtPrice(m.startingPrice)}` : '',
                        (() => { const a = cleanAreaText(m.area, m.areaUnit); return a ? `📐 ${a}` : ''; })(),
                        m.builderName ? `👤 ${m.builderName}` : '',
                      ].filter(Boolean).join('  ')}
                    </Text>
                  </View>
                  <ScoreRing score={m.score} />
                </View>
              )}

              {/* Buy direction only: member sell-listings have a project page to open */}
              {!isBuyerCard && (
                <View style={rs.actionRow}>
                  <Pressable onPress={() => onViewInventoryMatch?.(m)} style={[rs.actionBtn, rs.actionBtnGhost]}>
                    <Eye size={13} color={colors.brand} />
                    <Text style={[rs.actionText, { color: colors.brand }]}>View Details</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
});

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const color = clamped >= 75 ? colors.greenText : clamped >= 50 ? colors.brand : colors.slate;
  return (
    <View style={rs.ring}>
      <Text style={[rs.ringText, { color }]}>{clamped}%</Text>
    </View>
  );
}

// ═══════════ ACTIONS BUBBLE ═══════════
const ActionsBubble = React.memo(function ActionsBubble({ msg, onNewLead, onViewLeads, disabled }: {
  msg: Msg; onNewLead: () => void; onViewLeads?: () => void; disabled: boolean;
}) {
  const actions: { action: string; label: { en: string; hi: string }; icon?: string }[] = msg.template?.options?.actions || [];
  // Presentation override so the labels are correct even against a backend that
  // still sends the old wording ("Nayi requirement" / "Meri leads dekhein").
  const LABEL: Record<string, string> = {
    new_lead: 'New post',
    view_leads: 'Matching project',
  };
  const handle = (action: string) => {
    if (action === 'new_lead') onNewLead();
    else if (action === 'view_leads') onViewLeads?.();
  };
  return (
    <View style={[mb.row, mb.rowThem]}>
      <View style={mb.avatar}><Text style={mb.avatarText}>H</Text></View>
      <View style={ab.card}>
        {msg.content ? <Text style={ab.text}>{msg.content}</Text> : null}
        <View style={ab.actions}>
          {actions.map((a) => {
            const primary = a.action === 'new_lead';
            return (
              <Pressable key={a.action} disabled={disabled} onPress={() => handle(a.action)} style={[ab.btn, primary ? ab.btnPrimary : ab.btnGhost]}>
                {a.icon === 'plus' ? <Plus size={15} color={primary ? '#fff' : colors.brand} /> : <ListIcon size={15} color={primary ? '#fff' : colors.brand} />}
                <Text style={[ab.btnText, { color: primary ? '#fff' : colors.brand }]}>
                  {LABEL[a.action] || a.label?.hi || a.label?.en}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

// ═══════════ Styles ═══════════
const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream },
  botBubble: { width: 60, height: 60, borderRadius: 18, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  loadingText: { marginTop: 10, fontSize: 12, color: colors.muted2 },
  endedNote: { alignItems: 'center', gap: 10, paddingVertical: 20 },
  endedNoteText: { fontSize: 12, color: colors.muted2, textAlign: 'center' },
  endedStartBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.brand, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 14 },
  endedStartText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  progressWrap: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progressLabel: { fontSize: 9, fontWeight: '800', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  progressPct: { fontSize: 10, fontWeight: '800', color: colors.brand },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: colors.brand },
});

const mb = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  rowMe: { justifyContent: 'flex-end' },
  rowThem: { justifyContent: 'flex-start' },
  // Warm-port: was a 24px brandTint circle holding a 🤖 emoji. The reference
  // uses a solid brand-orange chip with a white 'H', so the avatar is now a
  // filled circle and the glyph comes from avatarText (no emoji font).
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  bubble: { maxWidth: '80%', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, gap: 1 },
  bubbleMe: { backgroundColor: colors.brand, borderBottomRightRadius: 5 },
  bubbleThem: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 5 },
  text: { fontSize: 12.5, lineHeight: 17 },
  textMe: { color: '#fff' },
  textThem: { color: colors.ink },
  // Time + sent-tick sit on one right-aligned row under an own message.
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 },
  time: { fontSize: 8 },
  timeMe: { color: 'rgba(255,255,255,0.7)', textAlign: 'right' },
  timeThem: { color: colors.muted, textAlign: 'right' },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
});

const ac = StyleSheet.create({
  bar: { backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12, gap: 10 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 22, borderWidth: 1, borderColor: `${colors.brand}44`, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 12.5, fontWeight: '700', color: colors.brand },
  chipTextOn: { color: '#fff' },
  intentCard: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  intentIcon: { fontSize: 23 },
  intentLabel: { fontSize: 14, fontWeight: '800', color: colors.ink },
  intentSub: { fontSize: 10.5, color: colors.muted2, marginTop: 1 },
  // compact horizontal intent chips (used instead of intentCard for the slot === 'intent' row)
  intentRow: { flexDirection: 'row', gap: 8 },
  // Single-line label now (no sub-caption), so centre the icon + word.
  intentChip: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  intentChipIcon: { fontSize: 16 },
  intentChipLabel: { fontSize: 13, fontWeight: '800', color: colors.ink },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inputWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line, borderRadius: 22, paddingHorizontal: 14 },
  input: { flex: 1, paddingVertical: 10, fontSize: 13.5, color: colors.ink },
  prefix: { fontSize: 13.5, fontWeight: '700', color: colors.muted2, marginRight: 2 },
  unitRow: { flexDirection: 'row', gap: 4, marginLeft: 6 },
  unitBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14, backgroundColor: colors.line },
  unitBtnOn: { backgroundColor: colors.brand },
  unitText: { fontSize: 10.5, fontWeight: '800', color: colors.muted2 },
  unitTextOn: { color: '#fff' },
  sendBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  addBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  skipBtn: { alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line },
  skipText: { fontSize: 11.5, fontWeight: '700', color: colors.muted2 },
  mcActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  doneBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.brand, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 14 },
  doneText: { fontSize: 12.5, fontWeight: '800', color: '#fff' },
  hint: { fontSize: 10, color: colors.muted2, marginLeft: 6 },
});

const sm = StyleSheet.create({
  card: { flex: 1, backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.night, paddingHorizontal: 14, paddingVertical: 12 },
  headTitle: { fontSize: 13, fontWeight: '800', color: '#fff' },
  headSub: { fontSize: 9.5, color: 'rgba(255,255,255,0.6)', marginTop: 1 },
  valueRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  valueLabel: { fontSize: 9, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  valueDisplay: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 2 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14 },
  editText: { fontSize: 11, fontWeight: '700', color: colors.brand },
  confirmBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.brand, margin: 12, paddingVertical: 13, borderRadius: 14 },
  confirmText: { fontSize: 13.5, fontWeight: '800', color: '#fff' },
});

const rs = StyleSheet.create({
  headCard: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11 },
  headCardMatch: { backgroundColor: colors.greenBg, borderColor: colors.greenBorder },
  headText: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.ink },
  // Results header: emoji chip + headline/sub + "AI" tag.
  headIcon: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  headTitle: { fontSize: 13, fontWeight: '800', color: colors.ink },
  headSub: { fontSize: 10.5, color: colors.muted2, marginTop: 1 },
  aiBadge: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.greenBorder },
  aiBadgeText: { fontSize: 9.5, fontWeight: '900', color: colors.greenText, letterSpacing: 0.2 },

  // Project match card (thumbnail + title/score/spec/builder + actions).
  matchCard: { backgroundColor: colors.bgSurface, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 12, gap: 10, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  matchTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: { width: 60, height: 60, borderRadius: 12, backgroundColor: colors.primaryLight },
  thumbFallback: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  matchName: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '800', color: colors.brand },
  scorePill: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 8, backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: `${colors.brand}33` },
  scorePillText: { fontSize: 9.5, fontWeight: '900', color: colors.brand },
  matchSpec: { fontSize: 11, color: colors.ink, marginTop: 4 },
  matchBuilder: { fontSize: 10.5, color: colors.muted2, marginTop: 2 },

  // Results footer: tagline + "View all" toggle.
  footer: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingTop: 2 },
  footerText: { flex: 1, minWidth: 0, fontSize: 10, color: colors.muted2, fontStyle: 'italic' },
  footerLink: { fontSize: 10.5, fontWeight: '800', color: colors.brand },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 12 },
  cardCol: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 12, gap: 10 },
  // Member-posted listing (from the Sell flow) — green edge distinguishes it from
  // a published builder project.
  cardColLead: { borderColor: colors.greenBorder, backgroundColor: colors.bgSurface },
  sectionLabel: { fontSize: 10.5, fontWeight: '800', color: colors.muted2, letterSpacing: 0.3, marginTop: 4, marginLeft: 2 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 46, height: 46, borderRadius: 12, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 13, fontWeight: '800', color: colors.ink },
  loc: { fontSize: 10.5, color: colors.muted2, marginTop: 2 },
  ring: { width: 44, height: 44, borderRadius: 22, borderWidth: 3, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  ringText: { fontSize: 10, fontWeight: '800' },
  addGroupBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: `${colors.brand}55`, backgroundColor: colors.brandTint },
  addGroupText: { fontSize: 11.5, fontWeight: '800', color: colors.brand },
  // Match-card actions (View Details / Join Group)
  // Compact right-aligned pills (green restyle). Were full-width flex cells.
  actionRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, marginTop: 4 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 12, height: 30, borderRadius: 11 },
  // Green PhotoCard footer action (text link, not a pill).
  gAction: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  gActionText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  actionBtnGhost: { borderWidth: 1, borderColor: `${colors.brand}55`, backgroundColor: colors.brandTint },
  actionBtnPrimary: { backgroundColor: colors.brand },
  actionBtnSecondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  actionBtnWhatsapp: { backgroundColor: WHATSAPP_GREEN },
  actionText: { fontSize: 11.5, fontWeight: '800' },
  // Buyer-lead badge (sell/rent direction inventory cards). Replaces the
  // ScoreRing + View Details button — there is no group room for a raw lead,
  // so a pressable with no destination would have been dead UI.
  buyerBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.greenBg, borderWidth: 1, borderColor: colors.greenBorder },
  buyerBadgeText: { fontSize: 10, fontWeight: '800', color: colors.greenText },
  // Compact buyer lead card styles (sell/rent direction)
  buyerLeadCard: { paddingVertical: 10, paddingHorizontal: 12 },
  buyerLeadInner: { gap: 2 },
  buyerLeadTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  buyerLeadAvatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.greenBg, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  buyerLeadName: { fontSize: 14, fontWeight: '800', color: colors.ink },
  buyerLeadReq: { fontSize: 11, color: colors.muted2, marginTop: 2, lineHeight: 16 },
  buyerLeadActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  buyerLeadBtn: { flex: 1, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: colors.greenBorder, backgroundColor: colors.greenBg, alignItems: 'center' },
  buyerLeadBtnWa: { backgroundColor: WHATSAPP_GREEN, borderColor: WHATSAPP_GREEN },
  buyerLeadBtnText: { fontSize: 12, fontWeight: '700', color: colors.greenText },
});

const ab = StyleSheet.create({
  card: { flex: 1, backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 10 },
  text: { fontSize: 12.5, color: colors.muted2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 22 },
  btnPrimary: { backgroundColor: colors.brand },
  btnGhost: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}44` },
  btnText: { fontSize: 12, fontWeight: '800' },
});

// ── Chat controls (Undo/Redo/Restart/End) styles ──
const cc = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 7,
    backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 14, backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line },
  btnEnd: { backgroundColor: colors.redBg, borderColor: colors.redBorder },
  btnDim: { opacity: 0.4 },
  btnText: { fontSize: 10.5, fontWeight: '700', color: colors.muted2 },
  resumeBtn: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.brand, paddingHorizontal: 20, paddingVertical: 11, borderRadius: 14, marginTop: 18 },
  resumeText: { fontSize: 13, fontWeight: '800', color: '#fff' },
});

// ── Persistent Chat Bar styles ──
const pcb = StyleSheet.create({
  wrap: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 26,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  rowLocked: {
    backgroundColor: '#f5f5f5',
    borderColor: colors.line,
    opacity: 0.75,
  },
  input: {
    flex: 1,
    fontSize: 13.5,
    color: colors.ink,
    paddingVertical: 9,
    maxHeight: 44,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDim: { opacity: 0.4 },
  lockIcon: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: {
    fontSize: 10,
    color: colors.muted,
    textAlign: 'center',
    paddingBottom: 2,
  },
});
