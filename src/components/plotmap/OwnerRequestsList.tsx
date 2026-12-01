// OwnerRequestsList: the owner-side review screen body (E17 list, E13 approve,
// E14 reject). Lives as a tab of the plot-map screen so an approve can repaint
// the map straight away through onChanged.
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Modal, Pressable, RefreshControl, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { colors, radius, spacing } from '../../theme';
import { describePlotMapError } from '../../lib/plotMap';
import {
  approveBooking, listOwnerBookings, PlotMapError, rejectBooking,
} from '../../lib/plotMapApi';
import type { BookingForOwner, BookingListStatus } from '../../types/plotmap';
import BookingRequestCard from './BookingRequestCard';

type Props = {
  projectId: string;
  /** Only requests for this plot (set when the owner taps "dekho" on a plot). */
  plotId?: string | null;
  highlightBookingId?: string | null;
  onClearPlot?: () => void;
  onChanged: () => void | Promise<void>;
  onOpenPlot?: (plotId: string) => void;
};

const FILTERS: Array<{ key: BookingListStatus; label: string }> = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'all', label: 'Sab' },
];

const REASON_MAX = 300;

export default function OwnerRequestsList({
  projectId, plotId, highlightBookingId, onClearPlot, onChanged, onOpenPlot,
}: Props) {
  const [filter, setFilter] = useState<BookingListStatus>('pending');
  const [items, setItems] = useState<BookingForOwner[]>([]);
  const [counts, setCounts] = useState<{ pending: number; approved: number }>({ pending: 0, approved: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<BookingForOwner | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await listOwnerBookings(projectId, {
        status: filter, plotId: plotId || undefined, limit: 50,
      });
      setItems(res.bookings);
      setCounts(res.counts);
      setError(null);
    } catch (e) {
      const pe = e instanceof PlotMapError ? e : null;
      setError(describePlotMapError(pe?.status ?? 0, pe?.code, pe?.reason, pe?.message).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId, filter, plotId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  async function act(b: BookingForOwner, fn: () => Promise<unknown>) {
    setBusyId(b.id);
    try {
      await fn();
    } catch (e) {
      const pe = e instanceof PlotMapError ? e : null;
      const d = describePlotMapError(pe?.status ?? 0, pe?.code, pe?.reason, pe?.message);
      Alert.alert('Nahi ho paya', d.message);
    } finally {
      setBusyId(null);
      // After a success and after a 409 alike: list and map both pull fresh state.
      await load();
      await onChanged();
    }
  }

  function confirmApprove(b: BookingForOwner) {
    Alert.alert(
      `Plot ${b.plotNumber} approve karein?`,
      `${b.requester.name} ko plot allot hoga. Baaki pending requests auto-reject ho jayengi.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Approve karo', onPress: () => { void act(b, () => approveBooking(projectId, b.id)); } },
      ],
    );
  }

  return (
    <View style={s.root}>
      <View style={s.chips}>
        {FILTERS.map((f) => {
          const on = f.key === filter;
          const n = f.key === 'pending' ? counts.pending : f.key === 'approved' ? counts.approved : null;
          return (
            <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{f.label}{n !== null ? ` (${n})` : ''}</Text>
            </Pressable>
          );
        })}
      </View>

      {plotId ? (
        <Pressable onPress={onClearPlot} style={s.plotBar}>
          <Text style={s.plotBarText}>Ek plot ki requests dikh rahi hain. Sab dekhne ke liye tap karo.</Text>
        </Pressable>
      ) : null}

      {error ? <Text style={s.error}>{error}</Text> : null}

      {loading ? (
        <ActivityIndicator color={colors.brand} style={{ marginTop: 32 }} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(b) => b.id}
          contentContainerStyle={s.list}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.brand} />
          }
          ListEmptyComponent={<Text style={s.empty}>Koi request nahi hai.</Text>}
          renderItem={({ item }) => (
            <BookingRequestCard
              booking={item}
              busy={busyId === item.id}
              highlighted={item.id === highlightBookingId}
              onApprove={() => confirmApprove(item)}
              onReject={() => { setReason(''); setRejecting(item); }}
              onOpenPlot={onOpenPlot ? () => onOpenPlot(item.plotId) : undefined}
            />
          )}
        />
      )}

      <Modal visible={!!rejecting} transparent animationType="fade" onRequestClose={() => setRejecting(null)}>
        <View style={s.modalWrap}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>Plot {rejecting?.plotNumber} ki request reject karein?</Text>
            <TextInput
              value={reason}
              onChangeText={(t) => setReason(t.slice(0, REASON_MAX))}
              placeholder="Wajah (optional)"
              placeholderTextColor={colors.muted}
              multiline
              style={s.input}
            />
            <View style={s.modalBtns}>
              <Pressable style={[s.mBtn, s.mGhost]} onPress={() => setRejecting(null)}>
                <Text style={s.mGhostText}>Wapas</Text>
              </Pressable>
              <Pressable
                style={[s.mBtn, s.mPrimary]}
                onPress={() => {
                  const b = rejecting;
                  setRejecting(null);
                  if (b) void act(b, () => rejectBooking(projectId, b.id, reason));
                }}
              >
                <Text style={s.mPrimaryText}>Reject karo</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  chips: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.full, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  chipTextOn: { color: colors.white },
  plotBar: { marginHorizontal: spacing.lg, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.night2 },
  plotBarText: { fontSize: 13, color: colors.brandDark, fontWeight: '700' },
  error: { marginHorizontal: spacing.lg, marginTop: spacing.sm, color: colors.redText, fontSize: 13.5 },
  list: { padding: spacing.lg, paddingBottom: 48 },
  empty: { textAlign: 'center', color: colors.muted2, marginTop: 40, fontSize: 15 },
  modalWrap: { flex: 1, backgroundColor: 'rgba(23,35,58,0.4)', justifyContent: 'center', padding: spacing['2xl'] },
  modalCard: { backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.xl, gap: spacing.md },
  modalTitle: { fontSize: 17, fontWeight: '800', color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md, minHeight: 72, textAlignVertical: 'top', fontSize: 15, color: colors.ink },
  modalBtns: { flexDirection: 'row', gap: spacing.md },
  mBtn: { flex: 1, minHeight: 46, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  mPrimary: { backgroundColor: colors.brand },
  mPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 15 },
  mGhost: { borderWidth: 1, borderColor: colors.brand, backgroundColor: colors.white },
  mGhostText: { color: colors.brand, fontWeight: '800', fontSize: 15 },
});
