// BookingRequestCard: one booking request as the owner side reviews it.
//
// The owner needs to decide on who is asking, so the requester's profile is on
// the card itself (name, verified badge, company, designation, RERA number, city)
// with the phone as a tap-to-call row (D6b: the phone is always shown to the
// owner side). White card on a neutral border, brand-orange actions.
import React from 'react';
import { ActivityIndicator, Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { BadgeCheck, Clock, MapPin, Phone } from '../../icons';
import { colors, radius, spacing } from '../../theme';
import type { BookingForOwner } from '../../types/plotmap';

type Props = {
  booking: BookingForOwner;
  busy?: boolean;
  highlighted?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  onOpenPlot?: () => void;
};

const STATUS_STYLE: Record<string, { bg: string; border: string; text: string; label: string }> = {
  pending: { bg: colors.amberBg, border: colors.amberBorder, text: colors.amberText, label: 'Pending' },
  approved: { bg: colors.greenBg, border: colors.greenBorder, text: colors.greenText, label: 'Approved' },
  rejected: { bg: colors.redBg, border: colors.redBorder, text: colors.redText, label: 'Rejected' },
  cancelled: { bg: colors.slateBg, border: colors.slateBorder, text: colors.slateText, label: 'Cancelled' },
  expired: { bg: colors.slateBg, border: colors.slateBorder, text: colors.slateText, label: 'Expired' },
  released: { bg: colors.slateBg, border: colors.slateBorder, text: colors.slateText, label: 'Released' },
};

/** "2 din 4 ghante bacha" style countdown; empty once past. Exported for display only. */
export function timeLeftText(expiresAt: string, now = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return 'Expire ho gayi';
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `${Math.floor(h / 24)} din ${h % 24} ghante bacha`;
  if (h >= 1) return `${h} ghante bacha`;
  return `${Math.max(1, Math.floor(ms / 60_000))} min bacha`;
}

export default function BookingRequestCard({
  booking, busy, highlighted, onApprove, onReject, onOpenPlot,
}: Props) {
  const r = booking.requester;
  const st = STATUS_STYLE[booking.status] ?? STATUS_STYLE.pending;
  const pending = booking.status === 'pending';
  const sub = [r.designation, r.role && r.role !== 'agent' ? r.role : null].filter(Boolean).join(' \u00b7 ');

  return (
    <View style={[s.card, highlighted && s.cardHi]}>
      <View style={s.topRow}>
        <Pressable onPress={onOpenPlot} disabled={!onOpenPlot} accessibilityRole="button" accessibilityLabel={`Plot ${booking.plotNumber}`}>
          <Text style={s.plot}>Plot {booking.plotNumber}</Text>
        </Pressable>
        <View style={[s.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
          <Text style={[s.pillText, { color: st.text }]}>{st.label}</Text>
        </View>
      </View>

      <View style={s.who}>
        {r.profilePictureUrl ? (
          <Image source={{ uri: r.profilePictureUrl }} style={s.avatar} />
        ) : (
          <View style={[s.avatar, s.avatarFallback]}>
            <Text style={s.avatarInitial}>{(r.name || '?').charAt(0).toUpperCase()}</Text>
          </View>
        )}
        <View style={{ flex: 1 }}>
          <View style={s.nameRow}>
            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
            {/* Badge only when the server snapshot says verified; never inferred. */}
            {r.verified ? <BadgeCheck size={16} color={colors.verifiedBlue} /> : null}
          </View>
          {r.companyName ? <Text style={s.line} numberOfLines={1}>{r.companyName}</Text> : null}
          {sub ? <Text style={s.line} numberOfLines={1}>{sub}</Text> : null}
          {r.reraAgentNo ? <Text style={s.line}>RERA: {r.reraAgentNo}</Text> : null}
          {r.businessCity ? (
            <View style={s.cityRow}>
              <MapPin size={12} color={colors.muted2} />
              <Text style={s.line}>{r.businessCity}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <Pressable
        style={s.callRow}
        onPress={() => Linking.openURL(`tel:${r.phone}`)}
        accessibilityRole="button"
        accessibilityLabel={`Call ${r.name}`}
      >
        <Phone size={15} color={colors.brand} />
        <Text style={s.callText}>{r.phone}</Text>
      </Pressable>

      {booking.note ? <Text style={s.note}>"{booking.note}"</Text> : null}

      {pending ? (
        <View style={s.timeRow}>
          <Clock size={13} color={colors.muted2} />
          <Text style={s.time}>{timeLeftText(booking.expiresAt)}</Text>
        </View>
      ) : booking.decisionReason && booking.autoRejected ? (
        <Text style={s.time}>Auto-reject: plot kisi aur ko allot / sold ho gaya</Text>
      ) : null}

      {pending && (onApprove || onReject) ? (
        <View style={s.btnRow}>
          <Pressable style={[s.btn, s.btnGhost, busy && s.disabled]} disabled={busy} onPress={onReject}>
            <Text style={s.btnGhostText}>Reject</Text>
          </Pressable>
          <Pressable style={[s.btn, s.btnPrimary, busy && s.disabled]} disabled={busy} onPress={onApprove}>
            {busy ? <ActivityIndicator color={colors.white} /> : <Text style={s.btnPrimaryText}>Approve</Text>}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.white, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.line,
    padding: spacing.lg, gap: spacing.md,
  },
  cardHi: { borderColor: colors.brand, borderWidth: 2 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  plot: { fontSize: 18, fontWeight: '800', color: colors.ink },
  pill: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: radius.full, borderWidth: 1 },
  pillText: { fontSize: 12.5, fontWeight: '800' },
  who: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  avatarFallback: { backgroundColor: colors.night2, alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { fontSize: 20, fontWeight: '800', color: colors.brandDark },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 16.5, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  line: { fontSize: 13.5, color: colors.muted2, marginTop: 1 },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  callRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
    paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.full, borderWidth: 1, borderColor: colors.line,
  },
  callText: { fontSize: 15, fontWeight: '800', color: colors.brand },
  note: { fontSize: 14, color: colors.ink, fontStyle: 'italic' },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { fontSize: 13, color: colors.muted2 },
  btnRow: { flexDirection: 'row', gap: spacing.md },
  btn: { flex: 1, minHeight: 46, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontSize: 15.5, fontWeight: '800' },
  btnGhost: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.brand },
  btnGhostText: { color: colors.brand, fontSize: 15.5, fontWeight: '800' },
  disabled: { opacity: 0.6 },
});
