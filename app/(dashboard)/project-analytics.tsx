// project-analytics.tsx: native per-project Analytics (read-only).
//
// Previous behaviour: "View Analytics" in the Projects menu opened
// www.homeintown.in/dashboard/analytics/<id> in the browser. This screen reads the
// same endpoint (GET /analytics/projects/:id) and shows the same numbers in the app.
// Params: projectId, name (the body carries no project name).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from '../../src/icons';
import { colors, radius, spacing } from '../../src/theme';
import EditorButton from '../../src/components/plotmap/editor/EditorButton';
import { analyticsApi, ApiError } from '../../src/lib/api';
import { buildProjectAnalyticsView } from '../../src/lib/projectAnalyticsView';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; raw: unknown }
  | { kind: 'forbidden' }
  | { kind: 'error'; text: string };

function errorState(e: unknown): State {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 403) return { kind: 'forbidden' };
  if (status === 400 || status === 404) return { kind: 'error', text: 'Ye project nahi mila.' };
  return { kind: 'error', text: 'Analytics load nahi ho paya. Internet check karke dobara try karo.' };
}

export default function ProjectAnalyticsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ projectId?: string; name?: string }>();
  const projectId = String(params.projectId ?? '');
  const title = params.name ? String(params.name) : 'Analytics';

  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async (pull: boolean) => {
    if (!projectId) { setState({ kind: 'error', text: 'Ye project nahi mila.' }); return; }
    if (pull) setRefreshing(true); else setState({ kind: 'loading' });
    try {
      const raw = await analyticsApi.projectDetail(projectId);
      if (alive.current) setState({ kind: 'ready', raw });
    } catch (e) {
      if (alive.current) setState(errorState(e));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [projectId]);

  useEffect(() => { load(false); }, [load]);

  const view = useMemo(() => (state.kind === 'ready' ? buildProjectAnalyticsView(state.raw) : null), [state]);

  const renderBody = () => {
    if (state.kind === 'loading') {
      return <View style={s.center}><ActivityIndicator color={colors.brand} /></View>;
    }
    if (state.kind === 'forbidden') {
      return (
        <View style={s.center}>
          <Text style={s.msg}>Aap is project ki team mein nahi hain, isliye analytics nahi dikh sakta.</Text>
        </View>
      );
    }
    if (state.kind === 'error') {
      return (
        <View style={s.center}>
          <Text style={s.msg}>{state.text}</Text>
          <EditorButton label="Dobara try karo" onPress={() => load(false)} style={{ marginTop: spacing.lg }} />
        </View>
      );
    }
    const v = view!;
    return (
      <ScrollView
        contentContainerStyle={[s.scroll, { paddingBottom: insets.bottom + spacing.xl }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={colors.brand} colors={[colors.brand]} />}
      >
        <View style={s.tiles}>
          <View style={s.tile}><Text style={s.tileVal}>{v.visits}</Text><Text style={s.tileLbl}>Visits</Text></View>
          <View style={s.tile}><Text style={s.tileVal}>{v.uniqueLeads}</Text><Text style={s.tileLbl}>Unique leads</Text></View>
          <View style={s.tile}><Text style={s.tileVal}>{v.timeSpent}</Text><Text style={s.tileLbl}>Time spent</Text></View>
        </View>

        {v.isEmpty ? (
          <View style={s.card}><Text style={s.empty}>Abhi data nahi hai</Text></View>
        ) : (
          <>
            <View style={s.card}>
              <Text style={s.cardTitle}>Clicks ({v.ctaTotal})</Text>
              {v.bars.map((b) => (
                <View key={b.key} style={s.barRow}>
                  <Text style={s.barLbl}>{b.label}</Text>
                  <View style={s.barTrack}><View style={[s.barFill, { width: `${b.widthPct}%` }]} /></View>
                  <Text style={s.barCount}>{b.count}</Text>
                </View>
              ))}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Recent visits</Text>
              {v.recent.length === 0 ? (
                <Text style={s.empty}>Abhi data nahi hai</Text>
              ) : v.recent.map((r) => (
                <View key={r.key} style={s.visitRow}>
                  <Text style={s.visitWhen}>{r.when}</Text>
                  <Text style={s.visitDur}>{r.duration}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    );
  };

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable style={s.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Wapas">
          <ArrowLeft size={22} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Text style={s.sub}>Analytics</Text>
        </View>
      </View>
      <View style={s.body}>{renderBody()}</View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted2 },
  body: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  msg: { fontSize: 15, color: colors.ink, textAlign: 'center' },
  scroll: { padding: spacing.lg, gap: spacing.md },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  tile: {
    flex: 1, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
    paddingVertical: spacing.md, alignItems: 'center',
  },
  tileVal: { fontSize: 20, fontWeight: '800', color: colors.ink },
  tileLbl: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  card: {
    backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
    padding: spacing.md, gap: spacing.sm,
  },
  cardTitle: { fontSize: 14, fontWeight: '800', color: colors.ink },
  empty: { fontSize: 13, color: colors.muted2, textAlign: 'center', paddingVertical: spacing.md },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28 },
  barLbl: { width: 78, fontSize: 13, color: colors.ink },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.slateBg, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5, backgroundColor: colors.brand },
  barCount: { width: 32, textAlign: 'right', fontSize: 13, fontWeight: '700', color: colors.ink },
  visitRow: {
    flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm,
    borderTopWidth: 1, borderTopColor: colors.line,
  },
  visitWhen: { fontSize: 13, color: colors.ink },
  visitDur: { fontSize: 13, color: colors.muted2 },
});
