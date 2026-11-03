// Confirm sheet for "Visiting Card bhejo". Shows the user's OWN card (fetched
// fresh from GET /users/me/card, the same data the server will snapshot) so
// they see exactly what the group will get before it is posted, including the
// phone number. The send itself is the parent's (onConfirm); this sheet only
// previews and confirms.
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ActivityIndicator, ScrollView, useWindowDimensions } from 'react-native';
import { AlertTriangle, Edit3, IdCard, X } from '../../icons';
import { cardApi, VisitingCardData } from '../../lib/api';
import { colors, radius } from '../../theme';
import { isCardIncomplete } from '../../lib/groupChat/visitingCard';
import VisitingCard from '../card/VisitingCard';

export default function VisitingCardSendSheet({ visible, sending, onClose, onConfirm, onEditCard }: {
  visible: boolean;
  sending: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onEditCard: () => void;
}) {
  const [card, setCard] = useState<VisitingCardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { width: screenW } = useWindowDimensions();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setCard(await cardApi.getMine());
    } catch (e: any) {
      setError(e?.message || 'Card load nahi hua');
    } finally {
      setLoading(false);
    }
  }, []);

  // Refetch on every open: the user may have just edited the card on My Card
  // via "Card edit karo", and a stale preview would not match what is sent.
  useEffect(() => { if (visible) load(); }, [visible, load]);

  const incomplete = !!card && isCardIncomplete(card);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.overlay} onPress={onClose}>
        <Pressable style={st.sheet} onPress={() => {}}>
          <View style={st.header}>
            <View style={st.titleRow}>
              <IdCard size={18} color={colors.brand} />
              <Text style={st.title}>Visiting Card bhejo</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close">
              <X size={20} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={st.body}>
            {loading && !card ? (
              <ActivityIndicator color={colors.brand} style={{ marginVertical: 40 }} />
            ) : error && !card ? (
              <View style={st.errorBox}>
                <Text style={st.errorText}>{error}</Text>
                <Pressable style={[st.btn, st.btnOutline]} onPress={load}>
                  <Text style={st.btnOutlineText}>Retry</Text>
                </Pressable>
              </View>
            ) : card ? (
              <>
                <VisitingCard card={card} template={card.template} width={Math.min(300, screenW - 48)} />
                <Text style={st.note}>Yeh card group me sabko dikhega (phone number ke saath).</Text>
                {incomplete && (
                  <View style={st.warn}>
                    <AlertTriangle size={15} color={colors.amberText} />
                    <Text style={st.warnText}>Designation / company khaali hai</Text>
                    <Pressable onPress={onEditCard} style={st.editBtn} accessibilityRole="button">
                      <Edit3 size={13} color={colors.brand} />
                      <Text style={st.editText}>Card edit karo</Text>
                    </Pressable>
                  </View>
                )}
              </>
            ) : null}

            <View style={st.actions}>
              <Pressable
                style={[st.btn, st.btnPrimary, (!card || loading || sending) && { opacity: 0.5 }]}
                disabled={!card || loading || sending}
                onPress={onConfirm}
                accessibilityRole="button"
              >
                {sending ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={st.btnPrimaryText}>Card bhejo</Text>}
              </Pressable>
              <Pressable style={[st.btn, st.btnOutline]} onPress={onClose} accessibilityRole="button">
                <Text style={st.btnOutlineText}>Cancel</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.cream, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    maxHeight: '88%', paddingBottom: 16,
  },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingTop: 16, paddingBottom: 8,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  body: { alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8, gap: 14 },
  note: { fontSize: 12, color: colors.muted2, textAlign: 'center' },
  warn: {
    alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6,
    backgroundColor: colors.amberBg, borderColor: colors.amberBorder, borderWidth: 1, borderRadius: radius.md, padding: 10,
  },
  warnText: { flex: 1, fontSize: 12, fontWeight: '700', color: colors.amberText },
  editBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.white,
    borderColor: `${colors.brand}55`, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 5,
  },
  editText: { fontSize: 12, fontWeight: '800', color: colors.brand },
  errorBox: { alignItems: 'center', gap: 10, marginVertical: 20 },
  errorText: { fontSize: 13, color: colors.redText, textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: 10 },
  btn: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingVertical: 12, paddingHorizontal: 18 },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  btnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnOutlineText: { color: colors.brand, fontWeight: '800', fontSize: 14 },
});
