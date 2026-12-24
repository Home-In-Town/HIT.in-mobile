// Home Dashboard.
// Top navbar (menu + logo + tagline + upload) → warm welcome card (greeting +
// views/leads, AI Lead Matching tab only) → the Lead Matching / AI / CRM /
// Project switcher, which swaps between four embedded screens: LeadMatchingHub,
// AiAssistant (the AI segment — the HIT AI Assistant chat), CrmLeadsScreen and
// the PropertyMap.

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, Pressable, StyleSheet, BackHandler, Alert, Modal, TextInput, Animated, Easing, Keyboard, LayoutRectangle, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams, useFocusEffect, useNavigation } from 'expo-router';
import {
  Menu, BarChart3, Home, Users, Search, MessageCircle, Tag, KeyRound, Zap, MapIcon,
  Building2, Target, UserPlus, GraduationCap, Upload, Landmark, Plus,
} from '../../src/icons';
import AiAssistant from '../../src/components/AiAssistant';
import {
  crmBridgeApi, CrmAnalytics, analyticsApi,
} from '../../src/lib/api';
import { useAuth } from '../../src/lib/authContext';
import { can } from '../../src/lib/permissions';
import { useSidebar } from '../../src/lib/sidebarContext';
import { colors, FLOAT_NAV_HEIGHT } from '../../src/theme';
import BrandName from '../../src/components/BrandName';
import { FloatTopContext, FloatBottomContext } from '../../src/lib/floatChrome';
import { PageBackdrop } from '../../src/components/AuthDecor';
// Reused screens rendered as embedded tab content (no duplication).
import CrmLeadsScreen from './crm-leads';
import LeadMatchingHub from './lead-matching';
import PropertyMap from '../../src/components/PropertyMap';
// Rebrand: the top-left header mark is the real Portal Home house logo
// (assets/logo.png, transparent PNG rasterised from the brand SVG). It replaces
// the generic lucide Home glyph; the "HomeInTown" text stays untouched.
const LOGO = require('../../assets/logo.png');

// 'marketplace' is the Project segment. The name is historical — the segment was
// a marketplace before it became the map — and is kept (decision 4a) because
// renaming it would touch every reference for no behavioural gain.
// 'chat' is the AI segment: it now renders AiAssistant directly (the HIT AI
// Assistant slot-filling chat) so tapping "AI" opens that interface straight
// away. It used to render ChatEmbedded, the conversation list, which forced a
// second tap into the assistant conversation — the user asked for the assistant
// to open directly.
// 'ai' = Lead Match (AI Lead Matching assistant chat, no sub-row).
// 'mygroup' = My Group: the same hub opened on its Groups pane, with the
//   Chats / My Post / Matching action pills shown.
// 'home' = the Properties landing page (PropertiesHome). It replaced the old
//   "Lead Match" entry point; the AI assistant ('ai') is now reached from its
//   "Ask AI" link, and the Project map ('marketplace') from its "Map View" chip.
type OverviewTab = 'leadmatch' | 'ai' | 'mygroup' | 'chat' | 'crm' | 'marketplace';

// One item of the fixed bottom navigation (Home · My Group · CRM).
function BottomNavItem({ active, icon, label, badge, onPress, suppressActiveBg }: {
  active: boolean;
  icon: (color: string) => React.ReactNode;
  label: string;
  badge?: boolean;
  onPress: () => void;
  suppressActiveBg?: boolean;
}) {
  const color = active ? colors.brand : colors.muted2;
  return (
    <Pressable
      style={({ pressed }) => [s.navItem, active && !suppressActiveBg && s.navItemActive, pressed && { opacity: 0.6, transform: [{ scale: 0.92 }] }]}
      hitSlop={4}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
    >
      {/* Icon only (no text label); the label stays as the accessibility name. */}
      <View style={s.navIconWrap}>
        {icon(color)}
        {badge && <View style={s.hotDotInline} />}
      </View>
      {/* Label under the icon; the active tab is green and bold. */}
      <Text style={[s.navLabel, { color }, active && { fontWeight: '800' }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export default function HomeDashboard() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const navigation = useNavigation();
  const { user } = useAuth();
  const { openSidebar } = useSidebar();

  const [analytics, setAnalytics] = useState<CrmAnalytics | null>(null);
  const [stats, setStats] = useState({ views: 0, leads: 0 });
  const [loading, setLoading] = useState(true);
  // Active Overview tab — AI Lead Matching is the default view.
  // Home (Properties) is the default landing tab.
  // Lead Match is the landing tab (Home was removed).
  const [tab, setTab] = useState<OverviewTab>('leadmatch');
  // Tab switch transition: the new tab slides in from the side of the tapped
  // footer button (right → left when moving right, left → right when moving
  // left) with a short fade. Native driver, ~220ms.
  const TAB_ORDER: OverviewTab[] = ['leadmatch', 'mygroup', 'crm', 'marketplace', 'ai', 'chat'];
  const tabX = useRef(new Animated.Value(0)).current;
  const tabFade = useRef(new Animated.Value(1)).current;
  const prevTabRef = useRef<OverviewTab>(tab);

  // Sliding pill animation for the top tab bar.
  // pillX tracks the left offset of the active-tab pill; it springs to the
  // measured x of whichever tab was tapped.  tabLayouts stores the onLayout
  // result for each of the four visible tabs (index matches TOP_TABS order).
  const TOP_TABS: OverviewTab[] = ['leadmatch', 'mygroup', 'crm', 'marketplace'];
  const pillX = useRef(new Animated.Value(0)).current;
  const pillW = useRef(new Animated.Value(0)).current;
  // layout[i] = { x, width } for tab i in TOP_TABS order.
  const tabLayouts = useRef<Array<{ x: number; width: number } | null>>([null, null, null, null]);

  // Animate the pill whenever the visible tab changes.
  const animatePillToTab = useCallback((newTab: OverviewTab) => {
    const idx = TOP_TABS.indexOf(newTab);
    if (idx < 0) return;
    const layout = tabLayouts.current[idx];
    if (!layout) return;
    Animated.spring(pillX, {
      toValue: layout.x,
      useNativeDriver: false, // translateX would need native but we drive `left`
      damping: 20,
      stiffness: 180,
      mass: 0.8,
    }).start();
    Animated.spring(pillW, {
      toValue: layout.width,
      useNativeDriver: false,
      damping: 20,
      stiffness: 180,
      mass: 0.8,
    }).start();
  }, [pillX, pillW]); // eslint-disable-line react-hooks/exhaustive-deps

  // Called by each tab's wrapper onLayout — stores measurement and positions
  // the pill immediately (no animation) on first layout so it starts in place.
  const handleTabLayout = useCallback((idx: number, rect: LayoutRectangle) => {
    tabLayouts.current[idx] = { x: rect.x, width: rect.width };
    // Once all four have reported, snap the pill to the current tab.
    const all = tabLayouts.current.every(Boolean);
    if (all) {
      const activeIdx = TOP_TABS.indexOf(tab);
      if (activeIdx < 0) return;
      const l = tabLayouts.current[activeIdx];
      if (l) {
        pillX.setValue(l.x);
        pillW.setValue(l.width);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  useEffect(() => {
    const prev = prevTabRef.current;
    prevTabRef.current = tab;
    if (prev === tab) return;
    const dir = TAB_ORDER.indexOf(tab) >= TAB_ORDER.indexOf(prev) ? 1 : -1;
    tabX.setValue(dir * 48);
    tabFade.setValue(0.35);
    Animated.parallel([
      Animated.timing(tabX, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(tabFade, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]).start();
    // Slide the top-bar pill to the newly active tab.
    animatePillToTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  // True while an AI Lead Matching conversation is active → hide the welcome banner.
  const [, setChatActive] = useState(false);
  // Bumped on every "AI Leads" tap so the hub returns to its default landing page.
  const [aiResetKey, setAiResetKey] = useState(0);
  // Bumped on each Lead Match tap so the hub returns to its landing view.
  const [leadMatchReset, setLeadMatchReset] = useState(0);
  // Project to centre the map on when switching to the Project tab via a card's
  // "View Property" button. Bumped (cleared then set) so the same property can be
  // re-focused on a second tap.
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null);
  const viewPropertyOnMap = (projectId: string) => {
    setFocusProjectId(null);
    // Next tick so the focus effect sees a fresh value even for the same id.
    setTimeout(() => setFocusProjectId(projectId || null), 0);
    setTab('marketplace');
  };
  // Other screens (Projects, Marketplace) send the user here with
  // ?mapProject=<id>&mapNonce=<n> so "View Project" lands on that property in the
  // map. The nonce makes a second tap on the same property fire again.
  const { mapProject, mapNonce } = useLocalSearchParams<{ mapProject?: string; mapNonce?: string }>();
  useEffect(() => {
    if (mapProject) viewPropertyOnMap(String(mapProject));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapProject, mapNonce]);

  // A tapped push notification sends the user here with ?openRoom=<id>&openUniversal=0|1&openNonce=<n>.
  // The universal room lives on Lead Match; any other room opens from My Group. The nonce lets a second
  // tap on the same group fire again.
  const { openRoom, openUniversal, openNonce, openTab } = useLocalSearchParams<{ openRoom?: string; openUniversal?: string; openNonce?: string; openTab?: string }>();
  const [pushRoom, setPushRoom] = useState<{ id: string; nonce: string } | null>(null);
  // ?openTab=crm|leadmatch: a tapped push for a lead (CRM) or a match (Lead Match) lands on that tab.
  useEffect(() => {
    if (openTab === 'crm') setTab('crm');
    else if (openTab === 'leadmatch') setTab('leadmatch');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTab, openNonce]);
  useEffect(() => {
    if (!openRoom) return;
    if (String(openUniversal) === '1') {
      setTab('leadmatch');
      return;
    }
    setSubTab('groups');
    setTab('mygroup');
    setPushRoom({ id: String(openRoom), nonce: String(openNonce || Date.now()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRoom, openUniversal, openNonce]);

  // Decided by can() (src/lib/permissions.ts), not an inline role list.
  const canUpload = can(user, 'lead.upload');

  // Two requests, both for the chrome this screen owns: the welcome card's
  // views/leads totals and the CRM segment's hot-lead dot. The tab contents fetch
  // their own data.
  //
  // This used to also pull the full public project list and then a match count
  // for every project in it — a second copy of a list the Project tab fetches
  // anyway — to feed a property-reels section that had been switched off with
  // `{false && ...}`. Both requests went out on every dashboard open.
  const load = useCallback(async () => {
    try {
      const [overview, crm] = await Promise.allSettled([
        analyticsApi.overview(),
        crmBridgeApi.getAnalytics(),
      ]);

      if (overview.status === 'fulfilled' && Array.isArray(overview.value)) {
        const views = overview.value.reduce((s: number, p: any) => s + (p.totalVisits || 0), 0);
        const leads = overview.value.reduce((s: number, p: any) => s + (p.uniqueLeads || 0), 0);
        setStats({ views, leads });
      }

      if (crm.status === 'fulfilled') setAnalytics(crm.value);
    } catch { /* silent — the banner just shows placeholders */ }
    finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // BUG-16: leaving this screen (sidebar → Projects etc.) and coming back kept
  // the Lead Match hub's stale search/scroll state; the reset only fired on the
  // tab's own tap. Re-focus now re-arms the same reset the tab tap uses.
  // The hub's reset effect (lead-matching.tsx:423) skips signal 0, and the first
  // focus bumps it to 1 returning the hub to its landing view — which is already
  // the mount state, so no visible change on first open.
  useFocusEffect(useCallback(() => {
    setLeadMatchReset((k) => k + 1);
  }, []));

  const crmHot = analytics?.hot ?? 0;

  // Map View and Ask AI are sub-screens of Home: the bottom nav keeps Home
  // highlighted there, and a small back bar returns to the property list.

  // My Group sub-tab state — drives Row 2 pill highlight and is forwarded to
  // the mygroup LeadMatchingHub as subTabOverride. 'groups' is the default.
  const [subTab, setSubTab] = useState<'groups' | 'chats' | 'property'>('groups');
  // Incremented by Row 2 "+" pill → forwarded to mygroup hub → groups-pane
  // GroupChatEmbedded as externalCreateTrigger.
  const [createGroupSignal, setCreateGroupSignal] = useState(0);
  // Row 2 height animation: collapses to 0 when mygroupRoomOpen is true.
  const row2Height = useRef(new Animated.Value(52)).current;
  // Row 1 (topTabs bar) also collapses when a My Group room is open so the
  // chat gets full-screen space. Both rows animate together.
  const row1Height = useRef(new Animated.Value(56)).current;
  // My Group header search icon toggles the Groups search field.
  const [groupSearchOpen, setGroupSearchOpen] = useState(false);
  // CRM header search icon toggles the lead search fields.
  const [crmSearch, setCrmSearch] = useState(false);
  // CRM header New Lead / Learn icons drive CrmLeadsScreen via signals.
  const [crmAddSignal, setCrmAddSignal] = useState(0);
  const [crmLearnSignal, setCrmLearnSignal] = useState(0);
  const [crmMode, setCrmMode] = useState<'ai' | 'human' | 'course'>('human');
  // Lead Match header search (filters the property cards).
  const [lmSearchOpen, setLmSearchOpen] = useState(false);
  const [lmQuery, setLmQuery] = useState('');
  // Ask AI (chat icon) first shows a Buy / Sell / Rent popup; the choice is
  // handed to the assistant once it is ready.
  const [showIntentPicker, setShowIntentPicker] = useState(false);
  const pendingIntentRef = useRef<'buy' | 'sell' | 'rent' | null>(null);
  const startAi = (intent: 'buy' | 'sell' | 'rent') => {
    pendingIntentRef.current = intent;
    setShowIntentPicker(false);
    setAiResetKey((k) => k + 1);
    setTab('ai');
  };

  // Android back on any tab other than Lead Match returns to Lead Match (the
  // Back navigation — handles BOTH physical button AND gesture swipe.
  //
  // WHY TWO HANDLERS:
  // 1. BackHandler (physical button only) — returns true to intercept.
  //    Gated with useFocusEffect so sidebar screens don't eat back presses.
  // 2. navigation.addListener('beforeRemove') — intercepts gesture nav AND
  //    physical button at the React Navigation level before native dismissal.
  //    BackHandler alone never fires for gesture navigation because
  //    react-native-screens intercepts it natively via OnBackPressedDispatcher
  //    before JS runs.
  //
  // Flow:
  //   My Group tab with a room open → GroupChatEmbedded handles it (closes room/modal)
  //   CRM tab → navigate to leadmatch tab
  //   Any other tab → navigate to leadmatch tab  
  //   leadmatch tab → show exit confirmation (never gated on leadmatchRoomOpen —
  //   that flag is stuck true, see the note by the refs below)
  //
  // My Group / Lead Match each report when a group chat is open (the composer
  // must stay above the floating nav).
  //
  // Previously a single groupRoomOpen boolean was written by both hubs via the
  // same onGroupRoomOpenChange callback. If a room was open in leadmatch and the
  // user switched to mygroup, groupRoomOpen stayed true. beforeRemove then tried
  // to close a room that wasn't visible — the back event was silently swallowed.
  // Now each hub tracks its own open state; the combined value is used only where
  // layout padding is needed. Caveat that survived this split:
  // leadmatchRoomOpen is permanently true — the always-mounted Lead Match hub's
  // hidden assistant pane auto-opens the universal AI room (autoOpenUniversal)
  // and reports room-open no matter which tab is visible. So back handling must
  // be tab-scoped, and the Lead Match tab must never consult that flag.
  const [leadmatchRoomOpen, setLeadmatchRoomOpen] = useState(false);
  const [mygroupRoomOpen, setMygroupRoomOpen] = useState(false);
  // Combined: still used for bottom-padding logic (contentPad / floatBottom).
  const groupRoomOpen = leadmatchRoomOpen || mygroupRoomOpen;
  // Back handlers read the active tab's flag at press time via a ref, because
  // the useFocusEffect closure would otherwise go stale: groupRoomOpen never
  // changes while leadmatchRoomOpen is stuck true, so its callback would keep
  // the initial mygroupRoomOpen value forever.
  const mygroupRoomOpenRef = useRef(mygroupRoomOpen);
  useEffect(() => { mygroupRoomOpenRef.current = mygroupRoomOpen; }, [mygroupRoomOpen]);
  // Collapse Row 2 when a My Group room is open; expand when it closes.
  // Row 1 (topTabs) also collapses together for full-screen chat.
  useEffect(() => {
    Animated.parallel([
      Animated.timing(row2Height, {
        toValue: mygroupRoomOpen ? 0 : 52,
        duration: 200,
        useNativeDriver: false,
      }),
      Animated.timing(row1Height, {
        toValue: mygroupRoomOpen ? 0 : 56,
        duration: 200,
        useNativeDriver: false,
      }),
    ]).start();
  }, [mygroupRoomOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabRef = useRef(tab);
  useEffect(() => { tabRef.current = tab; }, [tab]);

  // Exit confirmation — shown only from the Lead Match tab, the app's landing
  // view, where back means "leave the app" (same pattern as WhatsApp's prompt).
  const confirmExit = useCallback(() => {
    Alert.alert(
      'App Band Karo?',
      'App band karna chahte ho?',
      [
        { text: 'Keep App Open', style: 'cancel' },
        { text: 'Exit App', style: 'destructive', onPress: () => BackHandler.exitApp() },
      ],
      { cancelable: true }
    );
  }, []);

  // beforeRemove: intercepts gesture nav + physical button at RN level.
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e: any) => {
      // Never let the default pop/close run — this screen is the app root.
      e.preventDefault();
      const t = tabRef.current;
      // Only the My Group tab has a trustworthy room-open flag, so only it
      // gets its back ref called. Previously every non-mygroup tab fell into
      // the leadmatch branch: leadmatchRoomOpen is stuck true (the hidden
      // auto-opened AI room), so a gesture back from CRM / Project fired the
      // hidden assistant pane's back action and swallowed the event instead
      // of returning to the Lead Match tab.
      if (t === 'mygroup' && mygroupRoomOpenRef.current) {
        mygroupBackRef.current?.();
        return;
      }
      if (t !== 'leadmatch') {
        // Not on the landing tab → go back to it.
        setTab('leadmatch');
        return;
      }
      // On the landing tab → ask to exit.
      confirmExit();
    });
    return unsub;
  }, [navigation, confirmExit]);

  // Physical button: also handle via BackHandler (belt-and-suspenders).
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        const t = tabRef.current;
        // Room open in the VISIBLE My Group pane → decline so the pane's own
        // BackHandler (registered when that room opened, so it runs first)
        // closes the room / its modals. The old check used the combined
        // groupRoomOpen, which is permanently true because of the hidden Lead
        // Match AI room, so every tab — Lead Match included — fell through to
        // the default and Android finished the activity; the exit dialog was
        // unreachable. The Lead Match tab is deliberately not gated on
        // leadmatchRoomOpen for the same reason; a real room opened from a
        // card there is closed by the pane's own handler, which is enabled
        // for non-AI rooms.
        if (t === 'mygroup' && mygroupRoomOpenRef.current) return false;
        if (t !== 'leadmatch') {
          setTab('leadmatch');
          return true;
        }
        confirmExit();
        return true;
      });
      return () => sub.remove();
    }, [confirmExit])
  );
  const goUpload = () => router.push('/(dashboard)/add-project' as any);
  // My Post / Matching triggers + match count published by the Lead Match hub,
  // shown as boxless header icons next to HomeInTown.
  const lmActionsRef = useRef<{ post: () => void; matching: () => void } | null>(null);
  const handleLmActions = useCallback((a: { post: () => void; matching: () => void }) => {
    lmActionsRef.current = a;
  }, []);
  // leadmatchBackRef / mygroupBackRef: each filled by the matching LeadMatchingHub
  // instance when GroupChatEmbedded exposes its back action via onGroupActionsReady.
  // Called from beforeRemove when gesture-nav fires with a room open.
  //
  // Previously a single groupBackRef was written by both hubs via the same
  // handleGroupActionsReady callback. Whichever hub mounted last overwrote the
  // ref — a non-deterministic race. If the user was on mygroup and pressed back,
  // the leadmatch hub's handleThreadBack could fire (or vice-versa), closing the
  // wrong room or doing nothing. Now each hub has its own ref; beforeRemove selects
  // the active tab's ref via tabRef.current.
  const leadmatchBackRef = useRef<(() => void) | null>(null);
  const mygroupBackRef = useRef<(() => void) | null>(null);
  const handleLeadmatchGroupActionsReady = useCallback((a: { post: () => void; matching: () => void; resetToLanding: () => void; back: () => void; createGroup: () => void }) => {
    leadmatchBackRef.current = a.back;
  }, []);
  const handleMygroupGroupActionsReady = useCallback((a: { post: () => void; matching: () => void; resetToLanding: () => void; back: () => void; createGroup: () => void }) => {
    mygroupBackRef.current = a.back;
  }, []);
  const [lmMatchCount, setLmMatchCount] = useState<number | null>(null);
  const handleLmMatchCount = useCallback((n: number | null) => setLmMatchCount(n), []);
  // With an intent (Buy / Sell / Rent buttons, card Chat) the chat opens at once;
  // without one the Buy / Sell / Rent popup is shown.
  const startAiRef = useRef(startAi);
  // BUG-32: previously `startAiRef.current = startAi` was written directly in the
  // render body, which is a mutation during render — a React rule violation that
  // can cause tearing when Concurrent Mode / React 18 replays render phases.
  // Moved into a useEffect so the ref is updated after the render commits.
  useEffect(() => { startAiRef.current = startAi; }, [startAi]);
  const openAskAI = useCallback((intent?: 'buy' | 'sell' | 'rent') => {
    if (intent) startAiRef.current(intent);
    else setShowIntentPicker(true);
  }, []);
  const lmBadge = typeof lmMatchCount === 'number' && lmMatchCount > 0 ? lmMatchCount : 0;
  // Floating header: measured height -> space the content leaves above it.
  // BUG-10: the initial value used to be a hardcoded 58, so the first render's
  // floatTop was wrong (too tall or too short) until onLayout fired. It starts
  // at 0 now and the tab content below stays opacity 0 until the real height
  // lands (see the wrapper on the Animated.View), so the user never sees the
  // mis-measured frame.
  const [headerH, setHeaderH] = useState(0);
  const floatTop = insets.top + 6 + headerH + 8;
  // Lead Match / My Group / CRM scroll behind the header (their lists add
  // floatTop as top padding); other tabs simply start below it.
  // Project (marketplace) is included so the map fills the whole screen under
  // the floating header. It used to start below the header, which left an empty
  // band above the map; PropertyMap now reads floatTop to place its own search
  // bar and chips below the header instead.
  const usesFloatTop = tab === 'leadmatch' || tab === 'mygroup' || tab === 'crm' || tab === 'marketplace';
  // Lead Match: its chat box is the bottom element; it keeps the safe area clear.
  const floatingFooter = tab === 'leadmatch';
  const [kbVisible, setKbVisible] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKbVisible(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbVisible(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  // Nothing sits below the content any more (the nav bar moved to the top), so
  // non-chat tabs only keep the safe area clear. 0 while the keyboard is up.
  // BUG-27: groupRoomOpen was not included here, so an open group room's composer
  // sat flush against the bottom edge with no safe-area inset — the same gap the
  // Lead Match chat box gets. Added groupRoomOpen to both expressions so the
  // composer clears the home indicator on devices that have one.
  // Project (marketplace) also gets 0 so the map runs to the bottom edge;
  // PropertyMap lifts its own preview cards and buttons by the safe-area inset.
  const contentPad = tab === 'leadmatch' || tab === 'marketplace' || kbVisible || groupRoomOpen ? 0 : Math.max(insets.bottom, 0);
  // Was the floating bottom pill's height (56 + gaps), so the chat box sat above it.
  // The pill is gone; the chat box with the Buy/Sell/Rent bar above it only needs the safe area.
  const floatBottom = (floatingFooter || groupRoomOpen) && !kbVisible ? Math.max(insets.bottom, 0) : 0;


  return (
    <View style={s.root}>
      {/* App-wide mint background behind every tab. */}
      <PageBackdrop />

      {/* ── Floating header (rounded translucent pill, like the footer) ──
          Absolutely positioned over the content: on Lead Match / My Group /
          CRM the lists scroll behind it (they start below it via
          FloatTopContext); other tabs are pushed below it. Its height is
          measured so the Lead Match search row is included when open. */}
      <View
        pointerEvents="box-none"
        style={[s.floatHeaderWrap, { top: insets.top + 6 }]}
        onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); setHeaderH((v) => (v === h ? v : h)); }}
      >

      {/* ── Top Navbar — shown on every tab ── */}
      {(tab === 'mygroup' || tab === 'crm' || tab === 'chat' || tab === 'ai' || tab === 'leadmatch' || tab === 'marketplace') && (
      <View style={s.navbar}>
        <View style={s.navLeft}>
          <Pressable onPress={openSidebar} hitSlop={8} style={s.menuBtn}>
            <Menu size={24} color={colors.ink} />
          </Pressable>
          <View style={s.logoBox}><Image source={LOGO} style={s.logoImg} resizeMode="contain" /></View>
          <BrandName style={s.brandName} numberOfLines={1} />
        </View>
        {/* Header actions: transparent icons with small labels, no boxes. */}
        {/* (was: Lead Match / My Group / CRM: the header actions sit in one rounded
            translucent pill — removed, the whole header is the pill now) */}
        <View style={s.navRight}>
          {/* Lead Match: My Post · Matching · Search as boxless icons with a
              tiny label below. Upload moved to the bottom nav "+". */}
          {tab === 'leadmatch' && (
            <>
              <Pressable style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]} onPress={() => lmActionsRef.current?.post()} hitSlop={4} accessibilityRole="button" accessibilityLabel="My Post">
                <Building2 size={19} color={colors.brand} strokeWidth={2.2} />
                <Text style={s.hdrActText}>My Post</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]} onPress={() => lmActionsRef.current?.matching()} hitSlop={4} accessibilityRole="button" accessibilityLabel={lmBadge ? `Matching, ${lmBadge}` : 'Matching'}>
                <View>
                  <Target size={19} color={colors.brand} strokeWidth={2.2} />
                  {!!lmBadge && <View style={s.hdrBadge}><Text style={s.hdrBadgeText}>{lmBadge > 99 ? '99+' : lmBadge}</Text></View>}
                </View>
                <Text style={s.hdrActText}>Matching</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]}
                onPress={() => { if (lmSearchOpen) setLmQuery(''); setLmSearchOpen((v) => !v); }}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={lmSearchOpen ? 'Close property search' : 'Search properties'}
              >
                <Search size={19} color={colors.brand} strokeWidth={lmSearchOpen ? 2.8 : 2.2} />
                <Text style={[s.hdrActText, lmSearchOpen && { textDecorationLine: 'underline' }]}>Search</Text>
              </Pressable>
            </>
          )}
          {/* CRM only: search icon beside "+", toggles the lead search. */}
          {/* CRM: New Lead and Learn (icon + small label) before Search. */}
          {tab === 'crm' && (
            <>
              <Pressable style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]} onPress={() => setCrmAddSignal((n) => n + 1)} hitSlop={4} accessibilityRole="button" accessibilityLabel="New lead">
                <UserPlus size={19} color={colors.brand} strokeWidth={2.2} />
                <Text style={s.hdrActText}>New Lead</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]} onPress={() => setCrmLearnSignal((n) => n + 1)} hitSlop={4} accessibilityRole="button" accessibilityState={{ selected: crmMode === 'course' }} accessibilityLabel="Learn about lead qualification">
                <GraduationCap size={19} color={colors.brand} strokeWidth={crmMode === 'course' ? 2.8 : 2.2} />
                <Text style={[s.hdrActText, crmMode === 'course' && { textDecorationLine: 'underline' }]}>Learn</Text>
              </Pressable>
            </>
          )}
          {/* CRM search: transparent icon + small label, like its neighbours. */}
          {tab === 'crm' && (
            <Pressable
              style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]}
              onPress={() => setCrmSearch((v) => !v)}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={crmSearch ? 'Close lead search' : 'Search leads'}
            >
              <Search size={19} color={colors.brand} strokeWidth={crmSearch ? 2.8 : 2.2} />
              <Text style={[s.hdrActText, crmSearch && { textDecorationLine: 'underline' }]}>Search</Text>
            </Pressable>
          )}
          {/* Project (map): Lead Upload moved here from the footer. */}
          {tab === 'marketplace' && canUpload && (
            <Pressable
              style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]}
              onPress={goUpload}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Lead Upload"
            >
              <Upload size={19} color={colors.brand} strokeWidth={2.2} />
              <Text style={s.hdrActText}>Upload</Text>
            </Pressable>
          )}
          {/* My Group: search icon only. The Create Group FAB lives inside
              GroupChatEmbedded's groups list view now — no ref/signal chain needed. */}
          {tab === 'mygroup' && (
            <>
              <Pressable
                style={({ pressed }) => [s.hdrAct, pressed && s.hdrActPressed]}
                onPress={() => setGroupSearchOpen((v) => !v)}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={groupSearchOpen ? 'Close group search' : 'Search groups'}
              >
                <Search size={19} color={colors.brand} strokeWidth={groupSearchOpen ? 2.8 : 2.2} />
                <Text style={[s.hdrActText, groupSearchOpen && { textDecorationLine: 'underline' }]}>Search</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
      )}

      {/* ── Main tabs (Lead Match · My Group · CRM · Project) ──
          Moved from the bottom bar to the top, inside the floating header, so the
          measured header height (and floatTop) already includes them and no feed
          slides under them. Previously they sat below the message input. ── */}
      <Animated.View style={{ height: tab === 'mygroup' ? row1Height : 56, overflow: 'hidden' }}>
      <View style={s.topTabs} accessibilityRole="tablist">
          {/* Sliding pill — absolutely positioned behind all tab buttons.
              Driven by pillX (left offset) and pillW (width), both animated
              via Animated.spring() when the active tab changes.  overflow:hidden
              on topTabs clips it cleanly at the bar edges. */}
          <Animated.View
            pointerEvents="none"
            style={[s.slidingPill, { left: pillX, width: pillW }]}
          />
          <View
            style={s.navItem}
            onLayout={(e) => handleTabLayout(0, e.nativeEvent.layout)}
          >
            <BottomNavItem
              suppressActiveBg
              active={tab === 'leadmatch'}
              onPress={() => { setTab('leadmatch'); setLeadMatchReset((k) => k + 1); }}
              icon={(c) => <Zap size={23} color={c} strokeWidth={tab === 'leadmatch' ? 2.5 : 1.9} />}
              label="Lead Match"
            />
          </View>
          <View
            style={s.navItem}
            onLayout={(e) => handleTabLayout(1, e.nativeEvent.layout)}
          >
            <BottomNavItem
              suppressActiveBg
              active={tab === 'mygroup'}
              onPress={() => setTab('mygroup')}
              icon={(c) => <Users size={23} color={c} strokeWidth={tab === 'mygroup' ? 2.5 : 1.9} />}
              label="My Group"
            />
          </View>
          <View
            style={s.navItem}
            onLayout={(e) => handleTabLayout(2, e.nativeEvent.layout)}
          >
            <BottomNavItem
              suppressActiveBg
              active={tab === 'crm'}
              onPress={() => setTab('crm')}
              icon={(c) => <BarChart3 size={23} color={c} strokeWidth={tab === 'crm' ? 2.5 : 1.9} />}
              label="CRM"
              badge={crmHot > 0}
            />
          </View>
          <View
            style={s.navItem}
            onLayout={(e) => handleTabLayout(3, e.nativeEvent.layout)}
          >
            <BottomNavItem
              suppressActiveBg
              active={tab === 'marketplace'}
              onPress={() => { setFocusProjectId(null); setTab('marketplace'); }}
              icon={(c) => <MapIcon size={23} color={c} strokeWidth={tab === 'marketplace' ? 2.5 : 1.9} />}
              label="Project"
            />
          </View>
      </View>
      </Animated.View>

      {/* ── Row 2: My Group sub-tab bar (My Groups · Chats · Property Groups + "+") ──
          Visible only when tab === 'mygroup'. Collapses (height → 0) when a group
          room is open so both rows disappear together for a full-screen chat. */}
      {tab === 'mygroup' && (
        <Animated.View style={[s.row2Wrap, { height: row2Height, overflow: 'hidden' }]}>
          <View style={s.row2Inner} accessibilityRole="tablist">
            {([
              { key: 'groups', label: 'My Groups', Icon: Users },
              { key: 'chats', label: 'Chats', Icon: MessageCircle },
              { key: 'property', label: 'Property', Icon: Landmark },
            ] as const).map((item) => (
              <Pressable
                key={item.key}
                onPress={() => setSubTab(item.key)}
                style={({ pressed }) => [s.subTabPill, subTab === item.key && s.subTabPillActive, pressed && s.subTabPressed]}
                accessibilityRole="tab"
                accessibilityState={{ selected: subTab === item.key }}
                accessibilityLabel={item.label}
              >
                <item.Icon size={16} color={colors.brand} strokeWidth={subTab === item.key ? 2.6 : 1.8} />
                <Text style={[s.subTabText, subTab === item.key && s.subTabTextActive]}>{item.label}</Text>
              </Pressable>
            ))}
            {/* "+" pill — triggers Create Group in the groups-pane */}
            <Pressable
              onPress={() => setCreateGroupSignal((n) => n + 1)}
              style={({ pressed }) => [s.createPill, pressed && s.subTabPressed]}
              accessibilityRole="button"
              accessibilityLabel="Create group"
            >
              <Plus size={16} color="#fff" strokeWidth={2.5} />
            </Pressable>
          </View>
        </Animated.View>
      )}

      {/* Lead Match search field (opened by the header search icon). */}
      {tab === 'leadmatch' && lmSearchOpen && (
        <View style={s.lmSearchRow}>
          <Search size={16} color={colors.muted2} />
          <TextInput
            value={lmQuery}
            onChangeText={setLmQuery}
            placeholder="Search property, area, city, BHK"
            placeholderTextColor={colors.muted2}
            style={s.lmSearchInput}
            autoFocus
            returnKeyType="search"
          />
          {!!lmQuery && (
            <Pressable onPress={() => setLmQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <Text style={{ color: colors.muted2, fontSize: 18 }}>×</Text>
            </Pressable>
          )}
        </View>
      )}

      </View>

      {/* The Home (All Properties) tab was removed (user request). Map View is
          now its own bottom-nav tab, so it no longer needs a back bar. */}

      {/* Tab content wrapper: carries the tab-switch slide (see tabX). */}
      {/* Tabs whose controls sit at the very bottom (Ask AI composer, the map's
          bottom controls, an open group chat's composer) keep them above the
          floating pill. List tabs scroll behind it instead (see FLOAT_NAV_SPACE). */}
      <FloatTopContext.Provider value={usesFloatTop ? floatTop : 0}>
      <FloatBottomContext.Provider value={floatBottom}>
      {/* BUG-10: invisible during the first layout pass (headerH 0), visible
          the moment the header's real height is measured — the wrong-floatTop
          first frame is never painted. */}
      <View style={{ flex: 1, opacity: headerH === 0 ? 0 : 1 }}>
      <Animated.View style={{ flex: 1, opacity: tabFade, transform: [{ translateX: tabX }], paddingTop: usesFloatTop ? 0 : floatTop, paddingBottom: contentPad }}>
      {/* ── CRM tab ──
          BUG-06: every tab used to be conditionally rendered (`{tab === 'x' &&
          ...}`), so a switch unmounted and remounted the screen and it refetched
          everything. All data-bearing tabs stay mounted now and are hidden with
          display: 'none' instead. */}
      <View style={{ flex: 1, display: tab === 'crm' ? 'flex' : 'none' }}>
        <CrmLeadsScreen embedded searchVisible={crmSearch} addLeadSignal={crmAddSignal} learnSignal={crmLearnSignal} onModeChange={setCrmMode} />
      </View>

      {/* ── Project tab: full Google-map property view ── */}
      <View style={{ flex: 1, display: tab === 'marketplace' ? 'flex' : 'none' }}>
        <PropertyMap isAdmin={user?.role === 'admin'} focusProjectId={focusProjectId} active={tab === 'marketplace'} />
      </View>

      {/* ── Lead Match tab: the AI Lead Matching assistant chat, no sub-row. ── */}
      {/* Ask AI opens the existing HIT AI Assistant chat directly (its own
          input bar and controls), not the group landing that needed a second
          tap. A fresh key per open starts a new conversation. Match-card
          actions show the property on the existing Project map. */}
      {tab === 'ai' && (
        <View style={{ flex: 1 }}>
          <AiAssistant
            key={`ask-ai-${aiResetKey}`}
            // Jump straight into the flow with the intent picked in the
            // Buy / Sell / Rent popup.
            onReady={(api) => {
              const intent = pendingIntentRef.current;
              if (!intent) return;
              pendingIntentRef.current = null;
              setTimeout(() => api.startWithIntent(intent), 300);
            }}
            onViewProject={(projectId) => viewPropertyOnMap(projectId)}
            onJoinProjectGroup={(projectId) => viewPropertyOnMap(projectId)}
          />
        </View>
      )}


      {/* ── Lead Match tab (restored): the original AI Lead Matching hub —
          AI Lead Matching room (buyer requirements via Buy/Sell/Rent starters,
          auto property matching, match results) with My Post / Matching. Same
          component and backend APIs as before; nothing duplicated. ── */}
      <View style={{ flex: 1, display: tab === 'leadmatch' ? 'flex' : 'none' }}>
        <LeadMatchingHub
          key="hub-leadmatch"
          embedded
          view="leadmatch"
          onGroupRoomOpenChange={setLeadmatchRoomOpen}
          onChatActiveChange={setChatActive}
          resetSignal={leadMatchReset}
          feedQuery={lmQuery}
          onHostActions={handleLmActions}
          onMatchCount={handleLmMatchCount}
          onAskAI={openAskAI}
          onViewPropertyMap={viewPropertyOnMap}
          onGroupActionsReady={handleLeadmatchGroupActionsReady}
        />
      </View>

      {/* ── My Group tab ── */}
      <View style={{ flex: 1, display: tab === 'mygroup' ? 'flex' : 'none' }}>
        <LeadMatchingHub
          key="hub-mygroup"
          embedded
          view="mygroup"
          groupSearchOpen={groupSearchOpen}
          onGroupRoomOpenChange={setMygroupRoomOpen}
          onChatActiveChange={setChatActive}
          onViewPropertyMap={viewPropertyOnMap}
          onGroupActionsReady={handleMygroupGroupActionsReady}
          subTabOverride={subTab}
          externalCreateTrigger={createGroupSignal}
          autoOpenRoomId={pushRoom?.id}
          autoOpenRoomNonce={pushRoom?.nonce}
        />
      </View>

      </Animated.View>
      </View>
      </FloatBottomContext.Provider>
      </FloatTopContext.Provider>

      {/* ── Buy / Sell / Rent popup (opened by the Ask AI chat icon) ── */}
      <Modal visible={showIntentPicker} transparent animationType="fade" onRequestClose={() => setShowIntentPicker(false)}>
        <Pressable style={s.ipOverlay} onPress={() => setShowIntentPicker(false)}>
          <Pressable style={s.ipCard} onPress={() => {}}>
            <Text style={s.ipTitle}>What would you like to do?</Text>
            <Text style={s.ipSub}>HIT AI will guide you step by step.</Text>
            {([
              { k: 'buy', label: 'Buy', hint: 'Find a property to buy', Icon: Home },
              { k: 'sell', label: 'Sell', hint: 'List a property for sale', Icon: Tag },
              { k: 'rent', label: 'Rent', hint: 'Rent or let out a property', Icon: KeyRound },
            ] as const).map(({ k, label, hint, Icon }) => (
              <Pressable key={k} style={({ pressed }) => [s.ipRow, pressed && { opacity: 0.85 }]} onPress={() => startAi(k)}
                accessibilityRole="button" accessibilityLabel={label}>
                <View style={s.ipIcon}><Icon size={20} color={colors.brand} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.ipLabel}>{label}</Text>
                  <Text style={s.ipHint}>{hint}</Text>
                </View>
              </Pressable>
            ))}
            <Pressable onPress={() => setShowIntentPicker(false)} style={s.ipCancel} hitSlop={8}>
              <Text style={s.ipCancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },

  // Navbar — overflow:hidden clips the HeaderPhoto that bleeds in from the right.
  // Floating header holder (absolute, above the content).
  floatHeaderWrap: { position: 'absolute', left: 12, right: 12, zIndex: 20 },
  // The header itself: one rounded translucent pill, same look as the floating
  // footer (see-through white, faint green outline, no shadow, no inner boxes).
  // Floating pill: tighter gap between logo + name and the action icons.
  navbar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999,
    // Solid now. It was rgba(255,255,255,0.62), so map tiles and chat content
    // scrolling under the floating header showed through and hurt readability.
    backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  navLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  menuBtn: { padding: 2 },
  // Orange rounded square holding the Home icon (was a tiny 'H' letterbox).
  // App logo: transparent, green house icon, tighter.
  logoBox: { width: 26, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  logoImg: { width: 26, height: 26 },
  brandName: { fontSize: 15.5, fontWeight: '800', color: colors.brand, letterSpacing: 0.1, flexShrink: 1 },
  // Lead Match header actions: boxless icon with a tiny label below.
  hdrAct: { alignItems: 'center', justifyContent: 'center', minWidth: 40, paddingHorizontal: 2, gap: 2 },
  hdrActText: { fontSize: 9, fontWeight: '700', color: colors.brand },
  hdrActPressed: { opacity: 0.6, transform: [{ scale: 0.94 }] },
  hdrUploadPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.brand, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8 },
  hdrUploadText: { color: '#fff', fontSize: 12.5, fontWeight: '700' },
  hdrBadge: { position: 'absolute', top: -5, right: -9, minWidth: 15, height: 15, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.red, alignItems: 'center', justifyContent: 'center' },
  hdrBadgeText: { fontSize: 8.5, fontWeight: '800', color: '#fff' },
  // Green "+" upload box in the bottom nav.
  navPlus: { width: 42, height: 34, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  brandTagline: { fontSize: 9.5, fontWeight: '600', color: colors.brand, marginTop: 1 },
  navRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // Rounded translucent pill (matches the floating footer): see-through white,
  // faint green outline, no shadow, no per-button boxes.
  glassPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(49,85,231,0.10)' },
  // Floats under the header pill (inside floatHeaderWrap), so it is a frosted
  // pill too; a bit more opaque so typed text stays readable over the cards.
  lmSearchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, paddingHorizontal: 14, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.85)', borderWidth: 1, borderColor: 'rgba(49,85,231,0.14)' },
  lmSearchInput: { flex: 1, fontSize: 14, color: colors.ink, paddingVertical: 0 },
  // Buy / Sell / Rent popup
  ipOverlay: { flex: 1, backgroundColor: 'rgba(10,20,15,0.45)', justifyContent: 'center', padding: 24 },
  ipCard: { backgroundColor: colors.cream, borderRadius: 22, padding: 20, gap: 10 },
  ipTitle: { fontSize: 18, fontWeight: '800', color: colors.ink },
  ipSub: { fontSize: 13, color: colors.muted2, marginBottom: 6 },
  ipRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  ipIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  ipLabel: { fontSize: 16, fontWeight: '800', color: colors.ink },
  ipHint: { fontSize: 12, color: colors.muted2, marginTop: 1 },
  ipCancel: { alignSelf: 'center', paddingVertical: 8, marginTop: 4 },
  ipCancelText: { fontSize: 14, fontWeight: '700', color: colors.brand },
  searchBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryLight },
  uploadBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  uploadText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  // Welcome card — brandDark surface (was near-black #1C1917) so it
  // reads as part of the blue palette against the white background.
  welcomeCard: {
    marginHorizontal: 12, marginTop: 12,
    borderRadius: 16, backgroundColor: colors.brandDark,
    padding: 16, overflow: 'hidden', position: 'relative',
  },
  welcomeGlow: { position: 'absolute', width: 130, height: 130, borderRadius: 65, backgroundColor: 'rgba(255,255,255,0.06)', top: -50, right: -30 },
  welcomeInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  greeting: { color: 'rgba(255,255,255,0.70)', fontSize: 9, fontWeight: '800', letterSpacing: 1.5 },
  welcomeName: { color: '#fff', fontSize: 21, fontWeight: '800', marginTop: 3 },
  welcomeStats: { flexDirection: 'row', gap: 18 },
  welcomeStat: { alignItems: 'center' },
  welcomeStatNum: { color: '#fff', fontSize: 19, fontWeight: '800' },
  welcomeStatLabel: { color: 'rgba(255,255,255,0.5)', fontSize: 8, fontWeight: '800', letterSpacing: 0.6, marginTop: 1 },

  // CRM "hot lead" badge, overlaid on that segment's icon.
  hotDotInline: { position: 'absolute', top: -3, right: -4, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.red, borderWidth: 1, borderColor: colors.white },

  // -- Section switcher: neutral pills in a horizontal track ---------------
  // tabRow is the full-width band on the page background; tabTrack is the
  // rounded container; tabPill lays out the pills in a row. Values are theme
  // tokens now (they were hardcoded warm hexes before the blue/white re-skin).
  tabRow: { paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.cream },
  // Full-width track so the three pills can be spread evenly across the row (was
  // a horizontal-scroll track sized to its content, which left the pills bunched
  // at the left with empty space on the right).
  tabTrack: {
    alignSelf: 'stretch',
    backgroundColor: colors.slateBg,
    borderWidth: 1,
    borderColor: colors.slateBorder,
    borderRadius: 24,
  },
  // space-evenly puts an equal gap between Lead Match · CRM · Project AND equal
  // margins at the two ends, so the three buttons are evenly distributed with the
  // same distance between each (user request).
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingVertical: 6,
  },
  // Fixed height on every segment keeps the pills aligned across the row.
  segment: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.slateBorder,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // Animated active fill. Absolute so it never affects layout.
  segmentFill: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
  },
  segmentInner: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  segmentIcon: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  // Label stays navy ink in both states; the active pill reads via its fill.
  segmentLabel: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  segmentLabelActive: { color: colors.ink, fontWeight: '700' },

  // ── Back bar on Map View / Ask AI ──
  subBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.cream, borderBottomWidth: 1, borderBottomColor: colors.line },
  subBack: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  subTitle: { fontSize: 17, fontWeight: '800', color: colors.ink },

  // ── Floating bottom navigation (rounded translucent pill) ──
  // Full-width solid white bar fixed at the bottom (a normal flex child).
  floatFootWrap: { position: 'absolute', left: 12, right: 12, zIndex: 20 },
  bottomNavPill: { borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(49,85,231,0.10)', paddingHorizontal: 6, overflow: 'hidden' },
  floatNavWrap: { backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  bottomNav: {
    // Row of equal slots inside the white bar (the bar itself is floatNavWrap).
    flexDirection: 'row', alignItems: 'center', height: 56,
    backgroundColor: 'transparent', borderWidth: 0,
  },
  navItem: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: 999 },
  navItemActive: { backgroundColor: 'rgba(49,85,231,0.10)' },
  // Top tab row: same frosted pill as the header, directly under it.
  // Solid white (was rgba(255,255,255,0.62)) so content behind the tab bar no
  // longer shows through. The active tab's blue slidingPill below is unchanged.
  topTabs: { flexDirection: 'row', alignItems: 'center', height: 50, marginTop: 6, paddingHorizontal: 6, borderRadius: 999, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', elevation: 2 },
  // Sliding pill behind the active tab button — absolutely positioned so it
  // never affects the flex layout of the tab row.  left and width are both
  // Animated.Values driven by Animated.spring() on each tab switch.
  // height/top/borderRadius match the topTabs bar so the pill fills its slot
  // cleanly; paddingVertical 4 gives a little vertical breathing room.
  slidingPill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(49,85,231,0.13)',
  },
  navIconWrap: { position: 'relative', width: 46, height: 28, alignItems: 'center', justifyContent: 'center' },
  // Round "+" in the middle, like the reference footer.
  navPlusCircle: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgSurface, borderWidth: 1, borderColor: colors.line },
  // Active-tab marker under the icon (transparent when inactive, so all icons
  // keep the same vertical position).
  navDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: 'transparent' },
  navLabel: { fontSize: 10.5, fontWeight: '600', marginTop: 1 },
  // Round green Ask AI (chat) button.
  aiRound: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  aiRoundActive: { borderWidth: 2, borderColor: colors.primaryLight },
  // Translucent green tint for the selected tab (matches the glass bar).
  navIconWrapActive: { backgroundColor: 'rgba(49,85,231,0.10)' },

  // ── Row 2: My Group sub-tab bar ──
  row2Wrap: {
    marginTop: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(49,85,231,0.10)',
    overflow: 'hidden',
  },
  row2Inner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 4,
    gap: 4,
  },
  subTabPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'column',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  subTabPillActive: {
    backgroundColor: 'rgba(49,85,231,0.12)',
    borderColor: 'rgba(49,85,231,0.20)',
  },
  subTabPressed: { opacity: 0.55 },
  subTabText: { fontSize: 10, fontWeight: '600', color: colors.brand },
  subTabTextActive: { fontWeight: '800' },
  createPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createPillText: { color: '#fff', fontSize: 18, fontWeight: '300', lineHeight: 20, marginTop: -1 },

});
