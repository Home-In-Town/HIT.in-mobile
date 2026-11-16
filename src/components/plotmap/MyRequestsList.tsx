// MyRequestsList: a broker's own requests on this project (E18) with Cancel for
// pending ones. A broker sees only their own requests (D7a), never other brokers'.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../../theme';
import { describePlotMapError } from '../../lib/plotMap';
import { cancelBooking, listMyBookings, PlotMapError } from '../../lib/plotMapApi';
import type { BookingForRequester } from '../../types/plotmap';
import { timeLeftText } from './BookingRequestCard';

type Props = {
  projectId: string;
  /** Bump to reload after a request is created elsewhere on the screen. */
  reloadKey: number;
  onChanged: () => void | Promise<void>;
  onOpenPlot: (plotId: string) => void;
};

const LABEL: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Reject hui',
  cancelled: 'Cancel ki',
  expired: 'Expire',
  released: 'Release hui',
};

export default function MyRequestsList({ projectId, reloadKey, onChanged, onOpenPlot }: Props) {
  const [items, setItems] = useState<BookingForRequester[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listMyBookings(projectId, 1, 50);
      setItems(res.bookings);
    } catch {
      // keep the previous list; pull-to-refresh retries
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  async function cancel(b: BookingForRequester) {
    setBusyId(b.id);
    try {
      await cancelBooking(projectId, b.id);
    } catch (e) {
      const pe = e instanceof PlotMapError ? e : null;
      Alert.alert('Nahi ho paya', describePlotMapError(pe?.status ?? 0, pe?.code, pe?.reason, pe?.message).message);
    } finally {
      setBusyId(null);
      await load();
      await onChanged();
    }
  }

  if (loading) return <ActivityIndicator color={colors.brand} style={{ marginTop: 32 }} />;

  return (
    <FlatList
      data={items}
      keyExtractor={(b) => b.id}
      contentContainerStyle={s.list}
      ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.brand} />}
      ListEmptyComponent={<Text style={s.empty}>Aapne abhi koi request nahi bheji.</Text>}
      renderItem={({ item }) => (
        <View style={s.card}>
          <View style={s.row}>
            <Pressable onPress={() => onOpenPlot(item.plotId)}>
              <Text style={s.plot}>Plot {item.plotNumber}</Text>
            </Pressable>
            <Text style={s.status}>{LABEL[item.status] ?? item.status}</Text>
          </View>
          {item.status === 'pending' ? <Text style={s.sub}>{timeLeftText(item.expiresAt)}</Text> : null}
          {item.note ? <Text style={s.sub}>"{item.note}"</Text> : null}
          {item.status === 'pending' ? (
            <Pressable
              style={[s.btn, busyId === item.id && { opacity: 0.6 }]}
              disabled={busyId === item.id}
              onPress={() => { void cancel(item); }}
            >
              {busyId === item.id ? <ActivityIndicator color={colors.brand} /> : <Text style={s.btnText}>Request cancel karo</Text>}
            </Pressable>
          ) : null}
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { padding: spacing.lg, paddingBottom: 48 },
  empty: { textAlign: 'center', color: colors.muted2, marginTop: 40, fontSize: 15 },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: radius.xl, padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plot: { fontSize: 17, fontWeight: '800', color: colors.ink },
  status: { fontSize: 13.5, fontWeight: '800', color: colors.brandDark },
  sub: { fontSize: 13.5, color: colors.muted2 },
  btn: { minHeight: 44, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: colors.brand, fontWeight: '800', fontSize: 15 },
});
