// plot-layout.tsx — Full-screen interactive plot layout viewer (Customer_Viewer).
//
// WHY THIS SCREEN: The Project Details Modal (ProjectDetailsModal.tsx) shows a
// lite-mode preview of the plot layout and a 'View Plot Layout' button. That
// button navigates here with the project slug. This screen replaces the web
// dashboard's layout editor for read-only public viewing on mobile.
//
// Design review Finding 2 fix: socket URL is derived from Expo config extras
// (not NEXT_PUBLIC_* which is a Next.js convention). Falls back to deriving
// the origin from apiUrl if socketUrl is null.
//
// socket.io-client: direct import (not dynamic) in React Native — Metro handles
// bundling; dynamic import() is not needed and may cause issues with Hermes.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Share,
  Pressable,
  ScrollView,
  Platform,
} from 'react-native';
import MapView, {
  Polygon,
  Overlay,
  Region,
  PROVIDER_GOOGLE,
} from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { io, Socket } from 'socket.io-client';

import {
  chooseOverlayImage,
  cornersToGroundOverlay,
  corners,
  plotLayoutUrl,
  searchPlots,
  PLOT_STATUS_COLORS,
} from '../../src/lib/plotLayout';
import { statusControlMode } from '../../src/lib/statusControl';
import PlotDetailSheet from '../../src/components/plots/PlotDetailSheet';
import { toLegendCounts } from '../../src/lib/plotStatusApi';
import { fetchPublicPlotMap } from '../../src/lib/plotMapApi';
import { useAuth } from '../../src/lib/authContext';
import { tokenStorage } from '../../src/lib/storage';
import { colors, radius, spacing } from '../../src/theme';
import {
  ArrowLeft,
  Search,
  Share2,
  X,
  RefreshCw,
  MapIcon,
  Satellite,
} from '../../src/icons';
import type { LayoutPlot, PublicLayout, PlotStatus } from '../../src/types/plots';

// ─── Socket URL resolution (design review Finding 2) ─────────────────────────
// Expo config extra.socketUrl is null by default (falls back to apiUrl origin).
// EXPO_PUBLIC_SOCKET_URL would be set in production via app.config.js.
const extra = (Constants.expoConfig?.extra ?? {}) as {
  socketUrl?: string | null;
  apiUrl?: string;
};
const API_URL =
  extra.apiUrl ??
  'https://sales-website-backend-624770114041.asia-south1.run.app/api';

// Strip /api suffix to get the backend origin for socket connections
const BACKEND_ORIGIN = API_URL.replace(/\/api\/?$/, '');

const SOCKET_URL: string =
  extra.socketUrl ??
  (() => {
    try {
      return new URL(API_URL).origin;
    } catch {
      return BACKEND_ORIGIN;
    }
  })();

// ─── API fetch helpers ────────────────────────────────────────────────────────

async function fetchPublicLayout(
  slug: string,
  signal?: AbortSignal,
): Promise<PublicLayout> {
  // Endpoint: GET /api/public/projects/:slug/layout (PlotLayoutService.toPublicLayout)
  const url = `${API_URL}/public/projects/${encodeURIComponent(slug)}/layout`;
  const res = await fetch(url, { signal });
  if (res.status === 404) {
    const err = new Error('NOT_FOUND') as Error & { status: number };
    err.status = 404;
    throw err;
  }
  if (!res.ok) {
    const err = new Error('FETCH_ERROR') as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function fetchCanEditStatus(
  projectId: string,
  token: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const res = await fetch(`${API_URL}/projects/${projectId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!res.ok) return false;
  const data = await res.json();
  return data?.canEditStatus === true || data?.project?.canEditStatus === true;
}

// ─── Status legend helpers ────────────────────────────────────────────────────

type Counts = { available: number; booked: number; sold: number; 'on-hold': number };

function countStatuses(plots: LayoutPlot[]): Counts {
  return plots.reduce<Counts>(
    (acc, p) => {
      const k = p.status as keyof Counts;
      if (k in acc) acc[k]++;
      return acc;
    },
    { available: 0, booked: 0, sold: 0, 'on-hold': 0 },
  );
}

const LEGEND_LABELS: Array<{ key: keyof Counts; label: string }> = [
  { key: 'available', label: 'Available' },
  { key: 'booked', label: 'Booked' },
  { key: 'sold', label: 'Sold' },
  { key: 'on-hold', label: 'On Hold' },
];

// ─── Main screen ──────────────────────────────────────────────────────────────

type LoadState = 'loading' | 'loaded' | 'not-found' | 'error';

export default function PlotLayoutScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ slug?: string; projectId?: string }>();
  const slug = params.slug ?? '';
  const { status: authStatus } = useAuth();
  const signedIn = authStatus === 'authenticated';

  // Load token from SecureStore for authenticated API calls (canEditStatus fetch)
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (signedIn) {
      tokenStorage.get().then(setToken);
    } else {
      setToken(null);
    }
  }, [signedIn]);

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [layout, setLayout] = useState<PublicLayout | null>(null);
  const [plots, setPlots] = useState<LayoutPlot[]>([]);
  const [selectedPlot, setSelectedPlot] = useState<LayoutPlot | null>(null);
  const [query, setQuery] = useState('');
  const [mapType, setMapType] = useState<'satellite' | 'standard'>('satellite');
  const [zoom, setZoom] = useState(16);
  const [overlayImageUri, setOverlayImageUri] = useState<string | null>(null);
  const [canEditStatus, setCanEditStatus] = useState<boolean | null>(null);
  const [serverCounts, setServerCounts] = useState<Counts | null>(null);
  // True when the new plot map (E1 200) is live for this project. This legacy
  // viewer then becomes read-only (addendum E-3, option a): status changes go
  // through the booking flow, not this control. Previous behaviour: the control
  // was always offered to anyone who canEditStatus. For a project where E1 answers
  // 404 nothing changes, so nobody loses their only way to mark a plot sold.
  const [newMapLive, setNewMapLive] = useState(false);
  const mapRef = useRef<MapView>(null);
  const socketRef = useRef<Socket | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ─── Load layout ────────────────────────────────────────────────────────────

  const loadLayout = useCallback(
    async (abortSignal?: AbortSignal) => {
      if (!slug) {
        setLoadState('not-found');
        return;
      }
      setLoadState('loading');
      try {
        const data = await fetchPublicLayout(slug, abortSignal);
        setLayout(data);
        setPlots(data.plots ?? []);
        setServerCounts(null);
        // Start with preview image
        const previewUri = chooseOverlayImage(
          {
            previewUrl: data.overlay?.previewUrl,
            detailUrl: data.overlay?.detailUrl,
          },
          zoom,
        );
        setOverlayImageUri(previewUri);
        setLoadState('loaded');
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (err?.status === 404 || err?.message === 'NOT_FOUND') {
          setLoadState('not-found');
        } else {
          setLoadState('error');
        }
      }
    },
    [slug, zoom],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    loadLayout(ctrl.signal).finally(() => clearTimeout(timer));
    return () => ctrl.abort();
  }, [loadLayout]);

  // ─── Fetch canEditStatus when signed in ─────────────────────────────────────

  useEffect(() => {
    if (!token || !layout?.projectId) return;
    const ctrl = new AbortController();
    fetchCanEditStatus(layout.projectId, token, ctrl.signal)
      .then(setCanEditStatus)
      .catch(() => setCanEditStatus(false));
    return () => ctrl.abort();
  }, [token, layout?.projectId]);

  // ─── Socket setup (design review Finding 2 fix) ─────────────────────────────

  useEffect(() => {
    if (!slug || loadState !== 'loaded') return;

    // Direct import of socket.io-client — Metro bundles it; no dynamic import needed.
    //
    // WHY the `/public-layout` namespace: this used to connect to the default
    // namespace (`io(SOCKET_URL)`). The backend guards that namespace with a JWT
    // (sockets/chat.socket.js), and no token is sent here, so the handshake was
    // rejected with `connect_error` every time. The screen then silently fell
    // back to the 30 s polling, so live plot status never worked on mobile.
    // `/public-layout` has no auth, takes `join {slug}` and emits `plot_status`
    // (same options as the web PublicPlotViewer). No `auth` option on purpose:
    // anonymous viewers must connect and no token should go to this namespace.
    const sock = io(`${SOCKET_URL.replace(/\/+$/, '')}/public-layout`, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: false,
      autoConnect: true,
    } as any);

    socketRef.current = sock;

    sock.on('connect', () => {
      clearPolling();
      (sock as any).emit('join', { slug }, (ack: { ok: boolean }) => {
        if (!ack?.ok) {
          startPolling();
        }
      });
    });

    sock.on('plot_status', (data: { changes: Array<{ id: string; status: string }> }) => {
      setServerCounts(null); // legend is recomputed from plots again
      setPlots((prev) =>
        prev.map((p) => {
          const change = data.changes.find((c) => c.id === p.id);
          return change ? { ...p, status: change.status as PlotStatus } : p;
        }),
      );
    });

    sock.on('disconnect', () => {
      startPolling();
    });

    sock.on('connect_error', () => {
      startPolling();
    });

    return () => {
      clearPolling();
      sock.disconnect();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, loadState]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    fetchPublicPlotMap(slug)
      .then(() => { if (!cancelled) setNewMapLive(true); })
      .catch(() => { /* 404 = legacy only: keep the control */ });
    return () => { cancelled = true; };
  }, [slug]);

  function clearPolling() {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }

  function startPolling() {
    clearPolling();
    pollingRef.current = setInterval(async () => {
      try {
        const data = await fetchPublicLayout(slug);
        setPlots(data.plots ?? []);
        setServerCounts(null);
      } catch {
        // silent — polling fallback continues
      }
    }, 30_000);
  }

  // After a 409 from the status PATCH: pull the current plots so the sheet and
  // legend show what the server really has.
  async function refreshPlots() {
    try {
      const data = await fetchPublicLayout(slug);
      const fresh = data.plots ?? [];
      setPlots(fresh);
      setServerCounts(null);
      setSelectedPlot((prev) => {
        const next = prev ? fresh.find((p) => p.id === prev.id) : null;
        return next ?? prev;
      });
    } catch {
      // keep what is on screen; the socket or 30 s poll will catch up
    }
  }

  // ─── Overlay image swap on zoom ──────────────────────────────────────────────

  function handleRegionChangeComplete(region: Region) {
    // Approximate zoom level from delta — matches how react-native-maps reports it
    const newZoom = Math.round(Math.log2(360 / region.longitudeDelta));
    if (newZoom === zoom) return;
    setZoom(newZoom);
    if (!layout?.overlay) return;
    const overlaySet = {
      previewUrl: layout.overlay.previewUrl,
      detailUrl: layout.overlay.detailUrl,
    };
    const chosen = chooseOverlayImage(overlaySet, newZoom);
    if (chosen && chosen !== overlayImageUri) {
      // Prefetch detail image before swap (R21.3)
      if (newZoom >= 18 && layout.overlay.detailUrl) {
        // Image.prefetch is a React Native API — not imported at top level to
        // avoid importing Image from react-native (not needed elsewhere here)
        const { Image } = require('react-native');
        Image.prefetch(layout.overlay.detailUrl).then(() => {
          setOverlayImageUri(chosen);
        });
      } else {
        setOverlayImageUri(chosen);
      }
    }
  }

  // ─── Map fit on load ─────────────────────────────────────────────────────────

  useEffect(() => {
    if (!layout?.overlay?.transform || !mapRef.current) return;
    const c = corners(layout.overlay.transform);
    const coords = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft].map((p) => ({
      latitude: p.lat,
      longitude: p.lng,
    }));
    mapRef.current.fitToCoordinates(coords, {
      edgePadding: { top: 60, right: 20, bottom: 100, left: 20 },
      animated: true,
    });
  }, [layout]);

  // ─── Search ──────────────────────────────────────────────────────────────────

  const matches = useMemo(() => {
    if (!query.trim()) return [];
    return searchPlots(plots, query);
  }, [plots, query]);

  function handleMatchPress(plot: LayoutPlot) {
    setSelectedPlot(plot);
    setQuery('');
    // Pan to the plot's first coordinate
    if (plot.path.length > 0 && mapRef.current) {
      const { lat, lng } = plot.path[0];
      mapRef.current.animateToRegion(
        {
          latitude: lat,
          longitude: lng,
          latitudeDelta: 0.001,
          longitudeDelta: 0.001,
        },
        400,
      );
    }
  }

  // ─── Share ───────────────────────────────────────────────────────────────────

  async function handleShare() {
    if (!slug) return;
    await Share.share({ message: plotLayoutUrl(slug) });
  }

  // ─── Overlay props ───────────────────────────────────────────────────────────

  const overlayProps = useMemo(() => {
    if (!layout?.overlay?.transform || !overlayImageUri) return null;
    const c = corners(layout.overlay.transform);
    const { bounds } = cornersToGroundOverlay(c);
    return { bounds, uri: overlayImageUri };
  }, [layout, overlayImageUri]);

  // ─── Polygon memo ────────────────────────────────────────────────────────────

  const polygons = useMemo(() => {
    return plots.map((plot) => {
      const statusColors = PLOT_STATUS_COLORS[plot.status] ?? PLOT_STATUS_COLORS.available;
      const isSelected = selectedPlot?.id === plot.id;
      return (
        <Polygon
          key={plot.id}
          coordinates={plot.path.map((p) => ({
            latitude: p.lat,
            longitude: p.lng,
          }))}
          tappable
          fillColor={
            isSelected
              ? statusColors.fill + 'CC' // ~80% opacity when selected
              : statusColors.fill + '66' // ~40% opacity normal
          }
          strokeColor={statusColors.stroke}
          strokeWidth={isSelected ? 2.5 : 1.5}
          onPress={() => setSelectedPlot(plot)}
        />
      );
    });
  }, [plots, selectedPlot]);

  // ─── Counts legend ───────────────────────────────────────────────────────────

  // The PATCH response's counts (whole project, post-change) win until the next
  // plots refresh, so the legend does not lag behind other agents' changes.
  const counts = useMemo(
    () => serverCounts ?? countStatuses(plots),
    [plots, serverCounts],
  );

  // ─── Render states ───────────────────────────────────────────────────────────

  if (loadState === 'not-found') {
    return (
      <View style={[s.centred, { paddingTop: insets.top }]}>
        <Text style={s.stateText}>Layout not available</Text>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn}>
          <Text style={s.backBtnText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loadState === 'error') {
    return (
      <View style={[s.centred, { paddingTop: insets.top }]}>
        <Text style={s.stateText}>Could not load layout</Text>
        <TouchableOpacity
          onPress={() => loadLayout()}
          style={[s.backBtn, { flexDirection: 'row', gap: spacing.xs }]}
        >
          <RefreshCw size={16} color={colors.brand} />
          <Text style={s.backBtnText}>Retry</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn}>
          <Text style={[s.backBtnText, { color: colors.muted }]}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loadState === 'loading') {
    return (
      <View style={[s.centred, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={[s.stateText, { marginTop: spacing.md }]}>Loading layout…</Text>
      </View>
    );
  }

  // ─── Full loaded view ────────────────────────────────────────────────────────

  return (
    <View style={s.root}>
      <MapView
        ref={mapRef}
        style={s.map}
        provider={PROVIDER_GOOGLE}
        mapType={mapType}
        onRegionChangeComplete={handleRegionChangeComplete}
        initialRegion={{
          latitude: layout?.overlay?.transform?.center?.lat ?? 20.5937,
          longitude: layout?.overlay?.transform?.center?.lng ?? 78.9629,
          latitudeDelta: 0.01,
          longitudeDelta: 0.01,
        }}
      >
        {/* Plot overlay image */}
        {overlayProps ? (
          <Overlay
            image={{ uri: overlayProps.uri }}
            bounds={overlayProps.bounds as any}
            bearing={
              layout?.overlay?.transform
                ? cornersToGroundOverlay(corners(layout.overlay.transform)).bearing
                : 0
            }
            opacity={0.8}
          />
        ) : null}

        {/* Plot polygons */}
        {polygons}
      </MapView>

      {/* Header bar */}
      <View
        style={[s.header, { paddingTop: insets.top + spacing.xs }]}
        pointerEvents="box-none"
      >
        <View style={s.headerInner}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={s.iconBtn}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <ArrowLeft size={20} color={colors.ink} />
          </TouchableOpacity>

          <Text style={s.headerTitle} numberOfLines={1}>
            {layout?.projectName ?? 'Plot Layout'}
          </Text>

          <View style={s.headerActions}>
            {/* Map / Satellite toggle */}
            <TouchableOpacity
              onPress={() =>
                setMapType((prev) => (prev === 'satellite' ? 'standard' : 'satellite'))
              }
              style={s.iconBtn}
              accessibilityRole="button"
              accessibilityLabel="Toggle map type"
            >
              {mapType === 'satellite' ? (
                <MapIcon size={20} color={colors.ink} />
              ) : (
                <Satellite size={20} color={colors.ink} />
              )}
            </TouchableOpacity>

            {/* Share button — only shown when overlay exists */}
            {layout?.overlay ? (
              <TouchableOpacity
                onPress={handleShare}
                style={s.iconBtn}
                accessibilityRole="button"
                accessibilityLabel="Share plot layout"
              >
                <Share2 size={20} color={colors.ink} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>

      {/* Status legend */}
      <View style={s.legendBar} pointerEvents="none">
        {LEGEND_LABELS.map(({ key, label }) => {
          const col = PLOT_STATUS_COLORS[key];
          return (
            <View key={key} style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: col.fill }]} />
              <Text style={s.legendText}>
                {label} ({counts[key]})
              </Text>
            </View>
          );
        })}
      </View>

      {/* Search bar */}
      <View style={s.searchWrap}>
        <Search size={16} color={colors.muted} style={{ flexShrink: 0 }} />
        <TextInput
          style={s.searchInput}
          placeholder="Search plot number…"
          placeholderTextColor={colors.muted}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search plot number"
        />
        {query.length > 0 ? (
          <TouchableOpacity
            onPress={() => setQuery('')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <X size={16} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Search results dropdown */}
      {query.trim().length > 0 ? (
        <View style={s.searchResults}>
          {matches.length === 0 ? (
            <Text style={s.noMatchText}>No plot found</Text>
          ) : (
            <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 180 }}>
              {matches.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={s.matchRow}
                  onPress={() => handleMatchPress(p)}
                  accessibilityRole="button"
                  accessibilityLabel={`Select plot ${p.plotNumber}`}
                >
                  <Text style={s.matchText}>Plot {p.plotNumber}</Text>
                  <Text style={s.matchStatus}>
                    {p.status.charAt(0).toUpperCase() + p.status.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Plot detail sheet */}
      {selectedPlot ? (
        <PlotDetailSheet
          plot={selectedPlot}
          layout={layout!}
          signedIn={!!token}
          canEditStatus={newMapLive ? false : canEditStatus}
          onConflict={refreshPlots}
          onStatusChange={(id, newStatus, serverCountsIn) => {
            setServerCounts(serverCountsIn ? toLegendCounts(serverCountsIn) : null);
            setPlots((prev) =>
              prev.map((p) => (p.id === id ? { ...p, status: newStatus } : p)),
            );
            setSelectedPlot((prev) =>
              prev?.id === id ? { ...prev, status: newStatus } : prev,
            );
          }}
          onClose={() => setSelectedPlot(null)}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  map: { flex: 1 },
  centred: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
    gap: spacing.md,
  },
  stateText: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  backBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: { color: colors.brand, fontWeight: '700', fontSize: 14 },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: spacing.md,
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: radius.xl,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    // Shadow
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  headerTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
    marginHorizontal: spacing.xs,
  },
  headerActions: { flexDirection: 'row', gap: spacing.xs },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  legendBar: {
    position: 'absolute',
    top: 70,
    left: 0,
    right: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: 'rgba(255,255,255,0.88)',
    marginHorizontal: spacing.md,
    borderRadius: radius.lg,
    shadowColor: '#000',
    shadowOpacity: 0.07,
    shadowRadius: 4,
    elevation: 2,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 11, color: colors.ink, fontWeight: '500' },
  searchWrap: {
    position: 'absolute',
    bottom: 100,
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 10 : 6,
    gap: spacing.xs,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.ink,
    paddingVertical: 0,
  },
  searchResults: {
    position: 'absolute',
    bottom: 148,
    left: spacing.md,
    right: spacing.md,
    backgroundColor: '#fff',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
    overflow: 'hidden',
  },
  noMatchText: {
    padding: spacing.md,
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
  },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  matchText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  matchStatus: { fontSize: 12, color: colors.muted },
});
