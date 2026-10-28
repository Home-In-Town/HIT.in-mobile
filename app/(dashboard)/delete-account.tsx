// UGC moderation: Settings → Delete account (design §9.7).
//
// There was no way to delete an account before; Google Play requires it in-app
// for any app that creates accounts. The screen explains what is deleted, what
// is kept and why, and the timeline — all rendered from accountDeletionText.ts,
// the same lines the public web page carries, so the two cannot drift. The user
// re-enters their MPIN and the SERVER verifies it.
//
// A screen, not a Modal: the root is a KeyboardAvoidingView padded with the
// safe-area insets (edge-to-edge, targetSdk 36), and the confirm can be an
// Alert and the results toasts, all visible here.
//
// POST /auth/delete-account is not on today's production backend, so a 404
// "Route not found" shows the support-email fallback and nothing else happens.
import React, { useState } from 'react';
import {
  View, Text, TextInput, Pressable, ScrollView, KeyboardAvoidingView, Platform,
  StyleSheet, ActivityIndicator, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { ChevronLeft, Trash2, AlertTriangle } from '../../src/icons';
import { useAuth } from '../../src/lib/authContext';
import { useToast } from '../../src/components/Toast';
import { colors } from '../../src/theme';
import { accountApi } from '../../src/lib/moderationApi';
import {
  classifyDeleteAccountError, deleteAccountSuccessOutcome, deleteAccountSuccessMessage, DeleteAccountOutcome,
} from '../../src/lib/moderation';
import { runLocalAccountCleanup } from '../../src/lib/accountDeletion';
import { DELETED_ITEMS, KEPT_ITEMS, TIMELINE_ITEMS, BilingualLine } from '../../src/lib/accountDeletionText';
import { tokenStorage } from '../../src/lib/storage';
import { disconnectSocket } from '../../src/lib/socket';
import { clearSessionCaches } from '../../src/lib/api';
import { clearBlockList } from '../../src/lib/blockList';
import { AVATAR_DIR } from '../../src/lib/groupChat/avatars';

function Section({ title, items }: { title: string; items: readonly BilingualLine[] }) {
  return (
    <View style={s.card}>
      <Text style={s.sectionTitle} accessibilityRole="header">{title}</Text>
      {items.map((it, i) => (
        <View key={i} style={s.item}>
          <Text style={s.bullet}>{i + 1}.</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.hi}>{it.hi}</Text>
            <Text style={s.en}>{it.en}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export default function DeleteAccountScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const { logout, resetSession } = useAuth();
  const [mpin, setMpin] = useState('');
  const [busy, setBusy] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const mpinValid = /^\d{4,6}$/.test(mpin);

  const finishDeleted = async (phoneReleased: boolean) => {
    // Never throws; each failed step is logged by name only.
    await runLocalAccountCleanup({
      disconnectSocket,
      clearToken: () => tokenStorage.clear(),
      removeKeys: keys => AsyncStorage.multiRemove(keys),
      deleteAvatarDir: () => FileSystem.deleteAsync(AVATAR_DIR, { idempotent: true }),
      clearCaches: clearSessionCaches,
      clearBlockList,
      resetSession,
    });
    toast.success(deleteAccountSuccessMessage(phoneReleased));
    router.replace('/login');
  };

  const handleOutcome = async (o: DeleteAccountOutcome) => {
    switch (o.kind) {
      case 'deleted':
        await finishDeleted(o.phoneReleased);
        return;
      case 'session':
        // The token is dead. logout() (not resetSession) so the SecureStore
        // token is cleared too and does not survive to the next cold start.
        await logout();
        toast.error(o.message);
        router.replace('/login');
        return;
      case 'wrong_mpin':
        setInlineError(o.message);
        toast.error(o.message);
        return;
      default:
        setInlineError(o.message);
        toast.error(o.message);
    }
  };

  const doDelete = async () => {
    if (busy || !mpinValid) return;
    setBusy(true);
    setInlineError(null);
    let outcome: DeleteAccountOutcome;
    try {
      const res = await accountApi.deleteAccount(mpin);
      outcome = deleteAccountSuccessOutcome(res);
    } catch (e) {
      outcome = classifyDeleteAccountError(e);
    }
    try {
      await handleOutcome(outcome);
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (busy || !mpinValid) return;
    Alert.alert('Account delete karein?', 'Yeh wapas nahi hoga.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { doDelete(); } },
    ]);
  };

  return (
    <KeyboardAvoidingView
      style={[s.root, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={s.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={{ padding: 2 }} disabled={busy} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <Text style={s.title}>Delete account</Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        <View style={s.warn}>
          <AlertTriangle size={18} color={colors.redText} />
          <Text style={s.warnText}>Account delete karne ke baad yeh wapas nahi hoga. / Deleting your account cannot be undone.</Text>
        </View>

        <Section title="Kya delete hoga / What is deleted" items={DELETED_ITEMS} />
        <Section title="Kya rakha jayega aur kyun / What is kept and why" items={KEPT_ITEMS} />
        <Section title="Timeline" items={TIMELINE_ITEMS} />

        <View style={s.card}>
          <Text style={s.label} nativeID="mpinLabel">MPIN daalein</Text>
          <TextInput
            value={mpin}
            onChangeText={v => { setMpin(v.replace(/\D/g, '').slice(0, 6)); setInlineError(null); }}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            editable={!busy}
            placeholder="••••"
            placeholderTextColor={colors.muted}
            style={[s.input, !!inlineError && { borderColor: colors.redText }]}
            accessibilityLabel="MPIN daalein"
            accessibilityLabelledBy="mpinLabel"
          />
          {inlineError ? (
            <Text style={s.error} accessibilityLiveRegion="polite" accessibilityRole="alert">{inlineError}</Text>
          ) : null}
          <Pressable
            onPress={confirm}
            disabled={!mpinValid || busy}
            style={[s.deleteBtn, (!mpinValid || busy) && { opacity: 0.5 }]}
            accessibilityRole="button"
            accessibilityLabel="Account delete karein"
            accessibilityState={{ disabled: !mpinValid || busy, busy }}
          >
            {busy ? <ActivityIndicator color="#fff" /> : (
              <>
                <Trash2 size={16} color="#fff" />
                <Text style={s.deleteText}>Account delete karein</Text>
              </>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  warn: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: colors.redBg, borderWidth: 1, borderColor: colors.redBorder, borderRadius: 14, padding: 12 },
  warnText: { flex: 1, fontSize: 12.5, color: colors.redText, fontWeight: '600', lineHeight: 18 },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 10 },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: colors.ink },
  item: { flexDirection: 'row', gap: 8 },
  bullet: { fontSize: 12.5, fontWeight: '700', color: colors.muted2, width: 16 },
  hi: { fontSize: 12.5, color: colors.ink, lineHeight: 18 },
  // muted2, not muted: muted is too light for body text contrast.
  en: { fontSize: 11.5, color: colors.muted2, lineHeight: 16, marginTop: 2 },
  label: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16, color: colors.ink, backgroundColor: colors.cream, letterSpacing: 4 },
  error: { fontSize: 12.5, color: colors.redText, fontWeight: '600' },
  deleteBtn: { flexDirection: 'row', gap: 8, minHeight: 48, borderRadius: 12, backgroundColor: colors.red, alignItems: 'center', justifyContent: 'center' },
  deleteText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
