// 'visiting_card' group message: a compact warm card bubble, and on tap the
// full card (the same VisitingCard renderer as My Card) with Call / WhatsApp /
// Save contact / Public link.
//
// It owns its sheet state so MessageBubble needs no new props: MessageBubble is
// memoised on its props (3632b0b), and threading "which card is open" through
// the parent would re-render every bubble whenever a card sheet opened.
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Image, Modal, Linking, ScrollView, useWindowDimensions } from 'react-native';
import { BadgeCheck, Phone, MessageCircle, Download, ExternalLink, IdCard, X } from '../../icons';
import type { GroupMessage } from '../../lib/api';
import { colors, radius } from '../../theme';
import { useToast } from '../Toast';
import { messageClock } from '../../lib/groupChat/formatting';
import { cardDataFromSnapshot, visitingCardView } from '../../lib/groupChat/visitingCard';
import { shareVCard } from '../../lib/cardImage';
import VisitingCard from '../card/VisitingCard';

const VisitingCardBubble = React.memo(function VisitingCardBubble({ msg, isMe }: { msg: GroupMessage; isMe: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { width: screenW } = useWindowDimensions();
  const view = useMemo(() => visitingCardView(msg.visitingCard, msg.sender.name), [msg.visitingCard, msg.sender.name]);
  const card = useMemo(() => cardDataFromSnapshot(msg.visitingCard, msg.sender.name), [msg.visitingCard, msg.sender.name]);
  const cardW = Math.min(320, screenW - 48);

  const openUrl = (url: string | null | undefined, failText: string) => {
    if (!url) return;
    Linking.openURL(url).catch(() => toast.show(failText, 'error'));
  };

  const saveContact = async () => {
    try {
      await shareVCard(card);
    } catch {
      toast.show('Contact save nahi hua', 'error');
    }
  };

  return (
    <View style={[st.wrap, { alignSelf: isMe ? 'flex-end' : 'flex-start' }]}>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [st.card, pressed && { opacity: 0.85 }]}
        accessibilityRole="button"
        accessibilityLabel={`Visiting card of ${view.name}. Tap to open.`}
      >
        <View style={st.row}>
          {view.imageUrl ? (
            <Image source={{ uri: view.imageUrl }} style={st.avatar} />
          ) : (
            <View style={[st.avatar, st.initials]}>
              <Text style={st.initialsText}>{view.initials}</Text>
            </View>
          )}
          <View style={st.info}>
            <View style={st.nameRow}>
              <Text style={st.name} numberOfLines={1}>{view.name}</Text>
              {view.verified && <BadgeCheck size={14} color={colors.verifiedBlue} />}
            </View>
            {!!view.subtitle && <Text style={st.sub} numberOfLines={1}>{view.subtitle}</Text>}
            {!!view.phone && (
              <View style={st.phoneRow}>
                <Phone size={11} color={colors.brand} />
                <Text style={st.phone} numberOfLines={1}>{view.phone}</Text>
              </View>
            )}
          </View>
        </View>
        <View style={st.footer}>
          <View style={st.tag}>
            <IdCard size={11} color={colors.brand} />
            <Text style={st.tagText}>Visiting card</Text>
          </View>
          <Text style={st.clock}>{messageClock(msg.createdAt)}</Text>
        </View>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={st.overlay} onPress={() => setOpen(false)}>
          <Pressable style={st.sheet} onPress={() => {}}>
            <View style={st.sheetHeader}>
              <Text style={st.sheetTitle}>Visiting card</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={8} accessibilityLabel="Close">
                <X size={20} color={colors.ink} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={st.sheetBody}>
              <VisitingCard card={card} template={card.template} qrValue={view.publicUrl || undefined} width={cardW} />

              <View style={st.actions}>
                {!!view.telHref && (
                  <Pressable style={[st.btn, st.btnPrimary]} onPress={() => openUrl(view.telHref, 'Call nahi lag paya')}>
                    <Phone size={16} color={colors.white} />
                    <Text style={st.btnPrimaryText}>Call</Text>
                  </Pressable>
                )}
                {!!view.waHref && (
                  <Pressable style={[st.btn, st.btnOutline]} onPress={() => openUrl(view.waHref, 'WhatsApp nahi khula')}>
                    <MessageCircle size={16} color={colors.brand} />
                    <Text style={st.btnOutlineText}>WhatsApp</Text>
                  </Pressable>
                )}
                <Pressable style={[st.btn, st.btnOutline]} onPress={saveContact}>
                  <Download size={16} color={colors.brand} />
                  <Text style={st.btnOutlineText}>Save contact</Text>
                </Pressable>
                {/* Only for a card that was published when it was sent: an
                    unpublished card's public page answers 404. */}
                {!!view.publicUrl && (
                  <Pressable style={[st.btn, st.btnOutline]} onPress={() => openUrl(view.publicUrl, 'Link nahi khula')}>
                    <ExternalLink size={16} color={colors.brand} />
                    <Text style={st.btnOutlineText}>Public link kholo</Text>
                  </Pressable>
                )}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
});

export default VisitingCardBubble;

const st = StyleSheet.create({
  wrap: { maxWidth: '82%', marginVertical: 4 },
  card: {
    backgroundColor: '#FFFDF9', borderColor: colors.line, borderWidth: 1, borderRadius: radius.lg,
    padding: 12, minWidth: 230,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  initials: { backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontSize: 15, fontWeight: '800', color: colors.brand },
  info: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { fontSize: 14, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  sub: { fontSize: 11.5, fontWeight: '600', color: colors.muted2, marginTop: 1 },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  phone: { fontSize: 12, fontWeight: '700', color: colors.ink },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  tag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.brandTint,
    borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 3,
  },
  tagText: { fontSize: 10.5, fontWeight: '800', color: colors.brand },
  clock: { fontSize: 10, color: colors.muted },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.cream, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    maxHeight: '88%', paddingBottom: 16,
  },
  sheetHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingTop: 16, paddingBottom: 8,
  },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  sheetBody: { alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8, gap: 16 },
  actions: { alignSelf: 'stretch', gap: 10 },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: radius.md, paddingVertical: 12,
  },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  btnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnOutlineText: { color: colors.brand, fontWeight: '800', fontSize: 14 },
});
