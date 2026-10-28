// UGC moderation: the one bottom sheet for Report / Block / Unblock (and the
// Delete entry of the group message menu).
//
// There was no way to report or block anyone before (Google Play requires both
// for chat apps). ONE Modal whose body swaps between menu / report / block /
// done, driven by moderationSheetReducer (src/lib/moderation.ts), so Report →
// Block never sequences two Modals — a Modal mounted over a dismissing one does
// not reliably appear on Android (see admin-users.tsx).
//
// Feedback rule (design §9.5): this sheet often sits on top of group info or
// the property sheet, and the app's single toast is drawn in the activity
// window UNDER any visible RN Modal. So every result is shown INSIDE the sheet
// (inline error line, or the done body); the toast is only a second channel.
//
// Edge-to-edge (targetSdk 36, commit eae28db): KeyboardAvoidingView is the
// direct child of <Modal>, the sheet pads 28 + insets.bottom, and the scroller
// is { flexShrink: 1 } inside a content-sized sheet capped at 88%.

import React, { useEffect, useReducer, useRef } from 'react';
import {
  Modal, KeyboardAvoidingView, Platform, Pressable, View, Text, TextInput,
  ScrollView, ActivityIndicator, StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Flag, Ban, UserX, Trash2, Check, X } from '../../icons';
import { colors } from '../../theme';
import { useToast } from '../Toast';
import {
  moderationSheetReducer, initialModerationSheetState, buildMessageActions, buildUserActions,
  REPORT_REASONS, REPORT_NOTE_MAX, validateReportNote, reportErrorMessage, blockErrorMessage,
  ModerationMenuAction, ReportTargetType,
} from '../../lib/moderation';
import { reportsApi } from '../../lib/moderationApi';
import { useBlockedIds, blockUser, unblockUser } from '../../lib/blockList';

type OpenMode = 'menu' | 'report';

export type ModerationTarget =
  | {
    kind: 'group_message'; messageId: string; roomId: string; messageType: string;
    senderId: string; senderName: string; senderRole?: string; canDelete: boolean; mode: OpenMode;
  }
  | {
    kind: 'chat_message'; messageId: string; sessionId: string; messageType?: string;
    senderId: string; senderName: string; senderRole?: string; mode: OpenMode;
  }
  | { kind: 'user'; userId: string; name: string; role?: string; companyName?: string; mode: OpenMode }
  | { kind: 'project'; projectId: string; title: string; mode: OpenMode };

/** The user a Block / Unblock applies to (message sender or the user itself). */
function personOf(t: ModerationTarget): { id: string; name: string; role?: string } | null {
  if (t.kind === 'group_message' || t.kind === 'chat_message') return { id: t.senderId, name: t.senderName || 'User', role: t.senderRole };
  if (t.kind === 'user') return { id: t.userId, name: t.name || 'User', role: t.role };
  return null;
}

function reportLabel(t: ModerationTarget): string {
  if (t.kind === 'user') return t.name || 'user';
  if (t.kind === 'project') return 'listing';
  return 'message';
}

export default function ModerationSheet({ target, onClose, onDelete, onBlocked, onUnblocked }: {
  target: ModerationTarget | null;
  onClose: () => void;
  /** Group message menu only: the parent's existing delete flow (it raises its own Alert). */
  onDelete?: () => void;
  onBlocked?: (userId: string) => void;
  onUnblocked?: (userId: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const blockedIds = useBlockedIds();
  const [state, dispatch] = useReducer(moderationSheetReducer, initialModerationSheetState);

  // Keep rendering the last target while the slide-out animation runs, so the
  // body does not blank out under the user's finger as the sheet closes.
  const lastTargetRef = useRef<ModerationTarget | null>(target);
  if (target) lastTargetRef.current = target;
  const t = target || lastTargetRef.current;

  // A new target (identity) starts a fresh flow in the mode the caller asked for.
  useEffect(() => {
    if (target) dispatch({ type: 'open', mode: target.mode });
  }, [target]);

  const sending = state.phase === 'sending';
  // No dismiss mid-request: the result would land in a sheet nobody sees.
  const close = () => { if (!sending) onClose(); };

  if (!t) return null;

  const person = personOf(t);
  const isBlocked = !!person && blockedIds.has(person.id);

  const actions: ModerationMenuAction[] =
    t.kind === 'group_message'
      ? buildMessageActions({ isMe: false, canDelete: t.canDelete, senderRole: t.senderRole, messageType: t.messageType, isBlocked })
      : t.kind === 'chat_message'
        ? buildMessageActions({ isMe: false, canDelete: false, senderRole: t.senderRole, messageType: t.messageType || 'text', isBlocked })
        : t.kind === 'user'
          ? buildUserActions({ isMe: false, role: t.role, isBlocked })
          : ['report'];

  const targetType: ReportTargetType = t.kind;

  const submitReport = async () => {
    if (sending || !state.reason) return;
    const note = validateReportNote(state.note);
    if (!note.ok) { dispatch({ type: 'failed', message: note.error }); return; }
    dispatch({ type: 'submit' });
    try {
      await reportsApi.create({
        targetType,
        targetId: t.kind === 'user' ? t.userId : t.kind === 'project' ? t.projectId : t.messageId,
        reason: state.reason,
        note: note.value,
        roomId: t.kind === 'group_message' ? t.roomId : undefined,
        sessionId: t.kind === 'chat_message' ? t.sessionId : undefined,
      });
      // A duplicate (200) is the same outcome for the reporter: it is on file.
      const msg = 'Report bhej diya gaya';
      dispatch({ type: 'succeeded', message: msg });
      toast.success(msg);
    } catch (e) {
      const msg = reportErrorMessage(e, targetType);
      dispatch({ type: 'failed', message: msg });
      toast.error(msg);
    }
  };

  const confirmBlock = async () => {
    if (sending || !person) return;
    dispatch({ type: 'submit' });
    try {
      await blockUser({ userId: person.id, name: person.name, role: person.role });
      // Side effect (parent filters the thread) BEFORE the done body renders,
      // so closing the sheet never loses it.
      onBlocked?.(person.id);
      const msg = `${person.name} ko block kar diya`;
      dispatch({ type: 'succeeded', message: msg });
      toast.success(msg);
    } catch (e) {
      const msg = blockErrorMessage(e, 'block');
      dispatch({ type: 'failed', message: msg });
      toast.error(msg);
    }
  };

  const runUnblock = async () => {
    if (sending || !person) return;
    dispatch({ type: 'submit' });
    try {
      await unblockUser(person.id);
      onUnblocked?.(person.id);
      const msg = `${person.name} ko unblock kar diya`;
      dispatch({ type: 'succeeded', message: msg });
      toast.success(msg);
    } catch (e) {
      const msg = blockErrorMessage(e, 'unblock');
      dispatch({ type: 'failed', message: msg });
      toast.error(msg);
    }
  };

  const onMenu = (a: ModerationMenuAction) => {
    if (sending) return;
    if (a === 'report') dispatch({ type: 'pick', mode: 'report' });
    else if (a === 'block') dispatch({ type: 'pick', mode: 'block' });
    else if (a === 'unblock') runUnblock();
    else if (a === 'delete') {
      // Close first, THEN the parent's delete raises its Alert — an Alert
      // raised under a visible Modal sits behind it (handleLeave pattern).
      onClose();
      onDelete?.();
    }
  };

  const errorLine = state.error ? (
    <Text style={st.errorLine} accessibilityLiveRegion="polite" accessibilityRole="alert">{state.error}</Text>
  ) : null;

  const title =
    state.mode === 'report' ? `Report ${reportLabel(t)}`
      : state.mode === 'block' ? `${person?.name || 'User'} ko block karein?`
        : state.mode === 'done' ? 'Ho gaya'
          : t.kind === 'project' ? t.title || 'Listing'
            : person?.name || 'Options';

  return (
    <Modal visible={!!target} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
        <Pressable style={st.overlay} onPress={close} accessibilityLabel="Close">
          <Pressable style={[st.sheet, { paddingBottom: 28 + insets.bottom }]} onPress={() => {}}>
            <View style={st.head}>
              <Text style={st.title} numberOfLines={2} accessibilityRole="header">{title}</Text>
              <Pressable onPress={close} hitSlop={8} disabled={sending} accessibilityRole="button" accessibilityLabel="Close">
                <X size={20} color={colors.ink} />
              </Pressable>
            </View>

            <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
              {state.mode === 'menu' && (
                <View>
                  {actions.map(a => {
                    const danger = a === 'delete' || a === 'block';
                    const label =
                      a === 'report' ? (t.kind === 'user' ? `Report ${person?.name || 'user'}` : t.kind === 'project' ? 'Report this listing' : 'Report message')
                        : a === 'block' ? `Block ${person?.name || 'user'}`
                          : a === 'unblock' ? `Unblock ${person?.name || 'user'}`
                            : 'Delete';
                    const Icon = a === 'report' ? Flag : a === 'block' ? Ban : a === 'unblock' ? UserX : Trash2;
                    return (
                      <Pressable
                        key={a}
                        onPress={() => onMenu(a)}
                        disabled={sending}
                        style={({ pressed }) => [st.menuRow, pressed && { backgroundColor: colors.cream }]}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                      >
                        <Icon size={18} color={danger ? colors.redText : colors.brand} />
                        <Text style={[st.menuLabel, danger && { color: colors.redText }]}>{label}</Text>
                        {sending && a === 'unblock' ? <ActivityIndicator size="small" color={colors.brand} style={{ marginLeft: 'auto' }} /> : null}
                      </Pressable>
                    );
                  })}
                  {errorLine}
                  <Pressable onPress={close} disabled={sending} style={st.cancelBtn} accessibilityRole="button">
                    <Text style={st.cancelText}>Cancel</Text>
                  </Pressable>
                </View>
              )}

              {state.mode === 'report' && (
                <View style={{ gap: 6 }}>
                  <Text style={st.sub}>Kya galat hai? Ek reason chunein.</Text>
                  <View accessibilityRole="radiogroup">
                    {REPORT_REASONS.map(r => {
                      const checked = state.reason === r.value;
                      return (
                        <Pressable
                          key={r.value}
                          onPress={() => dispatch({ type: 'setReason', reason: r.value })}
                          disabled={sending}
                          style={st.radioRow}
                          accessibilityRole="radio"
                          accessibilityState={{ checked, disabled: sending }}
                          accessibilityLabel={r.label}
                        >
                          <View style={[st.radioOuter, checked && { borderColor: colors.brand }]}>
                            {checked ? <View style={st.radioInner} /> : null}
                          </View>
                          <Text style={st.radioLabel}>{r.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <TextInput
                    value={state.note}
                    onChangeText={note => dispatch({ type: 'setNote', note })}
                    placeholder="Note (optional)"
                    placeholderTextColor={colors.muted}
                    multiline
                    maxLength={REPORT_NOTE_MAX}
                    editable={!sending}
                    style={st.note}
                    accessibilityLabel="Note (optional)"
                  />
                  <Text style={st.counter}>{state.note.length}/{REPORT_NOTE_MAX}</Text>
                  {errorLine}
                  <View style={st.btnRow}>
                    <Pressable onPress={close} disabled={sending} style={[st.btn, st.btnGhost]} accessibilityRole="button">
                      <Text style={st.btnGhostText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      onPress={submitReport}
                      disabled={sending || !state.reason}
                      style={[st.btn, st.btnBrand, (sending || !state.reason) && { opacity: 0.5 }]}
                      accessibilityRole="button"
                      accessibilityLabel="Submit report"
                      accessibilityState={{ disabled: sending || !state.reason, busy: sending }}
                    >
                      {sending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={st.btnText}>Submit</Text>}
                    </Pressable>
                  </View>
                </View>
              )}

              {state.mode === 'block' && (
                <View style={{ gap: 10 }}>
                  <Text style={st.body}>
                    Aap unke group messages nahi dekhenge aur aap dono ek doosre ko message nahi kar payenge. Unhe pata nahi chalega.
                  </Text>
                  {errorLine}
                  <View style={st.btnRow}>
                    <Pressable onPress={close} disabled={sending} style={[st.btn, st.btnGhost]} accessibilityRole="button">
                      <Text style={st.btnGhostText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      onPress={confirmBlock}
                      disabled={sending}
                      style={[st.btn, st.btnDanger, sending && { opacity: 0.5 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`Block ${person?.name || 'user'}`}
                      accessibilityState={{ disabled: sending, busy: sending }}
                    >
                      {sending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={st.btnText}>Block</Text>}
                    </Pressable>
                  </View>
                </View>
              )}

              {state.mode === 'done' && (
                <View style={st.done}>
                  <Check size={28} color={colors.greenText} />
                  <Text style={st.doneText} accessibilityLiveRegion="polite">{state.doneMessage}</Text>
                  <Pressable onPress={onClose} style={[st.btn, st.btnBrand, { alignSelf: 'stretch' }]} accessibilityRole="button">
                    <Text style={st.btnText}>Theek hai</Text>
                  </Pressable>
                </View>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 18, paddingTop: 16, maxHeight: '88%',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  title: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted2 },
  body: { fontSize: 13, color: colors.muted2, lineHeight: 19 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 6, borderRadius: 10 },
  menuLabel: { fontSize: 14, fontWeight: '700', color: colors.ink },
  cancelBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  cancelText: { fontSize: 13.5, fontWeight: '700', color: colors.muted2 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  radioOuter: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  radioInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand },
  radioLabel: { fontSize: 13.5, color: colors.ink, fontWeight: '600' },
  note: {
    minHeight: 72, maxHeight: 140, borderWidth: 1, borderColor: colors.line, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, color: colors.ink, backgroundColor: colors.cream,
    textAlignVertical: 'top', marginTop: 4,
  },
  counter: { fontSize: 10.5, color: colors.muted2, alignSelf: 'flex-end' },
  errorLine: { color: colors.redText, fontSize: 12.5, fontWeight: '600', marginVertical: 6 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnBrand: { backgroundColor: colors.brand },
  btnDanger: { backgroundColor: colors.red },
  btnGhost: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  btnGhostText: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  done: { alignItems: 'center', gap: 12, paddingVertical: 8 },
  doneText: { fontSize: 14, fontWeight: '700', color: colors.ink, textAlign: 'center' },
});
