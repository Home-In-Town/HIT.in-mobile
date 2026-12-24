// Custom slide-in sidebar (drawer) — replaces the bottom tab bar.
// Doesn't depend on react-native-reanimated (uses Animated API).
// Matches the website's left sidebar navigation.

import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, Pressable, StyleSheet, Animated, Dimensions,
  ScrollView, Image, Linking, Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePathname, useRouter } from 'expo-router';
// Zap, MessageSquare and Clock were dropped with the four NAV_ITEMS entries
// below — nothing else in this file used them. `Users` is kept: it is still the
// footer Team row's icon and the Team-for-developers modal's icon, not a nav
// entry's.
import {
  LayoutDashboard, Building2, BarChart3, ShoppingBag,
  Users, Bell, User, Building, LogOut,
  X, Shield, Settings, CreditCard, FileText, ChevronRight,
} from '../icons';
import { useAuth } from '../lib/authContext';
import { colors } from '../theme';
import BrandName from './BrandName';
import { visibleNavItems } from '../lib/navItems';

// Rebrand: the sidebar brand header now shows the real Portal Home house logo
// (assets/logo.png, transparent PNG rasterised from the brand SVG) instead of
// the generic lucide Home glyph. Text label stays.
const LOGO = require('../../assets/logo.png');

const { width: SCREEN_W } = Dimensions.get('window');
const DRAWER_W = Math.min(300, SCREEN_W * 0.8);

// Four entries were removed from this list at the user's request:
//   AI Lead Matching → /(dashboard)/lead-matching
//   Chat             → /(dashboard)/chat
//   Field Team       → /(dashboard)/employees
//   Archive          → /(dashboard)/archive
//
// NAV ENTRIES ONLY. No route file was deleted and app/(dashboard)/_layout.tsx is
// untouched, so all four screens still exist and still resolve — they simply have
// no navigation path from this drawer any more. A repo-wide search found no other
// router.push to any of them, so that is the full picture, and it is the input to
// the pending dead-code cleanup rather than something to act on here.
//
// `lead-matching.tsx` in particular MUST STAY: crm.tsx imports it and renders it
// as the AI Leads tab, so deleting the file would break the Overview screen even
// though its route is now unreachable. 
//
// `Field Check-in` entry removed — the field screen (/(dashboard)/field) is
// no longer routed to automatically; employee role does not exist after DB migration.
// Which entries exist and who sees them lives in src/lib/navItems.ts (pure, tested).
// Previous behaviour: the list was inline here with Marketplace limited to
// admin/builder/captain. Only the icons stay here so the lib file needs no RN imports.
const NAV_ICONS: Record<string, any> = {
  Overview: LayoutDashboard, Projects: Building2, Marketplace: ShoppingBag, Analytics: BarChart3,
  Organizations: Building, Users: Shield, 'My Card': CreditCard,
  'My Quotations': FileText, Notifications: Bell, Profile: User,
};

interface Props {
  open: boolean;
  onClose: () => void;
  unread?: number;
}

export default function Sidebar({ open, onClose, unread = 0 }: Props) {
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const role = user?.role ?? 'user';
  const [showTeamDev, setShowTeamDev] = useState(false);

  const openTeam = () => {
    if (role === 'user') {
      setShowTeamDev(true);
    } else {
      onClose();
      Linking.openURL('https://www.oneemployee.in/');
    }
  };

  const slideX = useRef(new Animated.Value(-DRAWER_W)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (open) {
      Animated.parallel([
        Animated.timing(slideX, { toValue: 0, duration: 240, useNativeDriver: true }),
        Animated.timing(backdropOpacity, { toValue: 1, duration: 240, useNativeDriver: true }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(slideX, { toValue: -DRAWER_W, duration: 200, useNativeDriver: true }),
        Animated.timing(backdropOpacity, { toValue: 0, duration: 200, useNativeDriver: true }),
      ]).start();
    }
  }, [open]);

  const items = visibleNavItems(role).map(it => ({ ...it, icon: NAV_ICONS[it.label] }));

  // BUG-17: rapid double-taps on a sidebar item were calling router.push twice
  // because onClose + setTimeout let the second tap through before the route
  // settled. The 60 ms lock window matches the delay below, so a second tap in
  // that window is a no-op.
  const navLockRef = useRef(false);
  const navigate = (route: string) => {
    if (navLockRef.current) return;
    navLockRef.current = true;
    onClose();
    // small delay so the close animation feels smooth
    setTimeout(() => { router.push(route as any); navLockRef.current = false; }, 60);
  };

  // BUG-29: previously used pathname.includes(seg) which substring-matched —
  // e.g. the 'crm' segment lit up for 'crm-leads' because 'crm-leads'.includes('crm')
  // is true. Now compares the last path segment exactly so only the exact route
  // is highlighted.
  const isActive = (route: string) => {
    if (!pathname) return false;
    const seg = route.split('/').pop();
    const last = pathname.split('/').filter(Boolean).pop();
    return !!seg && seg === last;
  };

  const initial = (user?.name || '?').charAt(0).toUpperCase();

  // BUG-37: the early `if (!open) return` below used to unmount the whole tree
  // on close, so the open animation had no surface to animate FROM and the
  // sidebar popped in instantly. The drawer is now always mounted; while closed
  // it sits translated off-screen at opacity 0 and the outer container blocks
  // all touches, so staying mounted costs nothing interaction-wise.
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      {/* Backdrop */}
      <Animated.View style={[st.backdrop, { opacity: backdropOpacity }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>

      {/* Drawer */}
      <Animated.View
        style={[
          st.drawer,
          { width: DRAWER_W, paddingTop: insets.top, transform: [{ translateX: slideX }] },
        ]}
      >

        {/* Brand header */}
        <View style={st.brandHeader}>
          <View style={st.brandRow}>
            <Image source={LOGO} style={st.logoBox} resizeMode="contain" />
            <View>
              <BrandName style={st.brandName} />
              <Text style={st.brandSub}>Sales Intelligence</Text>
            </View>
          </View>
          {/* Icon-only close: label/role so TalkBack does not read "button, unlabeled". */}
          <Pressable onPress={onClose} style={st.closeBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close menu">
            <X size={18} color={colors.muted2} />
          </Pressable>
        </View>

        {/* User card */}
        <View style={st.userCard}>
          {user?.businessLogoUrl ? (
            <Image source={{ uri: user.businessLogoUrl }} style={st.userAvatar} />
          ) : (
            <View style={st.userAvatarFallback}>
              <Text style={st.userAvatarText}>{initial}</Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={st.userName} numberOfLines={1}>{user?.name || 'User'}</Text>
            <Text style={st.userRole}>{role.charAt(0).toUpperCase() + role.slice(1)}</Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </View>

        {/* Nav items */}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 8 }}>
          <Text style={st.sectionLabel}>MENU</Text>
          {items.map(item => {
            const active = isActive(item.route);
            const Icon = item.icon;
            return (
              <Pressable
                key={item.route}
                onPress={() => navigate(item.route)}
                style={[st.navItem, active && st.navItemActive]}
              >
                {active && <View style={st.navActiveBar} />}
                <Icon size={20} color={colors.brand} />
                <Text style={[st.navLabel, active && st.navLabelActive]}>{item.label}</Text>
                {item.route.includes('notifications') && unread > 0 && (
                  <View style={st.navBadge}>
                    <Text style={st.navBadgeText}>{unread > 9 ? '9+' : unread}</Text>
                  </View>
                )}
                <ChevronRight size={16} color={active ? colors.brand : colors.muted} />
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Team + Settings + Sign out */}
        <View style={[st.footer, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable onPress={openTeam} style={st.settingsBtn}>
            <Users size={18} color={colors.brand} />
            <Text style={st.settingsText}>Team</Text>
            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
          <Pressable onPress={() => navigate('/(dashboard)/settings')} style={st.settingsBtn}>
            <Settings size={18} color={colors.brand} />
            <Text style={st.settingsText}>Settings</Text>
            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
          <Pressable onPress={() => { onClose(); setTimeout(() => logout(), 100); }} style={st.signOut}>
            <LogOut size={18} color={colors.red} />
            <Text style={st.signOutText}>Sign Out</Text>
            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
        </View>
      </Animated.View>

      {/* Team — under development popup (user role only) */}
      <Modal visible={showTeamDev} transparent animationType="fade" onRequestClose={() => setShowTeamDev(false)}>
        <Pressable style={st.devOverlay} onPress={() => setShowTeamDev(false)}>
          <Pressable style={st.devCard} onPress={() => {}}>
            <View style={st.devIcon}><Users size={26} color={colors.brand} /></View>
            <Text style={st.devTitle}>Team — Coming Soon</Text>
            <Text style={st.devMsg}>This feature is under development. We'll notify you once your team workspace is ready.</Text>
            <Pressable style={st.devBtn} onPress={() => setShowTeamDev(false)}>
              <Text style={st.devBtnText}>Got it</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)' },
  drawer: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    backgroundColor: colors.cream,
    borderRightWidth: 1, borderRightColor: colors.line,
    shadowColor: '#000', shadowOffset: { width: 4, height: 0 },
    shadowOpacity: 0.15, shadowRadius: 16, elevation: 24,
  },
  brandHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 16,
    borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // Rebrand: was a 40x40 brand-coloured box holding a white Home glyph. Now the
  // transparent house-logo image itself; nothing sits behind it, so no bg colour.
  logoBox: { width: 38, height: 38, borderRadius: 10 },
  logoLetter: { color: '#fff', fontWeight: '800', fontSize: 19 },
  brandName: { fontSize: 15, fontWeight: '800', color: colors.ink },
  brandSub: { fontSize: 9, color: colors.brand, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  closeBtn: { padding: 6, borderRadius: 8, backgroundColor: colors.slateBg },
  userCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 16, marginTop: 14, marginBottom: 6,
    padding: 12, borderRadius: 14,
    backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line,
  },
  userAvatar: { width: 44, height: 44, borderRadius: 22 },
  userAvatarFallback: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  userAvatarText: { color: '#fff', fontWeight: '800', fontSize: 17 },
  userName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  userRole: { fontSize: 11, color: colors.brand, fontWeight: '600', marginTop: 1 },
  sectionLabel: { fontSize: 9, fontWeight: '800', color: colors.muted, letterSpacing: 1, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 6 },
  navItem: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingHorizontal: 20, paddingVertical: 13,
    marginHorizontal: 0, overflow: 'hidden',
  },
  navItemActive: { backgroundColor: colors.primaryLight },
  navActiveBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: colors.brand },
  navLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  navLabelActive: { color: colors.brand, fontWeight: '700' },
  navBadge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: colors.red, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  navBadgeText: { fontSize: 9, fontWeight: '800', color: '#fff' },
  footer: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6 },
  settingsBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 20, paddingVertical: 12,
  },
  settingsText: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  signOut: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 20, paddingVertical: 12,
  },
  signOutText: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.red },

  // Team — under development popup
  devOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  devCard: { width: '100%', maxWidth: 340, backgroundColor: colors.white, borderRadius: 20, padding: 22, alignItems: 'center' },
  devIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  devTitle: { fontSize: 17, fontWeight: '800', color: colors.ink, marginBottom: 8 },
  devMsg: { fontSize: 13, color: colors.muted2, textAlign: 'center', lineHeight: 19, marginBottom: 18 },
  devBtn: { backgroundColor: colors.brand, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 28, alignSelf: 'stretch', alignItems: 'center' },
  devBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
