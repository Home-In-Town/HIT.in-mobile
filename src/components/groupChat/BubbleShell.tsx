import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { BadgeCheck } from '../../icons';
import { colors } from '../../theme';
import { senderColor } from '../../lib/groupChat/senderStyle';
import Avatar from './Avatar';

// Row layout for the universal-room chat (MessageBubble variant 'chat'): mine on
// the right in a brand bubble, everyone else on the left with a 32px avatar and
// the sender's name (+ verified tick) above the bubble. Avatar and name only
// appear on the first message of a run; later rows keep a same-width spacer so
// the bubbles stay aligned. Previously every text bubble repeated a
// "{name} · {role}" label and there was no avatar at all.
//
// `mode="card"` lays out a property card the same way but draws no bubble of its
// own (the card is its own white surface).
const AVATAR = 32;

export default function BubbleShell({
  isMe, showHeader, isLastInRun, senderId, senderName, avatarUrl, verified,
  mode = 'bubble', time, tight, onLongPress, accessibilityHint, children,
}: {
  isMe: boolean;
  showHeader: boolean;
  isLastInRun: boolean;
  senderId: string;
  senderName: string;
  avatarUrl?: string;
  verified: boolean;
  mode?: 'bubble' | 'card';
  /** Clock text drawn inside the bubble, bottom-right. Bubble mode only. */
  time?: string;
  /** Small padding for an image bubble. */
  tight?: boolean;
  onLongPress?: () => void;
  accessibilityHint?: string;
  children: React.ReactNode;
}) {
  const name = senderName || 'Unknown';
  const color = senderColor(senderId || name);

  const bubbleStyle = [
    sh.bubble,
    isMe ? sh.bubbleMe : sh.bubbleThem,
    // Tail corner on the last bubble of a run only, like WhatsApp.
    isLastInRun && (isMe ? sh.tailMe : sh.tailThem),
    tight && sh.tight,
  ];
  const body = (
    <>
      {children}
      {!!time && <Text style={[sh.time, { color: isMe ? 'rgba(255,255,255,0.75)' : colors.muted }]}>{time}</Text>}
    </>
  );

  return (
    <View style={[sh.row, isMe ? sh.rowMe : sh.rowThem]}>
      {!isMe && (showHeader
        ? <Avatar uri={avatarUrl} name={name} seed={senderId || name} size={AVATAR} />
        : <View style={{ width: AVATAR }} />)}
      <View style={[mode === 'card' ? sh.colCard : sh.col, !isMe && sh.colOther]}>
        {!isMe && showHeader && (
          <View style={sh.nameRow}>
            <Text style={[sh.name, { color }]} numberOfLines={1}>{name}</Text>
            {verified && <BadgeCheck size={13} color={colors.verifiedBlue} />}
          </View>
        )}
        {mode === 'card'
          ? children
          : onLongPress
            ? <Pressable onLongPress={onLongPress} delayLongPress={400} style={bubbleStyle} accessibilityHint={accessibilityHint}>{body}</Pressable>
            : <View style={bubbleStyle}>{body}</View>}
      </View>
    </View>
  );
}

const sh = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  rowMe: { justifyContent: 'flex-end' },
  rowThem: { justifyContent: 'flex-start' },
  // maxWidth is a share of the row, so a long message wraps instead of running
  // under the avatar or off the right edge.
  col: { maxWidth: '78%', flexShrink: 1 },
  colCard: { width: '86%', maxWidth: 420, flexShrink: 1 },
  colOther: { alignItems: 'flex-start' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2, marginLeft: 4 },
  name: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  bubble: { paddingHorizontal: 10, paddingTop: 7, paddingBottom: 5, borderRadius: 14 },
  bubbleMe: { backgroundColor: colors.brand },
  bubbleThem: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  tailMe: { borderBottomRightRadius: 4 },
  tailThem: { borderBottomLeftRadius: 4 },
  tight: { padding: 4 },
  time: { fontSize: 10, alignSelf: 'flex-end', marginTop: 2 },
});
