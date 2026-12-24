// Settings screen — account, profile, notifications and app info.
import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Linking, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  ChevronLeft, User, Bell, Shield, HelpCircle, FileText, Info,
  ChevronRight, LogOut,
} from '../../src/icons';
import { useAuth } from '../../src/lib/authContext';
import { colors } from '../../src/theme';
import { PageBackdrop, PhotoHeader, GradientCircle } from '../../src/components/AuthDecor';
import { AlertTriangle } from '../../src/icons';
import HoldToConfirmButton from '../../src/components/HoldToConfirmButton';
import { groupChatApi, pushApi } from '../../src/lib/api';
import { registerForPush, getPushStatus } from '../../src/lib/pushRegistration';
import { useToast } from '../../src/components/Toast';

// Warm card tokens (hardcoded to match the reference; near-white warm surfaces
// that intentionally sit a shade off the cream page background).
const CARD_BG = '#FFFFFF';
const CARD_LINE = colors.line;
const SUB = '#64718C';

function Row({ icon, label, sub, onPress, danger }: {
  icon: React.ReactNode; label: string; sub?: string; onPress?: () => void; danger?: boolean;
}) {
  return (
    <Pressable onPress={onPress} style={s.row}>
      <View style={[s.rowIcon, danger && { backgroundColor: '#FDE8E6' }]}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowLabel}>{label}</Text>
        {sub ? <Text style={s.rowSub}>{sub}</Text> : null}
      </View>
      <ChevronRight size={20} color={colors.brand} />
    </Pressable>
  );
}

// On/off for push notifications (new group messages). The server keeps the choice per account, so it
// follows the user across phones. Turning it on also asks for the Android permission if still needed.
function PushToggleRow() {
  const toast = useToast();
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [saving, setSaving] = React.useState(false);
  // Result of the last registration try; anything other than 'ok' is shown so a failure is visible.
  const [status, setStatus] = React.useState(getPushStatus());

  React.useEffect(() => {
    let alive = true;
    registerForPush().then(() => { if (alive) setStatus(getPushStatus()); }).catch(() => {});
    pushApi.getPreference().then((v) => { if (alive) setEnabled(v); }).catch(() => { if (alive) setEnabled(true); });
    return () => { alive = false; };
  }, []);

  const toggle = async (next: boolean) => {
    if (saving) return;
    setSaving(true);
    setEnabled(next);
    try {
      await pushApi.setPreference(next);
      if (next) {
        const ok = await registerForPush();
        if (!ok) toast.show('Allow notifications for HomeInTown in your phone settings to receive them.', 'info');
      }
    } catch (e: any) {
      setEnabled(!next);
      toast.show(e?.message || 'Could not save this setting', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={s.row}>
      <View style={s.rowIcon}><Bell size={24} color={colors.brand} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowLabel}>Push notifications</Text>
        <Text style={s.rowSub}>New messages in your groups</Text>
        {status !== 'ok' && status !== 'not started' ? <Text style={[s.rowSub, { color: colors.redText }]}>Status: {status}</Text> : null}
      </View>
      <Switch
        value={enabled !== false}
        disabled={enabled === null || saving}
        onValueChange={toggle}
        trackColor={{ false: colors.line, true: colors.brand }}
        thumbColor="#FFFFFF"
        accessibilityLabel="Push notifications"
      />
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <View style={s.sectionHead}>
      <View style={s.sectionBar} />
      <Text style={s.sectionLabel}>{children}</Text>
    </View>
  );
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, logout } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';
  const [restarting, setRestarting] = React.useState(false);

  // Admin-only "Restart Universal Group". The server re-checks the admin role;
  // this screen only decides whether the danger card is shown at all.
  const restartUniversal = async () => {
    if (restarting) return;
    setRestarting(true);
    try {
      const { cleared } = await groupChatApi.restartUniversalGroup();
      toast.show(`Universal Group restarted: ${cleared} message${cleared === 1 ? '' : 's'} cleared`, 'success');
    } catch (e: any) {
      toast.show(e?.message || 'Could not restart the Universal Group', 'error');
    } finally {
      setRestarting(false);
    }
  };

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <PageBackdrop />

      {/* Header */}
      <PhotoHeader height={64}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={s.backBtn}>
          <ChevronLeft size={26} color={colors.ink} />
        </Pressable>
        <Text style={s.title}>Settings</Text>
        <View style={{ width: 34 }} />
      </PhotoHeader>

      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: insets.bottom + 120 }} showsVerticalScrollIndicator={false}>
        {/* Profile card */}
        <Pressable onPress={() => router.push('/(dashboard)/profile' as any)} style={[s.card, s.profileCard]}>
          <GradientCircle size={74} letter={(user?.name || '?').charAt(0).toUpperCase()} fontSize={30} />
          <View style={{ flex: 1 }}>
            <Text style={s.profileName} numberOfLines={1}>{user?.name || 'User'}</Text>
            <Text style={s.profileRole}>{(user?.role || '').charAt(0).toUpperCase() + (user?.role || '').slice(1)}</Text>
          </View>
          <ChevronRight size={20} color={colors.brand} />
        </Pressable>

        {/* Account */}
        <View style={s.section}>
          <SectionLabel>ACCOUNT</SectionLabel>
          <View style={s.card}>
            <Row icon={<User size={24} color={colors.brand} />} label="Edit Profile" sub="Name, email, company" onPress={() => router.push('/(dashboard)/profile' as any)} />
            <View style={s.divider} />
            <Row icon={<Bell size={24} color={colors.brand} />} label="Notifications" sub="View your alerts" onPress={() => router.push('/(dashboard)/notifications' as any)} />
            <View style={s.divider} />
            <PushToggleRow />
          </View>
        </View>

        {/* Support & Legal */}
        <View style={s.section}>
          <SectionLabel>SUPPORT & LEGAL</SectionLabel>
          <View style={s.card}>
            <Row icon={<HelpCircle size={24} color={colors.brand} />} label="Help & Support" sub="homeintown.in" onPress={() => Linking.openURL('https://homeintown.in')} />
            <View style={s.divider} />
            <Row icon={<Shield size={24} color={colors.brand} />} label="Privacy Policy" onPress={() => Linking.openURL('https://homeintown.in/privacy')} />
            <View style={s.divider} />
            <Row icon={<FileText size={24} color={colors.brand} />} label="Terms of Service" onPress={() => Linking.openURL('https://homeintown.in/terms')} />
          </View>
        </View>

        {/* About (+ Sign out). App Version stays hardcoded '1.0.0' (not wired up). */}
        <View style={s.section}>
          <SectionLabel>ABOUT</SectionLabel>
          <View style={s.card}>
            <Row icon={<Info size={24} color={colors.brand} />} label="App Version" sub="1.0.0" />
            <View style={s.divider} />
            <Row icon={<LogOut size={24} color={colors.red} />} label="Sign Out" danger onPress={() => logout()} />
          </View>
        </View>

        {/* Danger zone: admins only, last on the page, all red. */}
        {isAdmin && (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <View style={[s.sectionBar, { backgroundColor: colors.red }]} />
              <Text style={[s.sectionLabel, { color: colors.redText }]}>DANGER ZONE · ADMIN</Text>
            </View>
            <View style={s.dangerCard}>
              <View style={s.dangerHead}>
                <View style={s.dangerIcon}><AlertTriangle size={24} color="#fff" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.dangerTitle}>Restart Universal Group</Text>
                  <Text style={s.dangerSub}>HIT Community · every user</Text>
                </View>
              </View>
              <Text style={s.dangerText}>
                This removes ALL messages and property cards from the Universal Group for EVERY user at once.
                Members and property groups stay. This cannot be undone from the app.
              </Text>
              <HoldToConfirmButton
                label="Hold 5 sec to restart"
                holdingLabel="Keep holding…"
                durationMs={5000}
                busy={restarting}
                onConfirm={restartUniversal}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  backBtn: { width: 34, padding: 2 },
  title: { flex: 1, textAlign: 'center', fontSize: 24, fontWeight: '800', color: colors.ink },
  card: {
    backgroundColor: CARD_BG, borderRadius: 20, borderWidth: 1, borderColor: CARD_LINE, overflow: 'hidden',
    shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2,
  },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, paddingVertical: 16 },
  profileName: { fontSize: 20, fontWeight: '800', color: colors.ink },
  profileRole: { fontSize: 14, color: SUB, fontWeight: '500', marginTop: 4 },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 2, marginTop: 6 },
  sectionBar: { width: 4, height: 16, borderRadius: 2, backgroundColor: colors.brand },
  sectionLabel: { fontSize: 14, fontWeight: '800', color: colors.ink, letterSpacing: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 14 },
  rowIcon: { width: 60, height: 52, borderRadius: 16, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 16.5, fontWeight: '800', color: colors.ink },
  rowSub: { fontSize: 13.5, color: SUB, marginTop: 3 },
  divider: { height: 1, backgroundColor: '#F4EADB', marginLeft: 92, marginRight: 16 },
  dangerCard: {
    backgroundColor: colors.redBg, borderRadius: 20, borderWidth: 2, borderColor: colors.red,
    padding: 16, gap: 12,
  },
  dangerHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  dangerIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: colors.red, alignItems: 'center', justifyContent: 'center' },
  dangerTitle: { fontSize: 17, fontWeight: '800', color: colors.redText },
  dangerSub: { fontSize: 12.5, color: colors.red, marginTop: 2, fontWeight: '600' },
  dangerText: { fontSize: 13.5, lineHeight: 19, color: colors.redText, fontWeight: '600' },
});
