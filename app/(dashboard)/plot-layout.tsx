// Plot layout viewer (Spacer.land-style): the project's saved plots on a
// Google satellite map, coloured by status, with a detail sheet per plot.
//
// Params: `slug` (required — the public layout route is keyed by slug) and
// `projectId` (optional; used for the permission lookup and the status PATCH,
// falls back to the layout's own id). Reached from the group-chat property
// sheet and the Projects list menu; both only offer it when canShowPlotLayout
// says there is a published layout with plots.
//
// Data: GET /public/projects/:slug/layout through projectsApiExtended.getLayout
// (15 s cache). It never touches the shared /public/projects list.
// Realtime (D7): project_layout_updated + project_units_updated sockets, a
// refetch on focus, and a 30 s poll while focused and the app is active —
// the sockets only reach members of the project / builder rooms, and a
// viewer is often neither.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Pressable, StyleSheet, TextInput, ActivityIndicator, Modal, ScrollView,
  Image, Linking, Share, Platform, AppState, useWindowDimensions,
} from 'react-native';
import MapView, { Marker, Overlay, Polygon, Polyline, PROVIDER_GOOGLE, Region } from 'react-native-maps';
import * as Location from 'expo-location';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft, Search, X, Image as ImageIcon, FileText, Info, Navigation, Locate, Share2, Mountain, Eye,
} from '../../src/icons';
import { projectsApiExtended, ApiError } from '../../src/lib/api';
import { useAuth } from '../../src/lib/authContext';
import { useSocket } from '../../src/hooks/useSocket';
import { useToast } from '../../src/components/Toast';
import { canEditUnits } from '../../src/lib/units';
import { isSafeHttpUrl } from '../../src/lib/safeUrl';
import { colors, radius, spacing } from '../../src/theme';
import PlotDetailSheet, { PLOT_STATUS_LABEL } from '../../src/components/plots/PlotDetailSheet';
import {
  applyOptimisticStatus, rollbackStatus, centroid, directionsUrl, hexWithAlpha, isAreaLabelZoom,
  isLabelZoom, layoutCenter, overlayGeometry, plotShareUrl, plotStatusColor, regionForLayout,
  searchPlots, PLOT_STATUS_COLORS, countPlots,
  feedbackTarget, noticeForPlot, statusErrorNotice, statusSuccessNotice, PLOT_NOTICE_MS,
} from '../../src/lib/plotLayout';
import type { LatLngLit, LayoutPlot, PlotNotice, PlotStatus, PublicLayout } from '../../src/lib/plotLayout';

const POLL_MS = 30_000;
const toLL = (p: LatLngLit) => ({ latitude: p.lat, longitude: p.lng });
const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';

export default function PlotLayoutScreen() {
  const params = useLocalSearchParams<{ slug?: string; projectId?: string }>();
  const slug = firstParam(params.slug).trim();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user } = useAuth();
  const toast = useToast();
  const socket = useSocket();
  const mapRef = useRef<MapView>(null);

  const [layout, setLayout] = useState<PublicLayout | null>(null);
  const layoutRef = useRef<PublicLayout | null>(null);
  layoutRef.current = layout;
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);
  const [statusOn, setStatusOn] = useState(true);
  // Zoom gates, stored as booleans so panning inside one zoom band does not
  // re-render hundreds of polygons.
  const [zoom, setZoom] = useState({ plots: true, areas: true });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Read inside async callbacks (a PATCH can finish after the sheet closed or
  // another plot was opened), so the latest value is needed, not a closure.
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  // In-sheet feedback — see the PlotNotice note in plotLayout.ts for why the
  // root toast cannot be used while the sheet (an RN Modal) is open.
  const [notice, setNotice] = useState<PlotNotice | null>(null);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [tilted, setTilted] = useState(false);
  const [gpsOn, setGpsOn] = useState(false);
  const [panel, setPanel] = useState<'gallery' | 'info' | null>(null);
  const projectId = firstParam(params.projectId) || layout?.id || '';
  const load = useCallback(async (force: boolean) => {
    if (!slug) return;
    try {
      const next = await projectsApiExtended.getLayout(slug, { force });
      setLayout(next);
      setLoadError(null);
    } catch (e: any) {
      // A failed background refetch keeps the map on screen; only the first
      // load turns into an error state.
      if (!layoutRef.current) setLoadError({ status: e instanceof ApiError ? e.status : 0, message: e?.message || 'Could not load layout' });
    }
  }, [slug]);

  // Focus = first load and every return to the screen; the poll only runs
  // while focused and the app is in the foreground.
  const loadedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    load(loadedOnce.current);
    loadedOnce.current = true;
    const t = setInterval(() => { if (AppState.currentState === 'active') load(true); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]));

  // Socket refetch. `socket.ready` in deps: a subscription made before the
  // socket resolved is a silent no-op (see useSocket).
  useEffect(() => {
    if (!projectId) return;
    const onChange = (d: { projectId?: string }) => { if (String(d?.projectId || '') === projectId) load(true); };
    const offLayout = socket.onProjectLayoutUpdated(onChange);
    const offUnits = socket.onProjectUnitsUpdated(onChange);
    return () => { offLayout(); offUnits(); };
  }, [projectId, load, socket.onProjectLayoutUpdated, socket.onProjectUnitsUpdated, socket.ready]);

  // D8: "Status badlo" only for team + builder. The public layout carries no
  // team ids, so they come from GET /projects/:id. A failure (403 / offline)
  // simply leaves the button hidden; the PATCH is the real boundary anyway.
  useEffect(() => {
    let alive = true;
    if (!projectId || !user) { setCanEdit(false); return; }
    projectsApiExtended.getById(projectId)
      .then(p => {
        if (!alive) return;
        setCanEdit(canEditUnits(user, {
          ownerId: p.owner?.id || '',
          builderId: p.builderId || '',
          coCaptains: p.coCaptains || [],
          assignedAgentId: p.assignedAgent?.id || '',
        }));
      })
      .catch(() => { if (alive) setCanEdit(false); });
    return () => { alive = false; };
  }, [projectId, user]);

  // Plot-number labels: native views snapshotted with tracksViewChanges off.
  // Same pattern as PropertyMap's trackMarkers: tracking is on for a moment
  // after the label set changes so Android captures the laid-out text (a
  // snapshot taken before layout comes out blank), then off for good.
  const [trackLabels, setTrackLabels] = useState(true);
  useEffect(() => {
    setTrackLabels(true);
    const t = setTimeout(() => setTrackLabels(false), 800);
    return () => clearTimeout(t);
  }, [layout?.plots, zoom.plots, zoom.areas]);

  const onRegionChangeComplete = useCallback((r: Region) => {
    const next = { plots: isLabelZoom(r.latitudeDelta), areas: isAreaLabelZoom(r.latitudeDelta) };
    setZoom(z => (z.plots === next.plots && z.areas === next.areas ? z : next));
  }, []);

  const initialRegion = useMemo(() => (layout ? regionForLayout(layout) : null), [layout?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (initialRegion) setZoom({ plots: isLabelZoom(initialRegion.latitudeDelta), areas: isAreaLabelZoom(initialRegion.latitudeDelta) });
  }, [initialRegion]);

  const selected = useMemo(() => layout?.plots.find(p => p.id === selectedId) || null, [layout, selectedId]);
  const results = useMemo(() => (layout ? searchPlots(layout.plots, query).slice(0, 8) : []), [layout, query]);
  const focusPlot = useCallback((plot: LayoutPlot) => {
    const c = centroid(plot.path);
    if (c) mapRef.current?.animateToRegion({ latitude: c.lat, longitude: c.lng, latitudeDelta: 0.0015, longitudeDelta: 0.0015 }, 400);
    setQuery('');
    setSelectedId(plot.id);
  }, []);

  // Feedback about one plot: inside its sheet while that sheet is open,
  // otherwise the root toast. Before, this was always toast.show(), which sat
  // under the sheet's Modal window and was never seen.
  const report = useCallback((n: PlotNotice) => {
    if (feedbackTarget(selectedIdRef.current, n.plotId) === 'sheet') setNotice(n);
    else toast.show(n.message, n.kind);
  }, [toast]);

  // Auto-clear, like the toast. Comparing identity means a newer notice raised
  // meanwhile is not wiped by the older one's timer.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(cur => (cur === notice ? null : cur)), PLOT_NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  // Optimistic: the polygon and the legend change on tap, the PATCH confirms,
  // and a failure rolls back (unless a refetch already brought newer truth —
  // see rollbackStatus) and explains why (in the sheet, see `report`).
  const changeStatus = useCallback(async (plot: LayoutPlot, next: PlotStatus) => {
    const current = layoutRef.current;
    if (!current || !projectId || busyId) return;
    const { layout: optimistic, previous } = applyOptimisticStatus(current, plot.id, next);
    if (!previous || previous === next) return;
    setLayout(optimistic);
    setBusyId(plot.id);
    try {
      const res = await projectsApiExtended.patchPlotStatus(projectId, plot.id, next);
      setLayout(l => {
        if (!l) return l;
        const confirmed = applyOptimisticStatus(l, plot.id, res.plot.status).layout;
        const sc = res.counts;
        return sc && Number.isFinite(sc.total) ? { ...confirmed, counts: sc } : confirmed;
      });
      report(statusSuccessNotice(plot.id, plot.plotNumber, PLOT_STATUS_LABEL[res.plot.status]));
    } catch (e: any) {
      setLayout(l => (l ? rollbackStatus(l, plot.id, next, previous) : l));
      const { notice: n, reload } = statusErrorNotice(plot.id, e instanceof ApiError ? e.status : 0, e?.message);
      report(n);
      if (reload) load(true);
    } finally {
      setBusyId(null);
    }
  }, [projectId, busyId, report, load]);

  // `plotId` set = called from that plot's sheet (Locate), so a failure has to
  // show inside the sheet for the same Modal reason; the toolbar passes none.
  const openDirections = useCallback((at: LatLngLit | null, plotId?: string) => {
    const fail = (message: string) => (plotId ? report({ plotId, kind: 'error', message }) : toast.show(message, 'error'));
    if (!at) { fail('Location not available'); return; }
    const { url, fallback } = directionsUrl(at.lat, at.lng, Platform.OS);
    Linking.openURL(url).catch(() => { Linking.openURL(fallback).catch(() => fail('Could not open maps')); });
  }, [toast, report]);

  const handleGps = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { toast.show('Location permission is off', 'error'); return; }
      setGpsOn(true);
      const pos = await Location.getCurrentPositionAsync({});
      mapRef.current?.animateCamera({ center: { latitude: pos.coords.latitude, longitude: pos.coords.longitude } }, { duration: 500 });
    } catch {
      toast.show('Unable to get your location', 'error');
    }
  }, [toast]);

  const handleShare = useCallback(() => {
    if (!slug) return;
    const url = plotShareUrl(slug);
    Share.share({ message: layout?.projectName ? `${layout.projectName} plot layout: ${url}` : url }).catch(() => {});
  }, [slug, layout?.projectName]);

  const handleBrochure = useCallback(() => {
    const u = layout?.media.brochurePdf;
    // Owner-entered URL: only http(s) is opened (P6-04 rule used app-wide).
    if (!isSafeHttpUrl(u)) { toast.show('No brochure for this project', 'error'); return; }
    Linking.openURL(u.trim()).catch(() => toast.show('Could not open brochure', 'error'));
  }, [layout?.media.brochurePdf, toast]);

  const toggle3d = useCallback(() => {
    const next = !tilted;
    setTilted(next);
    mapRef.current?.animateCamera({ pitch: next ? 45 : 0 }, { duration: 500 });
  }, [tilted]);
  // Overlay: UNROTATED bounds + bearing. react-native-maps 1.18 Android
  // (MapOverlay.java) reads bounds[0] as SW and bounds[1] as NE — the TS doc's
  // "top-left / bottom-right" is wrong for Android — and hands `bearing` to
  // GroundOverlay.setBearing, which turns the image clockwise around its centre.
  const overlay = useMemo(() => {
    if (!layout?.overlay) return null;
    const g = overlayGeometry(layout.overlay);
    return {
      uri: layout.overlay.imageUrl,
      bounds: [[g.bounds.south, g.bounds.west], [g.bounds.north, g.bounds.east]] as [[number, number], [number, number]],
      bearing: g.bearing,
      opacity: layout.overlay.opacity,
    };
  }, [layout?.overlay]);

  const plotShapes = useMemo(() => (layout?.plots || []).map(p => {
    const c = plotStatusColor(p.status, statusOn);
    const isSel = p.id === selectedId;
    return (
      <Polygon
        key={`pl-${p.id}`}
        coordinates={p.path.map(toLL)}
        tappable
        onPress={() => setSelectedId(p.id)}
        fillColor={hexWithAlpha(c.fill, statusOn ? 0.55 : 0.85)}
        strokeColor={isSel ? colors.white : c.stroke}
        strokeWidth={isSel ? 3 : 1}
        zIndex={isSel ? 4 : 3}
      />
    );
  }), [layout?.plots, statusOn, selectedId]);

  const areaShapes = useMemo(() => {
    if (!layout) return null;
    return (
      <>
        {layout.boundary.map(b => (
          <Polygon key={`b-${b.id}`} coordinates={b.path.map(toLL)} fillColor="rgba(0,0,0,0)" strokeColor={colors.yellow} strokeWidth={2} zIndex={1} />
        ))}
        {layout.roads.map(r => (r.geometryType === 'polyline'
          ? <Polyline key={`r-${r.id}`} coordinates={r.path.map(toLL)} strokeColor="rgba(120,113,108,0.9)" strokeWidth={6} zIndex={2} />
          : <Polygon key={`r-${r.id}`} coordinates={r.path.map(toLL)} fillColor="rgba(120,113,108,0.75)" strokeColor="rgba(87,83,78,0.9)" strokeWidth={1} zIndex={2} />
        ))}
        {layout.openSpaces.map(o => (
          <Polygon key={`o-${o.id}`} coordinates={o.path.map(toLL)} fillColor="rgba(22,163,74,0.35)" strokeColor={colors.green} strokeWidth={1} zIndex={2} />
        ))}
      </>
    );
  }, [layout?.boundary, layout?.roads, layout?.openSpaces]); // eslint-disable-line react-hooks/exhaustive-deps

  const labels = useMemo(() => {
    if (!layout) return null;
    const out: React.ReactNode[] = [];
    if (zoom.plots) {
      for (const p of layout.plots) {
        const c = centroid(p.path);
        if (!c || !p.plotNumber) continue;
        out.push(
          <Marker key={`lp-${p.id}`} coordinate={toLL(c)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={trackLabels} onPress={() => setSelectedId(p.id)}>
            <View style={s.labelWrap}><Text style={s.plotLabel}>{p.plotNumber}</Text></View>
          </Marker>,
        );
      }
    }
    if (zoom.areas) {
      for (const r of layout.roads) {
        const c = r.roadName ? centroid(r.path) : null;
        if (c) out.push(
          <Marker key={`lr-${r.id}`} coordinate={toLL(c)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={trackLabels}>
            <View style={s.labelWrap}><Text style={s.roadLabel}>{r.roadName}</Text></View>
          </Marker>,
        );
      }
      for (const o of layout.openSpaces) {
        const c = o.label ? centroid(o.path) : null;
        if (c) out.push(
          <Marker key={`lo-${o.id}`} coordinate={toLL(c)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={trackLabels}>
            <View style={s.labelWrap}><Text style={s.openLabel}>{o.label}</Text></View>
          </Marker>,
        );
      }
    }
    return out;
  }, [layout?.plots, layout?.roads, layout?.openSpaces, zoom.plots, zoom.areas, trackLabels]); // eslint-disable-line react-hooks/exhaustive-deps
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(dashboard)/projects' as any));
  const counts = layout?.counts || countPlots([]);

  const header = (
    <View style={[s.header, { paddingTop: insets.top + 8 }]}>
      <Pressable onPress={goBack} hitSlop={10} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Back">
        <ChevronLeft size={22} color={colors.ink} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text style={s.title} numberOfLines={1}>{layout?.projectName || 'Plot Layout'}</Text>
        {!!layout && <Text style={s.sub} numberOfLines={1}>{[layout.location, layout.city].filter(Boolean).join(', ') || `${counts.total} plots`}</Text>}
      </View>
    </View>
  );

  if (!slug || loadError || !layout) {
    const notFound = loadError?.status === 404;
    return (
      <View style={s.root}>
        {header}
        <View style={s.center}>
          {!slug ? <Text style={s.emptyText}>This plot layout link is incomplete.</Text>
            : loadError ? (
              <>
                <Text style={s.emptyText}>{notFound ? 'This project has no public plot layout yet.' : loadError.message}</Text>
                {!notFound && (
                  <Pressable style={s.retryBtn} onPress={() => { setLoadError(null); load(true); }} accessibilityRole="button">
                    <Text style={s.retryText}>Retry</Text>
                  </Pressable>
                )}
              </>
            ) : <ActivityIndicator color={colors.brand} size="large" />}
        </View>
      </View>
    );
  }

  const center = layoutCenter(layout);
  if (!initialRegion) {
    return (
      <View style={s.root}>
        {header}
        <View style={s.center}><Text style={s.emptyText}>No plots have been drawn for this project yet.</Text></View>
      </View>
    );
  }

  const tools: { key: string; label: string; icon: React.ReactNode; onPress: () => void; active?: boolean; show: boolean }[] = [
    { key: 'status', label: 'Status', icon: <Eye size={18} color={statusOn ? colors.white : colors.brand} />, onPress: () => setStatusOn(v => !v), active: statusOn, show: true },
    { key: 'gallery', label: 'Gallery', icon: <ImageIcon size={18} color={colors.brand} />, onPress: () => setPanel('gallery'), show: layout.media.galleryImages.length > 0 },
    { key: 'brochure', label: 'Brochure', icon: <FileText size={18} color={colors.brand} />, onPress: handleBrochure, show: !!layout.media.brochurePdf },
    { key: 'info', label: 'Info', icon: <Info size={18} color={colors.brand} />, onPress: () => setPanel('info'), show: true },
    { key: 'locate', label: 'Locate', icon: <Navigation size={18} color={colors.brand} />, onPress: () => openDirections(selected ? centroid(selected.path) : center), show: true },
    { key: 'gps', label: 'GPS', icon: <Locate size={18} color={gpsOn ? colors.white : colors.brand} />, onPress: handleGps, active: gpsOn, show: true },
    { key: 'share', label: 'Share', icon: <Share2 size={18} color={colors.brand} />, onPress: handleShare, show: true },
    { key: '3d', label: '3D', icon: <Mountain size={18} color={tilted ? colors.white : colors.brand} />, onPress: toggle3d, active: tilted, show: true },
  ];
  return (
    <View style={s.root}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFillObject}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        mapType="satellite"
        initialRegion={initialRegion}
        onRegionChangeComplete={onRegionChangeComplete}
        showsUserLocation={gpsOn}
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        pitchEnabled
        mapPadding={{ top: insets.top + 130, right: 0, bottom: 90, left: 0 }}
      >
        {overlay && (
          <Overlay image={{ uri: overlay.uri }} bounds={overlay.bounds} bearing={overlay.bearing} opacity={overlay.opacity} />
        )}
        {areaShapes}
        {plotShapes}
        {labels}
        {layout.landmarks.map((l, i) => (
          <Marker key={`lm-${i}`} coordinate={{ latitude: l.lat, longitude: l.lng }} title={l.name} description={l.type || undefined} pinColor={colors.blue} />
        ))}
      </MapView>

      {header}

      <View style={[s.topPanel, { top: insets.top + 64 }]}>
        <View style={s.searchBox}>
          <Search size={16} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search plot number"
            placeholderTextColor={colors.muted}
            style={s.searchInput}
            returnKeyType="search"
            onSubmitEditing={() => { if (results[0]) focusPlot(results[0]); }}
            accessibilityLabel="Search plot number"
          />
          {!!query && (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search"><X size={16} color={colors.muted} /></Pressable>
          )}
        </View>
        {!!query.trim() && (
          <View style={s.results}>
            {results.length === 0
              ? <Text style={s.noResult}>No plot "{query.trim()}"</Text>
              : results.map(p => (
                <Pressable key={p.id} style={s.resultRow} onPress={() => focusPlot(p)} accessibilityRole="button">
                  <View style={[s.dot, { backgroundColor: PLOT_STATUS_COLORS[p.status] }]} />
                  <Text style={s.resultText}>Plot {p.plotNumber}</Text>
                  <Text style={s.resultStatus}>{PLOT_STATUS_LABEL[p.status]}</Text>
                </Pressable>
              ))}
          </View>
        )}
        {statusOn && !query.trim() && (
          <View style={s.legend}>
            {([['available', counts.available], ['booked', counts.booked], ['sold', counts.sold], ['on-hold', counts.onHold]] as [PlotStatus, number][]).map(([k, n]) => (
              <View key={k} style={s.legendItem}>
                <View style={[s.dot, { backgroundColor: PLOT_STATUS_COLORS[k] }]} />
                <Text style={s.legendText}>{PLOT_STATUS_LABEL[k]} {n}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={[s.toolbar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.toolbarInner}>
          {tools.filter(t => t.show).map(t => (
            <Pressable
              key={t.key}
              onPress={t.onPress}
              style={[s.tool, t.active && s.toolActive]}
              accessibilityRole="button"
              accessibilityLabel={t.label}
              accessibilityState={t.active !== undefined ? { selected: !!t.active } : undefined}
            >
              {t.icon}
              <Text style={[s.toolText, t.active && { color: colors.white }]}>{t.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {selected && (
        <PlotDetailSheet
          key={selected.id}
          plot={selected}
          layout={layout}
          canEdit={canEdit && !!projectId}
          busy={busyId === selected.id}
          notice={noticeForPlot(notice, selected.id)}
          onClose={() => setSelectedId(null)}
          onChangeStatus={changeStatus}
          onLocate={p => openDirections(centroid(p.path), p.id)}
          onError={m => report({ plotId: selected.id, kind: 'error', message: m })}
        />
      )}

      <Modal visible={panel === 'gallery'} animationType="fade" onRequestClose={() => setPanel(null)}>
        <View style={s.galleryRoot}>
          <Pressable style={[s.galleryClose, { top: insets.top + 12 }]} onPress={() => setPanel(null)} accessibilityRole="button" accessibilityLabel="Close gallery">
            <X size={22} color={colors.white} />
          </Pressable>
          <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
            {layout.media.galleryImages.filter(u => isSafeHttpUrl(u)).map((u, i) => (
              <Image key={`${u}-${i}`} source={{ uri: u }} style={{ width, height: '100%' }} resizeMode="contain" accessibilityLabel={`Project photo ${i + 1}`} />
            ))}
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={panel === 'info'} transparent animationType="slide" onRequestClose={() => setPanel(null)}>
        <Pressable style={s.backdrop} onPress={() => setPanel(null)} accessibilityLabel="Close info" />
        <View style={s.infoSheet}>
          <View style={s.infoHead}>
            <Text style={s.infoTitle} numberOfLines={2}>{layout.projectName || 'Project'}</Text>
            <Pressable onPress={() => setPanel(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><X size={20} color={colors.ink} /></Pressable>
          </View>
          {!!(layout.location || layout.city) && <Text style={s.infoLine}>{[layout.location, layout.city].filter(Boolean).join(', ')}</Text>}
          <View style={s.infoCounts}>
            <InfoCount label="Total" value={counts.total} color={colors.ink} />
            <InfoCount label="Available" value={counts.available} color={PLOT_STATUS_COLORS.available} />
            <InfoCount label="Booked" value={counts.booked} color={PLOT_STATUS_COLORS.booked} />
            <InfoCount label="Sold" value={counts.sold} color={PLOT_STATUS_COLORS.sold} />
            <InfoCount label="On hold" value={counts.onHold} color={PLOT_STATUS_COLORS['on-hold']} />
          </View>
          {layout.landmarks.length > 0 && (
            <Text style={s.infoLine}>Nearby: {layout.landmarks.map(l => l.name).filter(Boolean).slice(0, 6).join(', ')}</Text>
          )}
        </View>
      </Modal>
    </View>
  );
}

function InfoCount({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={s.infoCount}>
      <Text style={[s.infoCountValue, { color }]}>{value}</Text>
      <Text style={s.infoCountLabel}>{label}</Text>
    </View>
  );
}

const card = { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md } as const;

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  header: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line, zIndex: 2 },
  iconBtn: { padding: 4 },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 11, color: colors.muted2, marginTop: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  emptyText: { fontSize: 14, color: colors.muted2, textAlign: 'center' },
  retryBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.brand },
  retryText: { color: colors.white, fontWeight: '700' },
  topPanel: { position: 'absolute', left: spacing.md, right: spacing.md, gap: spacing.sm, zIndex: 1 },
  searchBox: { ...card, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, height: 42 },
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, paddingVertical: 0 },
  results: { ...card, paddingVertical: 4 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 10 },
  resultText: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.ink },
  resultStatus: { fontSize: 12, color: colors.muted2 },
  noResult: { padding: spacing.md, fontSize: 13, color: colors.muted2 },
  legend: { ...card, flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontSize: 12, fontWeight: '700', color: colors.ink },
  dot: { width: 10, height: 10, borderRadius: 5 },
  // Padding gives Android's marker snapshot room for the text shadow, which is
  // otherwise clipped at the view edge.
  labelWrap: { padding: 3, alignItems: 'center', justifyContent: 'center' },
  plotLabel: { fontSize: 11, fontWeight: '800', color: colors.white, textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 0 }, paddingHorizontal: 2 },
  roadLabel: { fontSize: 10, fontWeight: '700', color: colors.white, backgroundColor: 'rgba(41,37,36,0.75)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  openLabel: { fontSize: 10, fontWeight: '700', color: colors.white, backgroundColor: 'rgba(21,128,61,0.8)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  toolbar: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 },
  toolbarInner: { paddingHorizontal: spacing.md, gap: spacing.sm },
  tool: { alignItems: 'center', justifyContent: 'center', gap: 3, minWidth: 64, paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  toolActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  toolText: { fontSize: 11, fontWeight: '700', color: colors.brand },
  galleryRoot: { flex: 1, backgroundColor: colors.night },
  galleryClose: { position: 'absolute', right: 16, zIndex: 2, padding: 8, borderRadius: radius.full, backgroundColor: 'rgba(0,0,0,0.5)' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  infoSheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, paddingBottom: 32, gap: spacing.md, borderWidth: 1, borderColor: colors.line },
  infoHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  infoTitle: { flex: 1, fontSize: 18, fontWeight: '800', color: colors.ink },
  infoLine: { fontSize: 13, color: colors.muted2 },
  infoCounts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  infoCount: { ...card, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, minWidth: 64 },
  infoCountValue: { fontSize: 18, fontWeight: '800' },
  infoCountLabel: { fontSize: 11, color: colors.muted2, fontWeight: '600' },
});
