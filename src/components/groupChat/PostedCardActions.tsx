import React, { useEffect, useState } from 'react';
import CardActions from './CardActions';
import { cardChatApi } from '../../lib/api';
import { cardChatsLabel, createCardChatCountStore } from '../../lib/groupChat/cardChats';
import type { CardChatMode } from '../../lib/groupChat/cardChats';

// One store for the whole app: every own-card on screen asks it for its count
// and the requests of one tick leave as a single POST /chat/card-chats/counts.
export const cardChatCounts = createCardChatCountStore((ids) => cardChatApi.counts(ids));

// Posted-card action row with the Chats button. A child component so the hooks
// stay out of MessageBubble, which has hooks only below its early returns.
// PREVIOUS BEHAVIOUR: a Posted card had the single "View Details" action.
const PostedCardActions = React.memo(function PostedCardActions({ messageId, mode, title, onViewDetails, onCardChat }: {
  messageId: string;
  mode: Exclude<CardChatMode, 'none'>;
  title: string;
  onViewDetails: () => void;
  onCardChat: (messageId: string, own: boolean, title: string) => void;
}) {
  const own = mode === 'list';
  const [count, setCount] = useState<number | undefined>(() => (own ? cardChatCounts.peek(messageId) : undefined));

  useEffect(() => {
    if (!own) return;
    let alive = true;
    const pull = () => { void cardChatCounts.get(messageId).then((n) => { if (alive && n !== undefined) setCount(n); }); };
    pull();
    // invalidate() (after the list modal closes) notifies, so the label refreshes.
    const off = cardChatCounts.subscribe(() => {
      const v = cardChatCounts.peek(messageId);
      if (v === undefined) pull(); else if (alive) setCount(v);
    });
    return () => { alive = false; off(); };
  }, [own, messageId]);

  return (
    <CardActions
      tone="brand"
      actions={[
        { key: 'details', label: 'View Details', icon: 'details', ghost: true, onPress: onViewDetails },
        { key: 'chat', label: cardChatsLabel(mode, count), icon: 'chat', ghost: true, onPress: () => onCardChat(messageId, own, title) },
      ]}
    />
  );
});

export default PostedCardActions;
