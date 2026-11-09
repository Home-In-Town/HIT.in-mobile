// Bottom sheet for one tapped plot on the plot-layout viewer.
//
// Warm palette (task 15.2), matching VisitingCardBubble's sheet on main: cream
// sheet surface, the facts in a white card on a neutral (colors.line) border,
// brand-orange actions (one filled primary, the rest white with a soft orange
// outline). Only the status pill and the status picker use status colours,
// because those colours carry meaning (same rule as the Ready / urgency pills
// elsewhere): available green, booked/sold red, on-hold yellow.
//
// Previously the whole sheet was white, missing facts printed "—", a missing
// plot number printed "Plot ?", and the buttons / close icon were ~36-38 px
// tall. Now missing rows are left out (plotDetailRows) and every touch target
// is at least 44 px.
import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ActivityIndicator, Linking } from 'react-native';
import { MessageCircle, Phone, Send, Navigation, X, Pencil } from '../../icons';
import { colors, radius, spacing } from '../../theme';
import { waUrl } from '../../lib/phone';
import {
  PLOT_STATUSES, PLOT_STATUS_COLORS, plotDetailRows, plotSummaryText, plotTitle, hexWithAlpha,
} from '../../lib/plotLayout';
import type { LayoutPlot, PlotNotice, PlotStatus, PublicLayout } from '../../lib/plotLayout';
import type { StatusControlMode } from '../../lib/statusControl';

export const PLOT_STATUS_LABEL: Record<PlotStatus, string> = {
  available: 'Available',
  booked: 'Booked',
  sold: 'Sold',
  'on-hold': 'On hold',
};

/** Minimum touch target (Android/Material and the spec's 44 px rule). */
const TOUCH = 44;

interface Props {
  plot: LayoutPlot | null;
  layout: Pick<PublicLayout, 'projectName' | 'cta'>;
  /** From statusControlMode: the status control renders only in 'edit' (R9.17–R9.19). */
  statusMode: StatusControlMode;
  busy: boolean;
  /** Status / CTA feedback for this plot. Rendered here because the root toast is hidden under this Modal on Android. */
  notice?: PlotNotice | null;
  onClose: () => void;
  onChangeStatus: (plot: LayoutPlot, status: PlotStatus) => void;
  onLocate: (plot: LayoutPlot) => void;
  onError: (message: string) => void;
}

export default function PlotDetailSheet({ plot, layout, statusMode, busy, notice, onClose, onChangeStatus, onLocate, onError }: Props) {
  const [picking, setPicking] = useState(false);
  if (!plot) return null;

  const rows = plotDetailRows(plot);
  const summary = plotSummaryText(plot, layout.projectName);
  const wa = layout.cta.whatsappNumber;
  const call = layout.cta.callNumber;
  const open = (url: string, what: string) => Linking.openURL(url).catch(() => onError(`Could not open ${what}`));
  // Enquire is a fuller message than the bare WhatsApp text. There is no
  // server-side lead-capture endpoint (spec open item 3), so it hands off to
  // WhatsApp, or to SMS on the call number when no WhatsApp number exists.
  const enquiry = `Hi, I am interested in ${summary}. Please share price and availability.`;
  const enquire = () => {
    if (wa) open(waUrl(wa, enquiry), 'WhatsApp');
    else if (call) open(`sms:${call.replace(/[^0-9+]/g, '')}?body=${encodeURIComponent(enquiry)}`, 'messages');
  };
  const statusColor = PLOT_STATUS_COLORS[plot.status];
  const projectName = String(layout.projectName || '').trim();

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close plot details" />
      <View style={st.sheet}>
        <View style={st.handle} />
        <View style={st.head}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.title} numberOfLines={1}>{plotTitle(plot)}</Text>
            {!!projectName && <Text style={st.sub} numberOfLines={1}>{projectName}</Text>}
          </View>
          <View
            style={[st.pill, { backgroundColor: hexWithAlpha(statusColor, 0.15), borderColor: statusColor }]}
            accessibilityLabel={`Status ${PLOT_STATUS_LABEL[plot.status]}`}
          >
            <View style={[st.dot, { backgroundColor: statusColor }]} />
            <Text style={st.pillText}>{PLOT_STATUS_LABEL[plot.status]}</Text>
          </View>
          <Pressable onPress={onClose} style={st.close} accessibilityRole="button" accessibilityLabel="Close">
            <X size={18} color={colors.ink} />
          </Pressable>
        </View>

        {rows.length > 0 && (
          <View style={st.card}>
            {rows.map((r, i) => (
              <Row key={r.label} label={r.label} value={r.value} last={i === rows.length - 1} />
            ))}
          </View>
        )}

        {!!notice && (
          // Same live region + alert role as the root Toast, so TalkBack still
          // announces the result now that it shows here instead.
          <View
            style={[st.notice, notice.kind === 'error' ? st.noticeError : st.noticeSuccess]}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            <Text style={[st.noticeText, { color: notice.kind === 'error' ? colors.redText : colors.greenText }]}>{notice.message}</Text>
          </View>
        )}

        <View style={st.ctaRow}>
          {(!!wa || !!call) && (
            <Pressable style={[st.cta, st.ctaPrimary]} onPress={enquire} accessibilityRole="button" accessibilityLabel={`Enquire about ${summary}`}>
              <Send size={16} color={colors.white} />
              <Text style={st.ctaPrimaryText}>Enquire</Text>
            </Pressable>
          )}
          {!!wa && (
            <Pressable style={[st.cta, st.ctaOutline]} onPress={() => open(waUrl(wa, summary), 'WhatsApp')} accessibilityRole="button" accessibilityLabel={`WhatsApp about ${summary}`}>
              <MessageCircle size={16} color={colors.brand} />
              <Text style={st.ctaText}>WhatsApp</Text>
            </Pressable>
          )}
          {!!call && (
            <Pressable style={[st.cta, st.ctaOutline]} onPress={() => open(`tel:${call.replace(/[^0-9+]/g, '')}`, 'dialer')} accessibilityRole="button" accessibilityLabel={`Call about ${summary}`}>
              <Phone size={16} color={colors.brand} />
              <Text style={st.ctaText}>Call</Text>
            </Pressable>
          )}
          <Pressable style={[st.cta, st.ctaOutline]} onPress={() => onLocate(plot)} accessibilityRole="button" accessibilityLabel="Directions to this plot">
            <Navigation size={16} color={colors.brand} />
            <Text style={st.ctaText}>Locate</Text>
          </Pressable>
        </View>

        {statusMode === 'edit' && (
          picking ? (
            <View style={st.pickRow}>
              {PLOT_STATUSES.map(s => {
                const active = s === plot.status;
                return (
                  <Pressable
                    key={s}
                    disabled={busy}
                    onPress={() => { setPicking(false); if (!active) onChangeStatus(plot, s); }}
                    style={[st.pick, { borderColor: PLOT_STATUS_COLORS[s] }, active && { backgroundColor: hexWithAlpha(PLOT_STATUS_COLORS[s], 0.18) }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: busy }}
                    accessibilityLabel={`Set status ${PLOT_STATUS_LABEL[s]}`}
                  >
                    <View style={[st.dot, { backgroundColor: PLOT_STATUS_COLORS[s] }]} />
                    <Text style={st.pickText}>{PLOT_STATUS_LABEL[s]}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Pressable style={[st.editBtn, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Status badlo">
              {busy ? <ActivityIndicator size="small" color={colors.brand} /> : <Pencil size={16} color={colors.brand} />}
              <Text style={st.ctaText}>Status badlo</Text>
            </Pressable>
          )
        )}
      </View>
    </Modal>
  );
}

function Row({ label, value, last }: { label: string; value: string; last: boolean }) {
  return (
    <View style={[st.row, last && st.rowLast]}>
      <Text style={st.rowLabel}>{label}</Text>
      <Text style={st.rowValue}>{value}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    backgroundColor: colors.cream, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg, paddingBottom: 28, paddingTop: spacing.sm,
    borderWidth: 1, borderBottomWidth: 0, borderColor: colors.line,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.full, borderWidth: 1 },
  pillText: { fontSize: 12, fontWeight: '700', color: colors.ink },
  dot: { width: 10, height: 10, borderRadius: 5 },
  close: {
    width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, paddingHorizontal: spacing.md, backgroundColor: colors.white },
  row: { flexDirection: 'row', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, gap: spacing.md },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { width: 64, fontSize: 12, color: colors.muted2, fontWeight: '600' },
  rowValue: { flex: 1, fontSize: 13, color: colors.ink, fontWeight: '700' },
  ctaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  cta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: TOUCH, paddingHorizontal: 14, borderRadius: radius.md,
  },
  ctaPrimary: { backgroundColor: colors.brand },
  ctaOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  ctaText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  ctaPrimaryText: { fontSize: 13, fontWeight: '800', color: colors.white },
  editBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: spacing.md,
    minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1, borderColor: `${colors.brand}55`, backgroundColor: colors.brandTint,
  },
  pickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  pick: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, paddingHorizontal: 14,
    borderRadius: radius.full, borderWidth: 1.5, backgroundColor: colors.white,
  },
  pickText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  notice: { marginTop: spacing.md, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1 },
  noticeError: { backgroundColor: colors.redBg, borderColor: colors.redBorder },
  noticeSuccess: { backgroundColor: colors.greenBg, borderColor: colors.greenBorder },
  noticeText: { fontSize: 13, fontWeight: '700' },
});
