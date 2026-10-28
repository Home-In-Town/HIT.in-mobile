// UGC moderation: Settings → Blocked users.
//
// Blocking is new (Google Play requires it for chat apps), and a block with no
// way to see or undo it would be a trap. The list is the shared block-list
// store (src/lib/blockList.ts), so an unblock here also brings that person's
// messages back in any open chat. A plain screen, not a Modal, so the unblock
// confirm can be an Alert and the result a toast (both visible here).
import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ChevronLeft, UserMinus } from '../../src/icons';
import { useBlockList, loadBlocks, unblockUser } from '../../src/lib/blockList';
import type { BlockEntry } from '../../src/lib/moderationApi';
import { blockErrorMessage } from '../../src/lib/moderation';
import { useToast } from '../../src/components/Toast';
import { colors } from '../../src/theme';

export default function BlockedUsersScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const snap = useBlockList();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // loadBlocks never throws: a 404 marks the store `unsupported`; a network
  // error leaves it as it was, so "not loaded after an attempt" is the error.
  const refresh = useCallback(async () => {
    await loadBlocks(true);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const confirmUnblock = (b: BlockEntry) => {
    const name = b.name || 'User';
    Alert.alert(`Unblock ${name}?`, 'Aap unke messages phir se dekhenge aur woh aapko message kar sakenge.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unblock',
        onPress: async () => {
          setBusyId(b.userId);
          try {
            await unblockUser(b.userId);
            toast.success(`${name} ko unblock kar diya`);
          } catch (e) {
            toast.error(blockErrorMessage(e, 'unblock'));
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  };

  const renderItem = ({ item: b }: { item: BlockEntry }) => (
    <View style={s.row}>
      <View style={s.avatar}><Text style={s.avatarText}>{(b.name || '?').charAt(0).toUpperCase()}</Text></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.name} numberOfLines={1}>{b.name || 'User'}</Text>
        {!!(b.role || b.companyName) && (
          <Text style={s.meta} numberOfLines={1}>{[b.role, b.companyName].filter(Boolean).join(' · ')}</Text>
        )}
      </View>
      <Pressable
        onPress={() => confirmUnblock(b)}
        disabled={busyId === b.userId}
        style={[s.unblockBtn, busyId === b.userId && { opacity: 0.5 }]}
        accessibilityRole="button"
        accessibilityLabel={`Unblock ${b.name || 'user'}`}
      >
        {busyId === b.userId ? <ActivityIndicator size="small" color={colors.brand} /> : <Text style={s.unblockText}>Unblock</Text>}
      </Pressable>
    </View>
  );

  let body: React.ReactNode;
  if (loading && !snap.loaded) {
    body = <View style={s.center}><ActivityIndicator color={colors.brand} size="large" /></View>;
  } else if (snap.unsupported) {
    body = <View style={s.center}><Text style={s.emptyText}>Yeh feature server update ke baad available hoga</Text></View>;
  } else if (!snap.loaded) {
    body = (
      <View style={s.center}>
        <Text style={s.emptyText} accessibilityRole="alert">Blocked users load nahi ho paye. Internet check karke dobara try karein.</Text>
        <Pressable style={s.retryBtn} onPress={() => { setLoading(true); refresh(); }} accessibilityRole="button">
          <Text style={s.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <FlatList
        data={snap.entries as BlockEntry[]}
        keyExtractor={b => b.userId}
        renderItem={renderItem}
        contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: insets.bottom + 24, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); refresh(); }} tintColor={colors.brand} />}
        ListEmptyComponent={
          <View style={s.empty}>
            <UserMinus size={30} color={colors.muted} />
            <Text style={s.emptyText}>Aapne kisi ko block nahi kiya hai</Text>
          </View>
        }
      />
    );
  }

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={{ padding: 2 }} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <Text style={s.title}>Blocked users</Text>
        <View style={{ width: 28 }} />
      </View>
      {body}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 60 },
  emptyText: { fontSize: 13.5, color: colors.muted2, textAlign: 'center' },
  retryBtn: { minHeight: 44, paddingHorizontal: 20, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.brand },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  name: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 11, color: colors.muted2, marginTop: 1 },
  unblockBtn: { minHeight: 36, minWidth: 84, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.brand },
  unblockText: { fontSize: 12.5, fontWeight: '700', color: colors.brand },
});
