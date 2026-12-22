import React, { useEffect, useState } from 'react';
import { Modal, View, ActivityIndicator, StyleSheet } from 'react-native';
import ChatEmbedded from '../ChatEmbedded';
import { cardChatApi } from '../../lib/api';
import type { ChatSession } from '../../lib/api';
import { useAuth } from '../../lib/authContext';
import { useToast } from '../Toast';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { cardChatCounts } from './PostedCardActions';

// Full-screen layer for the Chats action on a Posted card.
//  own === false: open (or reuse) my 1:1 chat about this card, straight into the thread.
//  own === true : list every chat people started about my card.
// PREVIOUS BEHAVIOUR: the card had no chat entry, so a buyer had to find the
// poster through "+ New chat", which lost which property the talk was about.
export default function CardChatsModal({ target, onClose }: {
  target: { messageId: string; own: boolean; title: string } | null;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  // A Modal is its own window, so it does not inherit the screen's safe padding.
  const insets = useSafeAreaInsets();
  const [session, setSession] = useState<ChatSession | null>(null);
  const messageId = target?.messageId;
  const own = target?.own;

  useEffect(() => {
    setSession(null);
    if (!messageId || own) return;
    let alive = true;
    cardChatApi.open(messageId, user?.id)
      .then((r) => { if (alive) setSession(r.session); })
      .catch((e: any) => {
        if (!alive) return;
        // The server's text, e.g. "You cannot chat about your own card".
        toast.show(e?.message || "Couldn't open chat. Try again.", 'error');
        onClose();
      });
    return () => { alive = false; };
    // toast/onClose are stable enough; re-running on them would reopen the chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId, own, user?.id]);

  const close = () => {
    // The poster's "Chats (N)" must reflect chats started while the list was open.
    if (messageId) cardChatCounts.invalidate([messageId]);
    onClose();
  };

  return (
    <Modal visible={!!target} animationType="slide" onRequestClose={close}>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {!target ? null : own ? (
          <ChatEmbedded cardMessageId={target.messageId} listTitle={target.title} onExit={close} />
        ) : session ? (
          <ChatEmbedded initialSession={session} onExit={close} />
        ) : (
          <ActivityIndicator color={colors.brand} style={{ marginTop: 80 }} />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
});
