// Lightweight 1:1 chat embedded in the Lead Matching hub.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, FlatList, Pressable, StyleSheet, TextInput,
  ActivityIndicator, KeyboardAvoidingView, Platform, BackHandler,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { registerHardwareBack } from '../lib/backGate';
import { bumpSessionUnread } from '../lib/chatUnread';
import { ChevronLeft, Send, MessageSquare, MoreVertical } from '../icons';
// UGC moderation: Report / Block in 1:1, and the block list for the composer.
import ModerationSheet, { ModerationTarget } from './moderation/ModerationSheet';
import { useBlockedIds, loadBlocks, unblockUser } from '../lib/blockList';
import { blockErrorMessage } from '../lib/moderation';
import { chatApi, ChatSession, ChatMessage } from '../lib/api';
import { useAuth } from '../lib/authContext';
import { useSocket } from '../hooks/useSocket';
import { useToast } from './Toast';
import { colors } from '../theme';
import { chatsErrorMessage, isChatsForbidden } from '../lib/roleRouting';
import { mergeFetchedMessages } from '../lib/messageMerge';

function timeStr(iso: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function diffStr(iso: string) {
  if (!iso) return '';
  const d = Date.now() - new Date(iso).getTime();
  const m = Math.floor(d / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

const initial = (name?: string) => (name || '?').charAt(0).toUpperCase();

// Module-level so FlatList sees one stable component type instead of a new one
// on every parent render.
const SessionSeparator = () => (
  <View style={{ height: 1, backgroundColor: colors.line, marginLeft: 60 }} />
);

const SessionRow = React.memo(function SessionRow({ session, partnerName, onPress }: {
  session: ChatSession;
  partnerName?: string;
  onPress: (session: ChatSession) => void;
}) {
  return (
    <Pressable onPress={() => onPress(session)} style={s.sessionRow}>
      <View style={s.avatar}><Text style={s.avatarText}>{initial(partnerName)}</Text></View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={s.name}>{partnerName || 'Unknown'}</Text>
          <Text style={s.time}>{diffStr(session.updatedAt)}</Text>
        </View>
        <Text style={s.lastMsg} numberOfLines={1}>{session.lastMessage || 'Start chatting'}</Text>
      </View>
      {session.unreadCount > 0 && (
        <View style={s.badge}><Text style={s.badgeText}>{session.unreadCount}</Text></View>
      )}
    </Pressable>
  );
});

const MessageRow = React.memo(function MessageRow({ msg, isMe, onLongPress }: {
  msg: ChatMessage;
  isMe: boolean;
  /** UGC moderation: others' messages only (Report / Block). Stable from the parent. */
  onLongPress?: (msg: ChatMessage) => void;
}) {
  return (
    <View style={[{ flexDirection: 'row' }, isMe ? { justifyContent: 'flex-end' } : null]}>
      {!isMe && (
        <View style={[s.avatar, s.avatarSmall]}>
          <Text style={[s.avatarText, { fontSize: 9 }]}>{initial(msg.sender.name)}</Text>
        </View>
      )}
      {/* Was a plain View: a received 1:1 message had no long-press, so it
          could not be reported. */}
      <Pressable
        onLongPress={!isMe && onLongPress ? () => onLongPress(msg) : undefined}
        delayLongPress={400}
        style={[s.bubble, isMe ? s.bubbleMe : s.bubbleThem]}
        accessibilityHint={!isMe && onLongPress ? 'Long press for options' : undefined}
      >
        <Text style={[s.bubbleText, { color: isMe ? '#fff' : colors.ink }]}>{msg.content}</Text>
        <Text style={[
          s.bubbleTime,
          { color: isMe ? 'rgba(255,255,255,0.6)' : colors.muted, textAlign: isMe ? 'right' : 'left' },
        ]}>
          {timeStr(msg.createdAt)}
        </Text>
      </Pressable>
    </View>
  );
});

export default function ChatEmbedded() {
  const { user } = useAuth();
  const toast = useToast();
  const socket = useSocket();
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [active, setActive] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  // D9: why the session list is empty, when it is because the load failed.
  const [sessionsError, setSessionsError] = useState<{ message: string; forbidden: boolean } | null>(null);
  const flatRef = useRef<FlatList>(null);
  // UGC moderation (all hooks above the `if (!active)` early return): the
  // Report / Block sheet target, the block list (a blocked partner gets a
  // banner instead of the composer), and the last text sent, so a send the
  // server refuses (the partner blocked us) can put the text back — `send`
  // clears the box right after the emit, before any answer arrives.
  const [moderationTarget, setModerationTarget] = useState<ModerationTarget | null>(null);
  const blockedIds = useBlockedIds();
  const [unblocking, setUnblocking] = useState(false);
  const lastSentRef = useRef<{ sessionId: string; text: string } | null>(null);
  useEffect(() => { loadBlocks(); }, []);

  // user?.id is passed so the per-user unread entry can be read out of the
  // server's unreadCount map (it used to become NaN and no badge rendered).
  const loadSessions = useCallback(async () => {
    setSessionsError(null);
    try {
      setSessions(await chatApi.getSessions(user?.id));
    } catch (e) {
      // D9: was `catch { /* silent */ }`, so a 403 (user/unassigned role) and a
      // network failure both read as "No conversations yet".
      setSessionsError({ message: chatsErrorMessage(e), forbidden: isChatsForbidden(e) });
    }
    finally { setLoadingSessions(false); }
  }, [user?.id]);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  // socket.ready in the deps: re-subscribe once the socket exists. On a cold
  // start the first run was a silent no-op and live messages never arrived.
  useEffect(() => {
    const unsub = socket.onMessage((msg: any) => {
      const sid = msg.session || msg.sessionId;
      if (sid !== active?.id) return;
      // UGC moderation: my own message came back, so the send went through and
      // there is nothing to restore any more.
      if (lastSentRef.current?.sessionId === sid && String(msg.sender?._id || msg.sender?.id || '') === user?.id) {
        lastSentRef.current = null;
      }
      setMessages(prev => [...prev, {
        id: String(msg._id || msg.id || Date.now()),
        sender: { id: String(msg.sender?._id || ''), name: msg.sender?.name || '', role: msg.sender?.role || '' },
        content: msg.content || '',
        messageType: msg.messageType || 'text',
        createdAt: msg.createdAt || new Date().toISOString(),
      }]);
      // The send path $incs our unread count server-side even while this
      // thread is open, so a message read live would come back as unread on the
      // next session load. Reset it now via the socket `mark_read` event.
      socket.markRead(sid);
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 100);
    });
    return unsub;
  }, [active?.id, socket.onMessage, socket.markRead, socket.ready, user?.id]);

  // useCallback matters here: this is the onPress handed to every memoised
  // SessionRow. As a plain function it was rebuilt on each render, changing the
  // row's props and defeating the memo entirely. `activeIdRef` keeps the "leave
  // previous chat" behaviour without putting `active` in the dependency list.
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => { activeIdRef.current = active?.id ?? null; }, [active?.id]);

  // UGC moderation: two server events with no listener before, on the raw
  // socket ref so useSocket.ts stays untouched.
  //  - chat_send_rejected: the server refused the send (block either way, or
  //    an inactive participant). Previously the only signal was a generic
  //    `error` nobody listened to, so the message just vanished. A fixed
  //    Hinglish line (the server's English text is for older clients), and the
  //    text comes back unless the user already typed something new.
  //  - chat_message_deleted: an admin removed a message; drop it from the
  //    open thread.
  useEffect(() => {
    const s = socket.socket.current;
    if (!s) return;
    const onRejected = (data: { sessionId?: string }) => {
      const sid = data?.sessionId ? String(data.sessionId) : '';
      if (!sid || sid !== activeIdRef.current) return;
      toast.error('Yeh conversation available nahi hai. Message nahi gaya.');
      const last = lastSentRef.current;
      if (last && last.sessionId === sid) {
        setText(prev => (prev ? prev : last.text));
        lastSentRef.current = null;
      }
    };
    const onDeleted = (data: { sessionId?: string; messageId?: string }) => {
      const sid = data?.sessionId ? String(data.sessionId) : '';
      if (!sid || sid !== activeIdRef.current || !data?.messageId) return;
      const mid = String(data.messageId);
      setMessages(prev => prev.filter(m => m.id !== mid));
    };
    s.on('chat_send_rejected', onRejected);
    s.on('chat_message_deleted', onDeleted);
    return () => {
      s.off('chat_send_rejected', onRejected);
      s.off('chat_message_deleted', onDeleted);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket.ready]);

  // Set synchronously on open (activeIdRef only follows after a render). A slow
  // getMessages for a chat the user already left used to land last and put the
  // old thread under the new header.
  const openingIdRef = useRef<string | null>(null);

  const openSession = useCallback(async (session: ChatSession) => {
    const previousId = activeIdRef.current;
    if (previousId) socket.leaveChat(previousId);
    openingIdRef.current = session.id;
    setActive(session);
    // Opening a thread reads it: clear the row's badge locally so going back to
    // the list does not show the old count until the next refetch.
    setSessions(prev => prev.map(x => (x.id === session.id ? { ...x, unreadCount: 0 } : x)));
    setMessages([]);
    setLoadingMsgs(true);
    socket.joinChat(session.id);
    try {
      const msgs = await chatApi.getMessages(session.id);
      if (openingIdRef.current !== session.id) return; // stale response
      setMessages(msgs);
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: false }), 150);
    } catch { /* silent */ }
    finally { if (openingIdRef.current === session.id) setLoadingMsgs(false); }
    // Was chatApi.markRead → PUT /chat/sessions/:id/read, which does not exist
    // (404, swallowed). The socket `mark_read` event is the real reset path.
    socket.markRead(session.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket.joinChat, socket.leaveChat, socket.markRead]);

  // D12: after a socket reconnect refetch the open thread and merge by id.
  // PREVIOUS BEHAVIOUR: messages sent while the socket was down never showed
  // until the thread was reopened. openingIdRef (cleared by closeThread) and
  // activeIdRef both guard against a thread the user already left.
  useEffect(() => socket.onReconnect(() => {
    const sid = openingIdRef.current;
    if (!sid || activeIdRef.current !== sid) return;
    chatApi.getMessages(sid)
      .then(fetched => {
        if (openingIdRef.current !== sid || activeIdRef.current !== sid) return;
        setMessages(prev => mergeFetchedMessages(prev, fetched));
        socket.markRead(sid);
      })
      .catch(() => { /* next reconnect or reopen tries again */ });
  }), [socket.onReconnect, socket.markRead]);

  // Live unread badge for rows other than the open thread (R27: the server
  // emits `notification` new_chat_message + sessionId to our personal room).
  useEffect(() => socket.onNotification((n: any) => {
    if (n?.type !== 'new_chat_message') return;
    setSessions(prev => bumpSessionUnread(prev, n.sessionId ? String(n.sessionId) : undefined, activeIdRef.current));
  }), [socket.onNotification, socket.ready]);

  // Header back and Android hardware back share one close path. Before, the
  // logic was inline on the header Pressable only, and hardware back with a
  // thread open left the screen instead of returning to the session list.
  // Focus-gated (useFocusEffect) so this screen, left mounted under a route
  // pushed from the Sidebar, does not swallow that route's back presses.
  const closeThread = () => {
    if (!active) return;
    openingIdRef.current = null;
    socket.leaveChat(active.id);
    setActive(null);
    setMessages([]);
    // UGC moderation: both belong to the thread being left.
    lastSentRef.current = null;
    setModerationTarget(null);
  };
  const closeRef = useRef(closeThread);
  closeRef.current = closeThread;
  useFocusEffect(useCallback(
    () => registerHardwareBack(BackHandler, !!active, closeRef),
    [active?.id],
  ));

  const send = () => {
    if (!text.trim() || !active) return;
    // 1:1 send is socket-only. Previously, with no socket (offline cold start)
    // the emit was a no-op, and while disconnected it sat in socket.io's
    // buffer that is dropped once reconnect attempts run out — either way the
    // box was cleared and the message silently vanished. Keep the text and
    // say so instead.
    if (!socket.socket.current?.connected) {
      toast.show('Not connected. Message not sent.', 'error');
      return;
    }
    socket.sendMessage({ sessionId: active.id, content: text.trim() });
    // UGC moderation: remembered so chat_send_rejected can restore it.
    lastSentRef.current = { sessionId: active.id, text: text.trim() };
    setText('');
  };

  const getPartner = useCallback(
    (session: ChatSession) => session.participants.find(p => p.id !== user?.id),
    [user?.id]
  );

  // Stable renderItem + separator. Both used to be inline arrows, so the session
  // list rebuilt every row on any parent render, and the separator was treated
  // as a brand-new component type each time (remounting all separators).
  const renderSession = useCallback(
    ({ item: session }: { item: ChatSession }) => (
      <SessionRow session={session} partnerName={getPartner(session)?.name} onPress={openSession} />
    ),
    [getPartner, openSession]
  );

  // The composer's `text` state lives in this component, so before memoisation
  // every keystroke re-rendered every message bubble in the thread.
  // UGC moderation: long-press on a received message → Report / Block. Stable
  // so the memoised rows keep bailing out.
  const handleMessageLongPress = useCallback((msg: ChatMessage) => {
    const sid = activeIdRef.current;
    if (!sid) return;
    setModerationTarget({
      kind: 'chat_message', messageId: msg.id, sessionId: sid, messageType: msg.messageType,
      senderId: msg.sender.id, senderName: msg.sender.name, senderRole: msg.sender.role, mode: 'menu',
    });
  }, []);

  const renderMessage = useCallback(
    ({ item: msg }: { item: ChatMessage }) => (
      <MessageRow msg={msg} isMe={msg.sender.id === user?.id} onLongPress={handleMessageLongPress} />
    ),
    [user?.id, handleMessageLongPress]
  );

  // UGC moderation: the composer banner's Unblock. Not inside a Modal, so the
  // toast is visible; never a silent catch.
  const handleBannerUnblock = useCallback(async (partnerId: string, partnerName: string) => {
    if (unblocking) return;
    setUnblocking(true);
    try {
      await unblockUser(partnerId);
      toast.success(`${partnerName} ko unblock kar diya`);
    } catch (e) {
      toast.error(blockErrorMessage(e, 'unblock'));
    } finally {
      setUnblocking(false);
    }
  }, [unblocking, toast]);

  if (!active) {
    return (
      <View style={{ flex: 1 }}>
        {loadingSessions ? <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} /> : sessionsError && sessions.length === 0 ? (
          <View style={s.empty}>
            <MessageSquare size={28} color={colors.muted} />
            <Text style={s.errorText} accessibilityRole="text">{sessionsError.message}</Text>
            {!sessionsError.forbidden && (
              <Pressable
                onPress={() => { setLoadingSessions(true); loadSessions(); }}
                style={s.retryBtn}
                accessibilityRole="button"
                accessibilityLabel="Retry loading conversations"
              >
                <Text style={s.retryText}>Retry</Text>
              </Pressable>
            )}
          </View>
        ) : sessions.length === 0 ? (
          <View style={s.empty}>
            <MessageSquare size={28} color={colors.muted} />
            <Text style={s.emptyText}>No conversations yet</Text>
          </View>
        ) : (
          <FlatList
            data={sessions}
            keyExtractor={s => s.id}
            renderItem={renderSession}
            ItemSeparatorComponent={SessionSeparator}
          />
        )}
      </View>
    );
  }

  const partner = getPartner(active);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.threadHeader}>
        <Pressable onPress={closeThread} style={{ padding: 4 }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={20} color={colors.ink} />
        </Pressable>
        <View style={s.avatar}><Text style={s.avatarText}>{initial(partner?.name || '')}</Text></View>
        <Text style={s.name}>{partner?.name || 'Unknown'}</Text>
        {/* UGC moderation: Report / Block the partner (no entry existed). */}
        {!!partner?.id && (
          <Pressable
            onPress={() => setModerationTarget({ kind: 'user', userId: partner.id, name: partner.name || 'User', role: partner.role, mode: 'menu' })}
            style={{ padding: 4 }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`More options for ${partner.name || 'user'}`}
          >
            <MoreVertical size={18} color={colors.muted2} />
          </Pressable>
        )}
      </View>
      {loadingMsgs ? <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} /> : (
        <FlatList
          ref={flatRef}
          data={messages}
          keyExtractor={m => m.id}
          contentContainerStyle={{ padding: 12, gap: 8 }}
          onContentSizeChange={() => flatRef.current?.scrollToEnd({ animated: false })}
          renderItem={renderMessage}
        />
      )}
      {/* UGC moderation: a partner I blocked gets a banner instead of the
          composer, so the send path (which the server would refuse) is never
          reached. */}
      {partner?.id && blockedIds.has(partner.id) ? (
        <View style={s.blockedBanner}>
          <Text style={s.blockedText} accessibilityLiveRegion="polite">Aapne {partner.name || 'is user'} ko block kiya hai.</Text>
          <Pressable
            onPress={() => handleBannerUnblock(partner.id, partner.name || 'User')}
            disabled={unblocking}
            style={[s.retryBtn, { marginTop: 0 }, unblocking && { opacity: 0.5 }]}
            accessibilityRole="button"
            accessibilityLabel={`Unblock ${partner.name || 'user'}`}
            accessibilityState={{ disabled: unblocking, busy: unblocking }}
          >
            {unblocking ? <ActivityIndicator size="small" color={colors.brand} /> : <Text style={s.retryText}>Unblock</Text>}
          </Pressable>
        </View>
      ) : (
      <View style={{ flexDirection: 'row', gap: 8, padding: 12, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line }}>
        <TextInput value={text} onChangeText={setText} placeholder="Message..." placeholderTextColor={colors.muted}
          style={{ flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9, fontSize: 13, color: colors.ink, backgroundColor: colors.cream }}
          multiline onSubmitEditing={send} />
        <Pressable onPress={send} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Send message" style={[{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-end' }, !text.trim() && { opacity: 0.4 }]}>
          <Send size={16} color="#fff" />
        </Pressable>
      </View>
      )}
      {/* UGC moderation: one Report / Block sheet for the thread; cleared in closeThread. */}
      <ModerationSheet target={moderationTarget} onClose={() => setModerationTarget(null)} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  empty: { alignItems: 'center', paddingVertical: 40, gap: 8 },
  emptyText: { fontSize: 13, color: colors.muted },
  errorText: { fontSize: 13, color: colors.muted2, textAlign: 'center', paddingHorizontal: 24 },
  retryBtn: { minHeight: 44, paddingHorizontal: 20, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.brand, marginTop: 4 },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  sessionRow: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10, backgroundColor: colors.white },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarSmall: { width: 26, height: 26, marginRight: 6 },
  avatarText: { color: '#fff', fontWeight: 'bold', fontSize: 13 },
  // Message bubbles — these were inline style objects rebuilt on every render.
  bubble: { maxWidth: '72%', padding: 10, borderRadius: 16 },
  bubbleMe: { backgroundColor: colors.brand },
  bubbleThem: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  bubbleText: { fontSize: 13 },
  bubbleTime: { fontSize: 8, marginTop: 2 },
  name: { fontSize: 13, fontWeight: '700', color: colors.ink, flex: 1 },
  time: { fontSize: 10, color: colors.muted },
  lastMsg: { fontSize: 11, color: colors.muted2, marginTop: 2 },
  badge: { minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontSize: 9, fontWeight: '700', color: '#fff' },
  blockedBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line },
  blockedText: { flex: 1, fontSize: 12.5, color: colors.muted2 },
  threadHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
});
