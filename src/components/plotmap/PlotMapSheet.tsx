// PlotMapSheet: floating info card for one tapped plot on the booking map.
//
// Previous behaviour: a Modal bottom sheet with a dark full-screen backdrop, so the whole
// map was greyed and blocked until the sheet was closed. Now it is an absolutely
// positioned card with no backdrop: the map under it stays pannable and tappable (a tap
// on another plot updates the card, a tap on empty map closes it). Docked at the bottom,
// or at the bottom right on wide screens. Owner-side lists and the editor's plot edit
// sheet are separate components and unchanged.
//
// What it shows depends on who is looking (addendum 7 and fixture bookButtonCases):
//   public / broker : number, area, Available or "Booked / Sold", and a Book /
//                     Cancel / Login action. Never who booked it.
//   owner side      : the exact status, who booked it (name, company, phone),
//                     and Review requests / Mark sold / Release.
//
// Card style per project rule: white on a neutral border, brand-orange actions.
// Plain StyleSheet with theme tokens (no NativeWind).
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Phone, X } from '../../icons';
import { colors, radius, spacing } from '../../theme';
import {
  bookingAction,
  describePlotMapError,
  newIdempotencyKey,
  statusLabel,
  type ActionContext,
} from '../../lib/plotMap';
import {
  cancelBooking,
  createBooking,
  markPlotSold,
  PlotMapError,
  releasePlot,
} from '../../lib/plotMapApi';
import { isWideCard, WIDE_CARD_W } from '../../lib/plotMapCard';
import type { PlotMapPlot } from '../../types/plotmap';

type Props = {
  plot: PlotMapPlot;
  projectId: string;
  ctx: ActionContext;
  onClose: () => void;
  /** Called after any write, and after a 409, so the screen refetches the map. */
  onRefresh: () => void | Promise<void>;
  onLogin: () => void;
  onReviewRequests: (plotId: string) => void;
  /** Name of the sheet the plot is on. Passed only for a multi-sheet layout, so a single-sheet panel is unchanged. */
  sheetName?: string | null;
  /** Reports how much of the map the card covers, so the map can pan the plot clear of it. */
  onCover?: (c: { bottom: number; right: number }) => void;
};

const NOTE_MAX = 300;

const PILL: Record<string, { bg: string; border: string; text: string }> = {
  available: { bg: colors.greenBg, border: colors.greenBorder, text: colors.greenText },
  booked: { bg: colors.amberBg, border: colors.amberBorder, text: colors.amberText },
  sold: { bg: colors.slateBg, border: colors.slateBorder, text: colors.slateText },
  'on-hold': { bg: colors.amberBg, border: colors.amberBorder, text: colors.amberText },
};

function areaText(p: PlotMapPlot): string | null {
  if (!p.area) return null;
  const u = p.areaUnit === 'sqft' ? 'sq ft' : p.areaUnit === 'sqyd' ? 'sq yd' : 'sq m';
  return `${p.areaApprox ? '~' : ''}${p.area} ${u}`;
}

export default function PlotMapSheet({
  plot, projectId, ctx, onClose, onRefresh, onLogin, onReviewRequests, sheetName, onCover,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const wide = isWideCard(winW);
  const act = bookingAction(plot, ctx);
  const isPlot = plot.kind === 'plot';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noting, setNoting] = useState(false);
  // One key per tap of "Book request bhejo", kept only for retries of that tap
  // (addendum 8.3). Dropped when the sheet shows a different plot.
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    keyRef.current = null;
    setError(null);
    setNote('');
    setNoting(false);
  }, [plot.id]);

  const myRequest = (ctx.myRequests ?? []).find((r) => r.plotId === plot.id && r.status === 'pending');

  async function run(fn: () => Promise<unknown>, onKeyDone?: (newKey: boolean) => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onKeyDone?.(true);
      await onRefresh();
      return true;
    } catch (e) {
      const pe = e instanceof PlotMapError ? e : null;
      const d = describePlotMapError(pe?.status ?? 0, pe?.code, pe?.reason, pe?.message);
      setError(d.message);
      onKeyDone?.(d.newKey);
      // 409 and PLOT_NOT_FOUND: what is on screen is out of date, pull the real state.
      if (d.refresh) await onRefresh();
      if (pe?.code === 'UNAUTHENTICATED') onLogin();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendRequest() {
    if (!keyRef.current) keyRef.current = newIdempotencyKey();
    const key = keyRef.current;
    const ok = await run(
      () => createBooking(projectId, plot.id, key, note),
      (newKey) => { if (newKey) keyRef.current = null; },
    );
    if (ok) { setNoting(false); setNote(''); onClose(); }
  }

  function confirmOwner(kind: 'mark_sold' | 'release') {
    const num = plot.number ?? '';
    const sold = kind === 'mark_sold';
    Alert.alert(
      sold ? `Plot ${num} sold mark karein?` : `Plot ${num} release karein?`,
      sold
        ? 'Baaki pending requests auto-reject ho jayengi.'
        : 'Plot dobara Available ho jayega aur booker ko notification jayega.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: sold ? 'Sold mark karo' : 'Release karo',
          style: sold ? 'default' : 'destructive',
          onPress: () => {
            void run(() => (sold
              ? markPlotSold(projectId, plot.id, plot.statusVersion)
              : releasePlot(projectId, plot.id, plot.statusVersion)));
          },
        },
      ],
    );
  }

  const pill = PILL[plot.status ?? 'available'] ?? PILL.available;
  const area = areaText(plot);
  const booking = ctx.ownerSide ? plot.booking : null;

  return (
    <View
      style={[s.sheet, wide ? { right: spacing.md, width: WIDE_CARD_W } : { left: spacing.sm, right: spacing.sm }, { bottom: insets.bottom + spacing.sm, maxHeight: winH * 0.6 }]}
      onLayout={(e) => onCover?.({ bottom: wide ? 0 : e.nativeEvent.layout.height + insets.bottom + spacing.sm, right: wide ? WIDE_CARD_W + spacing.md : 0 })}
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
        <View style={s.headRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>
              {isPlot ? `Plot ${plot.number ?? '?'}` : (plot.label || 'Layout area')}
            </Text>
            {area ? <Text style={s.sub}>{area}</Text> : null}
            {sheetName ? <Text style={s.sub}>{sheetName}</Text> : null}
          </View>
          {isPlot && plot.status ? (
            <View style={[s.pill, { backgroundColor: pill.bg, borderColor: pill.border }]}>
              <Text style={[s.pillText, { color: pill.text }]}>{statusLabel(plot.status, ctx.ownerSide)}</Text>
            </View>
          ) : null}
          <Pressable onPress={onClose} hitSlop={10} style={s.closeBtn} accessibilityLabel="Close">
            <X size={20} color={colors.ink} />
          </Pressable>
        </View>

        {!isPlot ? <Text style={s.hint}>Ye bookable plot nahi hai.</Text> : null}

        {booking ? (
          <View style={s.card}>
            <Text style={s.cardLabel}>Booked by</Text>
            <Text style={s.cardName}>{booking.requester.name}</Text>
            {booking.requester.companyName ? <Text style={s.cardSub}>{booking.requester.companyName}</Text> : null}
            <Pressable
              style={s.callRow}
              onPress={() => Linking.openURL(`tel:${booking.requester.phone}`)}
              accessibilityRole="button"
              accessibilityLabel={`Call ${booking.requester.name}`}
            >
              <Phone size={15} color={colors.brand} />
              <Text style={s.callText}>{booking.requester.phone}</Text>
            </Pressable>
          </View>
        ) : null}

        {isPlot && ctx.ownerSide && (plot.pendingCount ?? 0) > 0 && plot.status === 'available' ? (
          <Text style={s.hint}>{plot.pendingCount} request pending hai.</Text>
        ) : null}

        {error ? <Text style={s.error}>{error}</Text> : null}

        {isPlot && noting ? (
          <View>
            <TextInput
              value={note}
              onChangeText={(t) => setNote(t.slice(0, NOTE_MAX))}
              placeholder="Note (optional), jaise client ka naam"
              placeholderTextColor={colors.muted}
              multiline
              style={s.input}
              maxLength={NOTE_MAX}
            />
            <View style={s.btnRow}>
              <Pressable style={[s.btn, s.btnGhost]} onPress={() => setNoting(false)} disabled={busy}>
                <Text style={s.btnGhostText}>Wapas</Text>
              </Pressable>
              <Pressable style={[s.btn, s.btnPrimary, busy && s.disabled]} onPress={sendRequest} disabled={busy}>
                {busy ? <ActivityIndicator color={colors.white} /> : <Text style={s.btnPrimaryText}>Request bhejo</Text>}
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={s.btnCol}>
            {act.action === 'request' ? (
              <Pressable style={[s.btn, s.btnPrimary]} onPress={() => setNoting(true)}>
                <Text style={s.btnPrimaryText}>{act.label}</Text>
              </Pressable>
            ) : null}
            {act.action === 'login_to_book' ? (
              <Pressable style={[s.btn, s.btnPrimary]} onPress={onLogin}>
                <Text style={s.btnPrimaryText}>{act.label}</Text>
              </Pressable>
            ) : null}
            {act.action === 'cancel_request' && myRequest ? (
              <Pressable
                style={[s.btn, s.btnGhost, busy && s.disabled]}
                disabled={busy}
                onPress={() => { void run(() => cancelBooking(projectId, myRequest.bookingId)); }}
              >
                {busy ? <ActivityIndicator color={colors.brand} /> : <Text style={s.btnGhostText}>{act.label}</Text>}
              </Pressable>
            ) : null}
            {act.action === 'approved' || act.action === 'unavailable' || act.action === 'not_eligible' ? (
              <View style={[s.btn, s.btnDisabled]}>
                <Text style={s.btnDisabledText}>{act.label}</Text>
              </View>
            ) : null}
            {act.ownerActions?.includes('review_requests') ? (
              <Pressable style={[s.btn, s.btnPrimary]} onPress={() => { onClose(); onReviewRequests(plot.id); }}>
                <Text style={s.btnPrimaryText}>{act.label}: dekho</Text>
              </Pressable>
            ) : null}
            {act.ownerActions?.includes('mark_sold') ? (
              <Pressable style={[s.btn, s.btnGhost, busy && s.disabled]} disabled={busy} onPress={() => confirmOwner('mark_sold')}>
                <Text style={s.btnGhostText}>Sold mark karo</Text>
              </Pressable>
            ) : null}
            {act.ownerActions?.includes('release') ? (
              <Pressable style={[s.btn, s.btnGhost, busy && s.disabled]} disabled={busy} onPress={() => confirmOwner('release')}>
                <Text style={s.btnGhostText}>Release karo (Available)</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  sheet: {
    position: 'absolute', backgroundColor: colors.white, borderRadius: radius.xl,
    borderWidth: 1, borderColor: colors.line, elevation: 8,
    shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
  },
  body: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 14, color: colors.muted2, marginTop: 2 },
  pill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.full, borderWidth: 1 },
  pillText: { fontSize: 12.5, fontWeight: '800' },
  closeBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.sm },
  hint: { fontSize: 13.5, color: colors.muted2 },
  error: { fontSize: 13.5, color: colors.redText, backgroundColor: colors.redBg, borderRadius: radius.md, padding: spacing.md },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: spacing.md, backgroundColor: colors.white },
  cardLabel: { fontSize: 12, fontWeight: '700', color: colors.muted2, textTransform: 'uppercase', letterSpacing: 0.4 },
  cardName: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 2 },
  cardSub: { fontSize: 13.5, color: colors.muted2 },
  callRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.sm },
  callText: { fontSize: 15, fontWeight: '700', color: colors.brand },
  input: {
    borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md,
    minHeight: 72, fontSize: 15, color: colors.ink, textAlignVertical: 'top',
  },
  btnRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  btnCol: { gap: spacing.sm },
  btn: { flex: 1, minHeight: 48, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontSize: 15.5, fontWeight: '800' },
  btnGhost: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.brand },
  btnGhostText: { color: colors.brand, fontSize: 15.5, fontWeight: '800' },
  btnDisabled: { backgroundColor: colors.slateBg, borderWidth: 1, borderColor: colors.slateBorder },
  btnDisabledText: { color: colors.slateText, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.6 },
});
