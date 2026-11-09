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
  Image, Linking, Share, Platform, AppState, PixelRatio, useWindowDimensions,
} from 'react-native';
import MapView, { Marker, Overlay, Polygon, Polyline, PROVIDER_GOOGLE, Region } from 'react-native-maps';
import * as Location from 'expo-location';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft, Search, X, Image as ImageIcon, FileText, Info, Navigation, Locate, Share2, Mountain, Eye,
  MapIcon, Satellite, Layers,
} from '../../src/icons';
import { projectsApiExtended, ApiError } from '../../src/lib/api';
import { useAuth } from '../../src/lib/authContext';
import { useSocket } from '../../src/hooks/useSocket';
import { useToast } from '../../src/components/Toast';
import { isSafeHttpUrl } from '../../src/lib/safeUrl';
import { colors, radius, spacing } from '../../src/theme';
import PlotDetailSheet, { PLOT_STATUS_LABEL } from '../../src/components/plots/PlotDetailSheet';
import {
  applyOptimisticStatus, centroid, directionsUrl, hexWithAlpha, isAreaLabelZoom,
  isLabelZoom, layoutCenter, overlayGeometry, cornersToGroundOverlay, plotLayoutUrl, plotStatusColor, regionForLayout,
  searchPlots, PLOT_STATUS_COLORS, countPlots,
  feedbackTarget, noticeForPlot, statusErrorNotice, statusSuccessNotice, PLOT_NOTICE_MS,
} from '../../src/lib/plotLayout';
import type { LatLngLit, LayoutPlot, PlotNotice, PlotStatus, PublicLayout } from '../../src/lib/plotLayout';
import { statusControlMode, classifyStatusError, loadCanEditStatus, type StatusLastError } from '../../src/lib/statusControl';
import { chooseOverlayImage } from '../../src/lib/overlayImage';

const POLL_MS = 30_000;
const LOAD_TIMEOUT_MS = 15_000;
// Session-only overlay opacity steps (R9.7, D11: never saved).
const OPACITY_STEPS = [0.25, 0.5, 0.75, 1];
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
  // Status-control gate (R9.17–R9.19). canEditStatus comes from the signed-in
  // project GET; lastStatusError records a 401/403 that must hide the control
  // for the rest of the session. The actual edit/read-only decision is the pure
  // statusControlMode (src/lib/statusControl.ts), tested in 15.8.
  const [canEditStatus, setCanEditStatus] = useState<boolean | undefined>(undefined);
  const [lastStatusError, setLastStatusError] = useState<StatusLastError>('none');
  const [tilted, setTilted] = useState(false);
  const [gpsOn, setGpsOn] = useState(false);
  const [panel, setPanel] = useState<'gallery' | 'info' | null>(null);
  const projectId = firstParam(params.projectId) || layout?.id || '';
  const load = useCallback(async (force: boolean) => {
    if (!slug) return;
    try {
      // 15 s ceiling on the FIRST load (task 15.6): a stalled request turns into
      // a Retry state instead of an endless spinner. A background refetch with a
      // map already on screen is left to the fetch's own failure handling.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ApiError('Taking too long. Check your connection and retry.', 0)), LOAD_TIMEOUT_MS);
      });
      let next: PublicLayout;
      try {
        next = await Promise.race([projectsApiExtended.getLayout(slug, { force }), timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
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

  // R9.17–R9.18: the status control is for a signed-in Status_Editor only. Read
  // the server's canEditStatus from GET /projects/:id, but ONLY when signed in
  // (R9.9 — a Customer makes no authenticated layout call). loadCanEditStatus
  // short-circuits for a signed-out user, so no GET leaves the device; a failed
  // read resolves to undefined → read-only. The PATCH is still the real boundary.
  //
  // Previously this used canEditUnits over team ids fetched from the same GET,
  // which was a client-side re-derivation of a rule the server already answers;
  // canEditStatus is the server's own flag and the one R9.17 names.
  useEffect(() => {
    let alive = true;
    const signedIn = !!user;
    loadCanEditStatus(signedIn, projectId, (id) => projectsApiExtended.getById(id))
      .then((v) => { if (alive) setCanEditStatus(v); })
      .catch(() => { if (alive) setCanEditStatus(undefined); });
    return () => { alive = false; };
  }, [projectId, user]);

  const statusMode = statusControlMode({ signedIn: !!user, canEditStatus, lastError: lastStatusError });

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

  // On-screen width of the overlay in device px at the current zoom (D10). Kept
  // as a rounded number so the screen re-renders only when it meaningfully
  // changes; chooseOverlayImage compares it with the preview's pixel width.
  const [overlayWidthPx, setOverlayWidthPx] = useState(0);
  const onRegionChangeComplete = useCallback((r: Region) => {
    const next = { plots: isLabelZoom(r.latitudeDelta), areas: isAreaLabelZoom(r.latitudeDelta) };
    setZoom(z => (z.plots === next.plots && z.areas === next.areas ? z : next));
    const ov = layoutRef.current?.overlay;
    if (ov && r.longitudeDelta > 0) {
      // metres per device px = (longitudeDelta° × metres per ° of longitude) / screen px.
      const mPerDegLng = (Math.PI / 180) * 6371008.8 * Math.cos((r.latitude * Math.PI) / 180);
      const mPerPx = (r.longitudeDelta * mPerDegLng) / width;
      // `width` is in dp; the D10 test is against DEVICE pixels, hence PixelRatio.
      const px = mPerPx > 0 ? Math.round((ov.widthM / mPerPx) * PixelRatio.get()) : 0;
      setOverlayWidthPx(prev => (prev === px ? prev : px));
    }
  }, [width]);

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

  // Non-optimistic (R9.17): the pill shows the STORED status from the PATCH
  // response, never a guessed value. On failure the previously stored status
  // stays on screen (nothing was changed locally) and the error is explained in
  // the sheet; a 401/403 also hides the control for the session (R9.19) via
  // setLastStatusError. network/5xx keep the control so the user can retry.
  //
  // Previously this applied an optimistic flip and rolled back on failure, which
  // could briefly show a status the server never stored — R9.17 wants the
  // response's status, so the flip was removed.
  const changeStatus = useCallback(async (plot: LayoutPlot, next: PlotStatus) => {
    const current = layoutRef.current;
    if (!current || !projectId || busyId) return;
    if (plot.status === next) return;
    setBusyId(plot.id);
    try {
      const res = await projectsApiExtended.patchPlotStatus(projectId, plot.id, next);
      // Apply the server's stored status (res.plot.status), not `next`.
      setLayout(l => {
        if (!l) return l;
        const confirmed = applyOptimisticStatus(l, plot.id, res.plot.status).layout;
        const sc = res.counts;
        return sc && Number.isFinite(sc.total) ? { ...confirmed, counts: sc } : confirmed;
      });
      setLastStatusError('none');
      report(statusSuccessNotice(plot.id, plot.plotNumber, PLOT_STATUS_LABEL[res.plot.status]));
    } catch (e: any) {
      const httpStatus = e instanceof ApiError ? e.status : 0;
      setLastStatusError(classifyStatusError(httpStatus));
      // Keep the previously stored status: no local change was made to roll back.
      const { notice: n, reload } = statusErrorNotice(plot.id, httpStatus, e?.message);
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

  // R9.23: shares the homeintown.in Public_Plot_Page link. Previously this
  // shared plotShareUrl (homeintown.ai/plots?slug=), a page D16 says we never
  // build; the share control is also only shown when there is an overlay.
  const handleShare = useCallback(() => {
    if (!slug) return;
    const url = plotLayoutUrl(slug);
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
  // Overlay placement: UNROTATED bounds + bearing. react-native-maps 1.18 Android
  // (MapOverlay.java) reads bounds[0] as SW and bounds[1] as NE — the TS doc's
  // "top-left / bottom-right" is wrong for Android — and hands `bearing` to
  // GroundOverlay.setBearing, which turns the image clockwise around its centre.
  //
  // Placed from the 4 SERVER corners (cornersToGroundOverlay, design 7.4) so the
  // phone lands on the same four points as the web editor; a legacy response
  // with no corners falls back to overlayGeometry on centre/size/rotation, which
  // is the same model (R23.3), so such overlays do not move.
  const placement = useMemo(() => {
    const ov = layout?.overlay;
    if (!ov) return null;
    const g = cornersToGroundOverlay(ov.corners) || overlayGeometry(ov);
    return {
      bounds: [[g.bounds.south, g.bounds.west], [g.bounds.north, g.bounds.east]] as [[number, number], [number, number]],
      bearing: g.bearing,
      corners: ov.corners,
    };
  }, [layout?.overlay]);

  // Session-only overlay controls (R9.7, D11): never saved anywhere.
  const [mapKind, setMapKind] = useState<'satellite' | 'standard'>('satellite');
  const [opacityOverride, setOpacityOverride] = useState<number | null>(null);

  // Copy selection (D10, R21.3, R21.7). The preview is the default; the detail
  // copy is prefetched once the user zooms in and swapped in only after it has
  // loaded, so the overlay never blinks blank. A copy that fails to prefetch is
  // marked failed and chooseOverlayImage falls back per R21.7.
  const [previewFailed, setPreviewFailed] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [detailReady, setDetailReady] = useState(false);
  const ovPreview = layout?.overlay?.previewUrl || null;
  const ovDetail = layout?.overlay?.detailUrl || null;
  useEffect(() => { setPreviewFailed(false); setDetailFailed(false); setDetailReady(false); }, [ovPreview, ovDetail]);
  useEffect(() => {
    if (!ovPreview) return;
    let alive = true;
    Image.prefetch(ovPreview).catch(() => { if (alive) setPreviewFailed(true); });
    return () => { alive = false; };
  }, [ovPreview]);
  // The preview's pixel width: imageSize is the FULL image; the preview keeps
  // the aspect and is at most 2048 px on its longest side.
  const previewWidthPx = useMemo(() => {
    const sz = layout?.overlay?.imageSize;
    if (!sz) return null;
    const scale = Math.min(1, 2048 / Math.max(sz.width, sz.height));
    return Math.round(sz.width * scale);
  }, [layout?.overlay?.imageSize]);
  const wantsDetail = !!ovDetail && !!previewWidthPx && overlayWidthPx / previewWidthPx > 1;
  useEffect(() => {
    if (!wantsDetail || !ovDetail || detailReady || detailFailed) return;
    let alive = true;
    Image.prefetch(ovDetail)
      .then(ok => { if (alive) { if (ok) setDetailReady(true); else setDetailFailed(true); } })
      .catch(() => { if (alive) setDetailFailed(true); });
    return () => { alive = false; };
  }, [wantsDetail, ovDetail, detailReady, detailFailed]);

  const overlayUri = useMemo(() => {
    const ov = layout?.overlay;
    if (!ov) return null;
    return chooseOverlayImage({
      previewUrl: ov.previewUrl, detailUrl: ov.detailUrl, fullUrl: ov.imageUrl,
      previewWidthPx, overlayWidthPx, detailReady, previewFailed, detailFailed,
    });
  }, [layout?.overlay, previewWidthPx, overlayWidthPx, detailReady, previewFailed, detailFailed]);
  const overlayOpacity = opacityOverride ?? layout?.overlay?.opacity ?? 0.85;

  // Fit the camera to the 4 server corners once per layout (task 15.6).
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!layout || !placement?.corners || fittedFor.current === layout.id) return;
    fittedFor.current = layout.id;
    mapRef.current?.fitToCoordinates(placement.corners.map(toLL), {
      edgePadding: { top: 140, right: 40, bottom: 110, left: 40 }, animated: false,
    });
  }, [layout, placement]);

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
      {!!layout?.overlay && (
        <Pressable onPress={handleShare} hitSlop={10} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Share plot layout">
          <Share2 size={20} color={colors.ink} />
        </Pressable>
      )}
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
                <Text style={s.emptyText}>{notFound ? 'Layout not available' : loadError.message}</Text>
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
    { key: 'maptype', label: mapKind === 'satellite' ? 'Map' : 'Satellite', icon: mapKind === 'satellite' ? <MapIcon size={18} color={colors.brand} /> : <Satellite size={18} color={colors.brand} />, onPress: () => setMapKind(k => (k === 'satellite' ? 'standard' : 'satellite')), show: true },
    { key: 'opacity', label: `Opacity ${Math.round(overlayOpacity * 100)}%`, icon: <Layers size={18} color={colors.brand} />, onPress: () => setOpacityOverride(cur => { const o = cur ?? overlayOpacity; return OPACITY_STEPS.find(v => v > o + 0.001) ?? OPACITY_STEPS[0]; }), show: !!overlayUri },
    { key: '3d', label: '3D', icon: <Mountain size={18} color={tilted ? colors.white : colors.brand} />, onPress: toggle3d, active: tilted, show: true },
  ];
  return (
    <View style={s.root}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFillObject}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        mapType={mapKind}
        initialRegion={initialRegion}
        onRegionChangeComplete={onRegionChangeComplete}
        showsUserLocation={gpsOn}
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        pitchEnabled
        mapPadding={{ top: insets.top + 130, right: 0, bottom: 90, left: 0 }}
      >
        {placement && overlayUri && (
          <Overlay image={{ uri: overlayUri }} bounds={placement.bounds} bearing={placement.bearing} opacity={overlayOpacity} />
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
          statusMode={!!projectId ? statusMode : 'readonly'}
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
