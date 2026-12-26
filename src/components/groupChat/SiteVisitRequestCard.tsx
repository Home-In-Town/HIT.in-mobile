// The card for a member's site visit request, shown in the builder group and the property group.
// A child component (not inline in MessageBubble) because it keeps its own "accepting" state and
// MessageBubble runs hooks after early returns, where a new hook would break the order.
// Palette: white card on a neutral border; brand accent while open, green once accepted.
import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Calendar, CheckCircle2 } from '../../icons';
import { colors } from '../../theme';
import type { SiteVisitRequestView } from '../../lib/groupChat/siteVisitRequestCard';

export default function SiteVisitRequestCard({ view, onAccept, onOpenProperty }: {
  view: SiteVisitRequestView;
  /** Resolves when the accept finished (success or a handled error). Present for Pickers. */
  onAccept?: (requestId: string) => Promise<void> | void;
  onOpenProperty?: (projectId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const accent = view.accepted ? colors.greenText : colors.brand;

  const accept = async () => {
    if (busy || !onAccept) return;
    setBusy(true);
    try { await onAccept(view.requestId); } finally { setBusy(false); }
  };

  return (
    <View style={[st.wrap, { alignSelf: 'center' }]}>
      <Pressable
        onPress={() => view.projectId && onOpenProperty?.(view.projectId)}
        style={st.card}
        accessibilityRole="button"
        accessibilityLabel={view.accessibility}
      >
        <View style={st.headerRow}>
          {view.accepted ? <CheckCircle2 size={15} color={accent} /> : <Calendar size={15} color={accent} />}
          <Text style={[st.tag, { color: accent }]} numberOfLines={1}>{view.tag}</Text>
        </View>
        <Text style={st.project} numberOfLines={1}>{view.project}</Text>
        <Text style={st.sub} numberOfLines={2}>{view.headline}</Text>
        {view.when ? <Text style={[st.when, { color: accent }]}>{view.when}</Text> : null}
        {view.acceptedLine ? <Text style={[st.accepted, { color: colors.greenText }]}>{view.acceptedLine}</Text> : null}
      </Pressable>
      {view.showAccept && onAccept ? (
        <Pressable
          style={[st.acceptBtn, busy && { opacity: 0.6 }]}
          disabled={busy}
          onPress={accept}
          accessibilityRole="button"
          accessibilityLabel="Accept site visit"
        >
          {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={st.acceptText}>Accept</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

// Explicit margins, no `gap` (see MessageBubble's visit card for why).
const st = StyleSheet.create({
  wrap: { width: '92%', maxWidth: 380, minWidth: 0 },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 9 },
  headerRow: { flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  tag: { flexShrink: 1, fontSize: 10, fontWeight: '800', letterSpacing: 0.2, marginLeft: 5 },
  project: { fontSize: 13, fontWeight: '800', color: colors.ink, marginTop: 4 },
  sub: { fontSize: 11, color: colors.muted2, marginTop: 1 },
  when: { fontSize: 11, fontWeight: '700', marginTop: 3 },
  accepted: { fontSize: 11, fontWeight: '700', marginTop: 3 },
  acceptBtn: { marginTop: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand, borderRadius: 10, paddingVertical: 9 },
  acceptText: { color: colors.white, fontWeight: '800', fontSize: 13 },
});
