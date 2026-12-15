// plot-map.tsx: the plot-booking map screen (new layout mode).
//
// Params: projectId, slug, plotId? (deep link: open this plot), bookingId?
// (deep link: owner side opens the request list on this booking).
//
// Tabs: Map | Plots (searchable list, the non-gesture way to reach every plot) |
// Requests (owner side) | Meri requests (signed-in broker).
//
// Previous behaviour: plot-layout.tsx shows a react-native-maps ground overlay.
// That stays for legacy projects (E1 answers 404). This screen is used when E1
// answers 200, so a new layout never goes through react-native-maps.
//
// Freshness (addendum 8.1): 30 s poll with ?since=<seq>, plus the
// /public-layout socket and the user socket as early triggers. Polling alone is
// enough, so every socket failure is silent.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/lib/authContext';
import { ArrowLeft, RefreshCw, Search, Share2, X } from '../../src/icons';
import { colors, radius, spacing, unitColors } from '../../src/theme';
import PlotMapCanvas, { type PlotMapFocus } from '../../src/components/plotmap/PlotMapCanvas';
import PlotMapSheet from '../../src/components/plotmap/PlotMapSheet';
import OwnerRequestsList from '../../src/components/plotmap/OwnerRequestsList';
import MyRequestsList from '../../src/components/plotmap/MyRequestsList';
import SheetTabs from '../../src/components/plotmap/SheetTabs';
import {
  applyStatusEvent,
  applyStatuses,
  decidePollAction,
  plotsForSheet,
  searchAcrossSheets,
  sheetOfPlot,
  sheetsOf,
  statusLabel,
  type HeldState,
} from '../../src/lib/plotMap';
import {
  fetchPlotMap,
  fetchPublicPlotMap,
  PlotMapError,
  pollPlotMap,
  pollPublicPlotMap,
} from '../../src/lib/plotMapApi';
import { connectPlotMapSocket } from '../../src/lib/plotMapSocket';
import { getSocket } from '../../src/lib/socket';
import { plotLayoutUrl } from '../../src/lib/plotLayout';
import { pickSelection } from '../../src/lib/plotMapCard';
import { computeViewport, frozenViewport } from '../../src/lib/plotMapViewport';
import { fetchPublicProjectsRaw } from '../../src/lib/api';
import type { PlotMapPayload, PlotMapPlot } from '../../src/types/plotmap';

const POLL_MS = 30_000;

type Tab = 'map' | 'plots' | 'requests' | 'mine';
type LoadState = 'loading' | 'loaded' | 'unavailable' | 'error';

export default function PlotMapScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ projectId?: string; slug?: string; plotId?: string; bookingId?: string; tab?: string }>();
  const slug = params.slug ?? '';
  const { status: authStatus } = useAuth();
  const signedIn = authStatus === 'authenticated';
  // A link that carries only the slug (the web sheet's "app mein kholo" link) used to
  // open the PUBLIC map even for a signed-in broker, so there was no Book button.
  // Resolve the project id from the shared /public/projects list (cached 60 s) so the
  // broker-side map loads.
  const [resolvedId, setResolvedId] = useState('');
  const projectId = params.projectId || resolvedId;
  useEffect(() => {
    if (params.projectId || !slug || !signedIn) return;
    let alive = true;
    fetchPublicProjectsRaw()
      .then((list) => {
        const hit = (list || []).find((p: any) => p?.slug === slug);
        const id = hit?.id ?? hit?._id;
        if (alive && id) setResolvedId(String(id));
      })
      .catch(() => { /* stays on the public map */ });
    return () => { alive = false; };
  }, [params.projectId, slug, signedIn]);

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [payload, setPayload] = useState<PlotMapPayload | null>(null);
  const [plots, setPlots] = useState<PlotMapPlot[]>([]);
  const [tab, setTab] = useState<Tab>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Area of the map the floating plot card covers, reported by the card.
  const [cover, setCover] = useState<{ bottom: number; right: number } | null>(null);
  const [focus, setFocus] = useState<PlotMapFocus | null>(null);
  // Which sheet the map tab draws. Previous behaviour: one image per layout, so
  // there was nothing to choose. A single-sheet layout never changes this.
  const [activeSheet, setActiveSheet] = useState(0);
  const [query, setQuery] = useState('');
  const [requestPlotId, setRequestPlotId] = useState<string | null>(null);
  const [mineReload, setMineReload] = useState(0);
  const deepLinked = useRef(false);

  const held = useRef<HeldState | null>(null);
  // BUG-15: load() is called by both the signedIn effect and the resolvedId
  // effect. If the first (public-slug) response arrives after the second
  // (broker) one, it used to overwrite the broker payload with public data,
  // hiding the Book button. loadSeqRef lets each call stamp itself; any
  // settled response whose seq is no longer current is silently dropped.
  const loadSeqRef = useRef(0);
  const payloadRef = useRef<PlotMapPayload | null>(null);
  payloadRef.current = payload;
  const plotsRef = useRef<PlotMapPlot[]>([]);
  plotsRef.current = plots;

  const ownerSide = payload?.viewer?.role === 'owner_side';
  const hasOwnPending = (payload?.myRequests ?? []).some((r) => r.status === 'pending');

  // Full payload fetch. `silent` keeps the current map on screen while refreshing
  // (poll, socket, after a 409) instead of flashing the spinner.
  const load = useCallback(async (silent = false) => {
    // BUG-15: stamp this call; if a later call completes first, this one's
    // response will be stale and must not overwrite state.
    const seq = ++loadSeqRef.current;
    if (!silent) setLoadState('loading');
    try {
      let data: PlotMapPayload;
      if (signedIn && projectId) {
        try {
          data = await fetchPlotMap(projectId);
        } catch (e) {
          // 401 (expired token) still gets the public map rather than nothing.
          if (e instanceof PlotMapError && e.status === 401 && slug) data = await fetchPublicPlotMap(slug);
          else throw e;
        }
      } else if (slug) {
        data = await fetchPublicPlotMap(slug);
      } else {
        if (seq !== loadSeqRef.current) return;
        setLoadState('unavailable');
        return;
      }
      if (seq !== loadSeqRef.current) return;
      held.current = { layoutId: data.layoutId, version: data.version, seq: data.seq };
      setPayload(data);
      setPlots(data.plots);
      setLoadState('loaded');
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      if (e instanceof PlotMapError && e.status === 404) setLoadState('unavailable');
      else if (!silent) setLoadState('error');
      // A silent refresh that fails keeps what is on screen; the next poll retries.
    }
  }, [signedIn, projectId, slug]);

  useEffect(() => { void load(false); }, [load]);

  // Deep link: open the plot (and the request list for a booking) once, after the first load.
  useEffect(() => {
    if (loadState !== 'loaded' || deepLinked.current) return;
    deepLinked.current = true;
    if (params.plotId && plots.some((p) => p.id === params.plotId)) {
      // The linked plot can be on any sheet; show that one before focusing it.
      setActiveSheet(sheetOfPlot(plots, params.plotId) ?? 0);
      setSelectedId(params.plotId);
      setFocus({ plotId: params.plotId, nonce: Date.now() });
      if (ownerSide && params.bookingId) setTab('requests');
      else setSheetOpen(true);
    } else if (ownerSide && (params.bookingId || params.tab === 'requests')) {
      // `tab=requests` comes from the Layout Editor's "Booking requests" button.
      setTab('requests');
    }
  }, [loadState, plots, ownerSide, params.plotId, params.bookingId, params.tab]);

  // 30 s poll.
  useEffect(() => {
    if (loadState !== 'loaded') return;
    const timer = setInterval(async () => {
      const h = held.current;
      if (!h) return;
      try {
        const resp = signedIn && projectId ? await pollPlotMap(projectId, h.seq) : await pollPublicPlotMap(slug, h.seq);
        const d = decidePollAction(h, resp, { ownerSide, hasOwnPending });
        if (d.kind === 'refetch') await load(true);
        else if (d.kind === 'repaint') {
          setPlots((prev) => applyStatuses(prev, d.statuses, d.pending));
          held.current = { ...h, seq: d.seq };
          if (d.alsoRefetch) await load(true);
        }
      } catch {
        // silent: the next tick retries
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [loadState, signedIn, projectId, slug, ownerSide, hasOwnPending, load]);

  // Public socket (status + layout) and, when signed in, the user socket (booking events).
  useEffect(() => {
    if (loadState !== 'loaded' || !slug) return;
    const dispose = connectPlotMapSocket(slug, {
      onStatus: (ev) => {
        const h = held.current;
        if (!h) return;
        const r = applyStatusEvent(plotsRef.current, h, ev);
        if (!r.applied) return;
        setPlots(r.plots);
        held.current = { ...h, seq: Math.max(h.seq, ev.seq ?? h.seq) };
        // Owner pending counts and a broker's myRequests are not in the event.
        if (ownerSide || hasOwnPending) void load(true);
      },
      onLayout: () => { void load(true); },
    });
    return dispose;
  }, [loadState, slug, ownerSide, hasOwnPending, load]);

  useEffect(() => {
    if (loadState !== 'loaded' || !signedIn) return;
    let off: (() => void) | null = null;
    let cancelled = false;
    getSocket()
      .then((sock) => {
        if (cancelled) return;
        const h = () => { void load(true); setMineReload((n) => n + 1); };
        sock.on('plotmap_booking', h);
        off = () => sock.off('plotmap_booking', h);
      })
      .catch(() => { /* polling still covers it */ });
    return () => { cancelled = true; off?.(); };
  }, [loadState, signedIn, load]);

  const selected = useMemo(() => plots.find((p) => p.id === selectedId) ?? null, [plots, selectedId]);
  const myPendingIds = useMemo(
    () => new Set((payload?.myRequests ?? []).filter((r) => r.status === 'pending').map((r) => r.plotId)),
    [payload?.myRequests],
  );
  const sheets = useMemo(() => (payload ? sheetsOf(payload) : []), [payload]);
  const multiSheet = sheets.length > 1;
  // A refresh can drop the sheet the user is on (owner removed it and republished):
  // fall back to the first one instead of drawing nothing.
  const sheet = sheets.find((x) => x.idx === activeSheet) ?? sheets[0];
  const sheetIdx = sheet?.idx ?? 0;
  // Single-sheet layouts (and old payloads with no `sheet` on plots) pass every
  // plot through untouched, exactly as before sheets existed.
  const sheetPlots = useMemo(
    () => (multiSheet ? plotsForSheet(plots, sheetIdx) : plots),
    [plots, multiSheet, sheetIdx],
  );
  // Crop to the drawing. Keyed on sheet + layout + version only, so a status poll
  // (which changes plot status, not geometry) never recomputes the box; a new box
  // would reset the user's zoom. Previous behaviour: the whole sheet was fitted.
  const vpRef = useRef<{ key: string; box: ReturnType<typeof computeViewport> } | null>(null);
  vpRef.current = frozenViewport(vpRef.current, `${sheetIdx}:${payload?.layoutId ?? ''}:${payload?.version ?? 0}`, () => computeViewport(sheetPlots, sheet?.viewport, payload?.viewport));
  const viewport = vpRef.current.box;
  // Live per-sheet availability for the tabs, from the repainted plots rather
  // than the payload counts, so a poll or socket update moves them too.
  const sheetTabs = useMemo(
    () => sheets.map((sh) => ({
      idx: sh.idx,
      name: sh.name,
      available: plotsForSheet(plots, sh.idx).filter((p) => p.kind === 'plot' && (p.status ?? 'available') === 'available').length,
    })),
    [sheets, plots],
  );
  const sheetName = useCallback(
    (idx: number | undefined) => sheets.find((x) => x.idx === (idx ?? 0))?.name ?? '',
    [sheets],
  );
  // Search spans every sheet; the list shows which sheet each hit is on.
  const listPlots = useMemo(() => {
    if (query.trim()) {
      const byId = new Map(plots.map((p) => [p.id, p]));
      return searchAcrossSheets(plots, query).map((h) => byId.get(h.plotId)!).filter(Boolean);
    }
    return plots.filter((p) => p.kind === 'plot');
  }, [plots, query]);

  const counts = useMemo(() => {
    const c = { available: 0, booked: 0, sold: 0, onHold: 0 };
    for (const p of plots) {
      if (p.kind !== 'plot') continue;
      if (p.status === 'booked') c.booked++;
      else if (p.status === 'sold') c.sold++;
      else if (p.status === 'on-hold') c.onHold++;
      else c.available++;
    }
    return c;
  }, [plots]);

  function pickPlot(id: string | null) {
    const sel = pickSelection(id);
    setSelectedId(sel.selectedId);
    setSheetOpen(sel.open);
    if (!sel.open) setCover(null);
  }

  function pickSheet(idx: number) {
    if (idx === sheetIdx) return;
    // The open panel belongs to a plot on the sheet being left.
    setSheetOpen(false);
    setSelectedId(null);
    // An old focus request must not re-centre when this sheet is shown again.
    setFocus(null);
    setActiveSheet(idx);
  }

  // Search results, the request lists and notification links all land here. The
  // sheet is switched in the same batch as the focus request, so the canvas gets
  // the new sheet's image and plots and the focus together: it resets its view
  // for the new image first, then centres on the plot (effect order in the canvas).
  function openPlot(id: string) {
    const idx = sheetOfPlot(plots, id);
    if (idx !== null) setActiveSheet(idx);
    setTab('map');
    setSelectedId(id);
    setSheetOpen(true);
    setFocus({ plotId: id, nonce: Date.now() });
  }

  async function onShare() {
    if (slug) await Share.share({ message: plotLayoutUrl(slug) });
  }

  if (loadState === 'loading') {
    return (
      <View style={[s.centred, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={s.stateText}>Plot map load ho raha hai</Text>
      </View>
    );
  }
  if (loadState === 'unavailable' || loadState === 'error' || !payload) {
    return (
      <View style={[s.centred, { paddingTop: insets.top }]}>
        <Text style={s.stateText}>
          {loadState === 'error' ? 'Plot map load nahi hua' : 'Plot map available nahi hai'}
        </Text>
        {loadState === 'error' ? (
          <Pressable style={s.outlineBtn} onPress={() => { void load(false); }}>
            <RefreshCw size={16} color={colors.brand} />
            <Text style={s.outlineBtnText}>Dobara try karo</Text>
          </Pressable>
        ) : null}
        <Pressable style={s.outlineBtn} onPress={() => router.back()}>
          <Text style={s.outlineBtnText}>Wapas jao</Text>
        </Pressable>
      </View>
    );
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'map', label: 'Map' },
    { key: 'plots', label: 'Plots' },
    ...(ownerSide ? [{ key: 'requests' as Tab, label: `Requests${payload.counts.pending ? ` (${payload.counts.pending})` : ''}` }] : []),
    ...(!ownerSide && signedIn ? [{ key: 'mine' as Tab, label: 'Meri requests' }] : []),
  ];

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Wapas">
          <ArrowLeft size={20} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1}>{payload.project.name || 'Plot Map'}</Text>
          {payload.project.city ? <Text style={s.sub} numberOfLines={1}>{payload.project.city}</Text> : null}
        </View>
        {slug ? (
          <Pressable onPress={onShare} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Share plot map">
            <Share2 size={20} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>

      <View style={s.tabs}>
        {tabs.map((t) => (
          <Pressable key={t.key} onPress={() => setTab(t.key)} style={[s.tab, tab === t.key && s.tabOn]}>
            <Text style={[s.tabText, tab === t.key && s.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'map' ? (
        <View style={{ flex: 1 }}>
          <View style={s.legend}>
            <LegendDot color={colors.green} text={`Available ${counts.available}`} />
            <LegendDot color={unitColors.booked} text={ownerSide ? `Booked ${counts.booked}` : `Booked / Sold ${counts.booked}`} />
            {ownerSide ? <LegendDot color={colors.slate} text={`Sold ${counts.sold}`} /> : null}
            {ownerSide && counts.onHold ? <LegendDot color={colors.yellow} text={`On hold ${counts.onHold}`} /> : null}
          </View>
          {multiSheet ? <SheetTabs sheets={sheetTabs} activeIdx={sheetIdx} onSelect={pickSheet} /> : null}
          {/* BUG-26: key={sheetIdx} used to force a full remount on every sheet
              switch so the view reset. The canvas now resets its view when
              imageUrl changes (see PlotMapCanvas reset effect), so the remount
              is no longer needed — and the old approach prevented a smooth
              same-aspect sheet transition because every switch rebuilt gestures,
              SVG layers and the Animated.Values from scratch. */}
          <PlotMapCanvas
            plots={sheetPlots}
            imageUrl={(sheet?.image ?? payload.image).url}
            imageW={(sheet?.image ?? payload.image).w}
            imageH={(sheet?.image ?? payload.image).h}
            viewport={viewport}
            selectedId={selectedId}
            myPendingIds={myPendingIds}
            ownerSide={ownerSide}
            onSelect={pickPlot}
            focus={focus}
            cover={sheetOpen && selected ? cover : null}
          />
        </View>
      ) : null}

      {tab === 'plots' ? (
        <View style={{ flex: 1 }}>
          <View style={s.searchWrap}>
            <Search size={16} color={colors.muted} />
            <TextInput
              style={s.searchInput}
              placeholder="Plot number search karo"
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Search plot number"
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
                <X size={16} color={colors.muted} />
              </Pressable>
            ) : null}
          </View>
          <FlatList
            data={listPlots}
            keyExtractor={(p) => p.id}
            contentContainerStyle={{ padding: spacing.lg, paddingBottom: 48 }}
            ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
            ListEmptyComponent={<Text style={s.empty}>Koi plot nahi mila.</Text>}
            renderItem={({ item }) => (
              <Pressable style={s.row} onPress={() => openPlot(item.id)} accessibilityRole="button" accessibilityLabel={`Plot ${item.number}, ${statusLabel(item.status, ownerSide)}`}>
                <Text style={s.rowNum}>Plot {item.number}</Text>
                {multiSheet ? <Text style={s.rowSheet} numberOfLines={1}>{sheetName(item.sheet)}</Text> : null}
                <Text style={s.rowArea}>{item.area ? `${item.area} ${item.areaUnit === 'sqft' ? 'sq ft' : item.areaUnit === 'sqyd' ? 'sq yd' : 'sq m'}` : ''}</Text>
                <Text style={s.rowStatus}>{statusLabel(item.status, ownerSide)}</Text>
              </Pressable>
            )}
          />
        </View>
      ) : null}

      {tab === 'requests' && ownerSide ? (
        <OwnerRequestsList
          projectId={projectId}
          plotId={requestPlotId}
          highlightBookingId={params.bookingId}
          onClearPlot={() => setRequestPlotId(null)}
          onChanged={() => load(true)}
          onOpenPlot={openPlot}
        />
      ) : null}

      {tab === 'mine' && signedIn && !ownerSide ? (
        <MyRequestsList projectId={projectId} reloadKey={mineReload} onChanged={() => load(true)} onOpenPlot={openPlot} />
      ) : null}

      {sheetOpen && selected && tab === 'map' ? (
        <PlotMapSheet
          plot={selected}
          projectId={projectId}
          ctx={{ signedIn, ownerSide, viewer: payload.viewer, myRequests: payload.myRequests }}
          onClose={() => setSheetOpen(false)}
          onRefresh={async () => { await load(true); setMineReload((n) => n + 1); }}
          onLogin={() => { setSheetOpen(false); router.push('/login'); }}
          onReviewRequests={(id) => { setRequestPlotId(id); setTab('requests'); }}
          sheetName={multiSheet ? sheetName(selected.sheet) : null}
          onCover={setCover}
        />
      ) : null}
    </View>
  );
}

function LegendDot({ color, text }: { color: string; text: string }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text style={s.legendText}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  centred: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream, gap: spacing.md },
  stateText: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  outlineBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.brand,
  },
  outlineBtnText: { color: colors.brand, fontWeight: '700', fontSize: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  title: { fontSize: 17, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12.5, color: colors.muted2 },
  tabs: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.full, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  tabOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  tabText: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  tabTextOn: { color: colors.white },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 12.5, color: colors.ink, fontWeight: '600' },
  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: spacing.lg, marginTop: spacing.xs,
    paddingHorizontal: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
  },
  searchInput: { flex: 1, height: 44, fontSize: 15, color: colors.ink },
  empty: { textAlign: 'center', color: colors.muted2, marginTop: 40, fontSize: 15 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, paddingHorizontal: spacing.lg, minHeight: 52,
  },
  rowNum: { fontSize: 16, fontWeight: '800', color: colors.ink, minWidth: 90 },
  rowSheet: { maxWidth: 110, fontSize: 12.5, fontWeight: '600', color: colors.muted2 },
  rowArea: { flex: 1, fontSize: 13.5, color: colors.muted2 },
  rowStatus: { fontSize: 13.5, fontWeight: '700', color: colors.brandDark },
});
