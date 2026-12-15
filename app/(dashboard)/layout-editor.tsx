// layout-editor.tsx: native Layout Editor (upload, generate, check & fix, publish).
//
// Previous behaviour: the projects list sent the owner to
// sales.homeintown.in/.../layout-editor in the browser. Everything now happens in
// the app.
//
// Params: projectId, name.
//
// READ-ONLY ON MOUNT. Loading calls only E5 (list), E6 (one layout) and E2 (the live
// map, also as a probe). Generate, cancel, retry, remove, edit, publish and discard
// are called only from the button handlers below, behind one busy flag, so opening
// this screen can never regenerate or republish a live layout (requirement B11).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from '../../src/icons';
import { colors, radius, spacing } from '../../src/theme';
import ImportPanel, { type GenerateOutcome } from '../../src/components/plotmap/editor/ImportPanel';
import ProgressPanel from '../../src/components/plotmap/editor/ProgressPanel';
import ReviewPanel from '../../src/components/plotmap/editor/ReviewPanel';
import LiveSummary from '../../src/components/plotmap/editor/LiveSummary';
import EditorButton from '../../src/components/plotmap/editor/EditorButton';
import type { EditOutcome } from '../../src/components/plotmap/editor/PlotEditSheet';
import { fetchPlotMap, PlotMapError } from '../../src/lib/plotMapApi';
import {
  cancelLayout, discardLayout, editPlot, generateLayout, getLayout, listLayouts, publishLayout, removeSheet,
  retrySheet,
} from '../../src/lib/plotMapEditorApi';
import {
  applyEditResult, DEFAULT_MAX_SHEETS, describeFromError, describeSheetProblem, isOldServerEditError,
  nextAfterEdit, resolveEditorView, type EditorOp, type LiveProbe,
} from '../../src/lib/plotMapEditor';
import type { PlotMapPayload } from '../../src/types/plotmap';
import type {
  Blocker, DraftPlot, GetLayoutResponse, LayoutDetail, LayoutFailure, LayoutLimits, LayoutListItem, PlotEdit,
} from '../../src/types/plotmapEditor';

type Phase = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';
type Draft = { detail: LayoutDetail; plots: DraftPlot[]; blockers: Blocker[]; version: number };

const toDraft = (r: GetLayoutResponse): Draft => ({
  detail: r.layout,
  plots: Array.isArray(r.plots) ? r.plots : [],
  blockers: Array.isArray(r.blockers) ? r.blockers : [],
  version: typeof r.layout?.version === 'number' ? r.layout.version : 0,
});

function failureOf(r: GetLayoutResponse): LayoutFailure | null {
  const g = r.layout?.generation?.failure;
  if (g) return g;
  const sh = (r.layout?.sheets ?? []).find((x) => x.failure);
  return sh?.failure ?? null;
}

const errStatus = (e: unknown) => (e instanceof PlotMapError ? e.status : 0);

export default function LayoutEditorScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ projectId?: string; name?: string }>();
  const projectId = String(params.projectId ?? '');
  const title = params.name ? String(params.name) : 'Layout Editor';

  const [phase, setPhase] = useState<Phase>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [layouts, setLayouts] = useState<LayoutListItem[]>([]);
  const [limits, setLimits] = useState<LayoutLimits | undefined>();
  const [probe, setProbe] = useState<LiveProbe>(undefined);
  const [failures, setFailures] = useState<Record<string, LayoutFailure | null>>({});
  const [liveData, setLiveData] = useState<PlotMapPayload | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [bannerOff, setBannerOff] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writeLocked, setWriteLocked] = useState(false);
  const [oldServer, setOldServer] = useState(false);

  const busyRef = useRef(false);
  const uploadingRef = useRef(false);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const publishConflict = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // BUG-36: successive showToast() calls overwrote the current message, so only
  // the last toast in a burst was ever visible. toastQueueRef holds pending
  // messages; drainToast() shows the head and waits 4000 ms before the next one.
  // Previously: `setToast(msg); clearTimeout(timer); timer = setTimeout(clear, 4000)`.
  const toastQueueRef = useRef<string[]>([]);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => () => {
    alive.current = false;
    toastQueueRef.current = [];
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (lockTimer.current) clearTimeout(lockTimer.current);
  }, []);

  const showToast = useCallback((msg: string) => {
    // BUG-36: push to queue; only start draining if no toast is currently shown.
    toastQueueRef.current.push(msg);
    if (toastTimer.current) return; // already draining
    const drain = () => {
      const next = toastQueueRef.current.shift();
      if (!next) { setToast(null); return; }
      setToast(next);
      toastTimer.current = setTimeout(() => { toastTimer.current = null; drain(); }, 4000);
    };
    drain();
  }, []);

  const lock = useCallback((ms: number) => {
    setWriteLocked(true);
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => setWriteLocked(false), ms);
  }, []);

  const merged = useMemo(
    () => layouts.map((l) => (failures[l.id] ? { ...l, failure: failures[l.id] } : l)),
    [layouts, failures],
  );
  const view = useMemo(() => resolveEditorView(merged, probe), [merged, probe]);

  // ─── Reads ────────────────────────────────────────────────────────────────
  const loadAll = useCallback(async (silent = false) => {
    if (!projectId) { setPhase('unavailable'); return; }
    if (!silent) setPhase('loading');
    try {
      const list = await listLayouts(projectId);
      const items = Array.isArray(list.layouts) ? list.layouts : [];
      let probeVal: LiveProbe;
      let live: PlotMapPayload | null = null;
      let v = resolveEditorView(items, undefined);
      if (v.needsProbe) {
        // E5 shows only the newest 20, so an old live layout can be missing from it. One E2 read decides.
        try {
          live = await fetchPlotMap(projectId);
          probeVal = 'live';
        } catch (e) {
          probeVal = errStatus(e) === 404 ? 'none' : undefined;
        }
        v = resolveEditorView(items, probeVal);
      }

      const nextFailures: Record<string, LayoutFailure | null> = {};
      if (v.failureReadId) {
        try {
          nextFailures[v.failureReadId] = failureOf(await getLayout(projectId, v.failureReadId));
        } catch {
          nextFailures[v.failureReadId] = null; // generic text; the import panel stays usable
        }
      }
      let nextDraft: Draft | null = null;
      if ((v.view === 'generating' || v.view === 'review') && v.layoutId) {
        nextDraft = toDraft(await getLayout(projectId, v.layoutId));
      }
      if (v.view === 'live' && !live) live = await fetchPlotMap(projectId);

      if (!alive.current) return;
      setLayouts(items);
      setLimits(list.limits);
      setProbe(probeVal);
      setFailures((prev) => ({ ...prev, ...nextFailures }));
      setLiveData(live);
      setDraft(nextDraft);
      if (nextDraft) setLoadNonce((n) => n + 1);
      if (v.view !== 'live') setShowImport(false);
      if (publishConflict.current) {
        publishConflict.current = false;
        if (v.view === 'live') setNotice('Layout pehle hi publish ho chuka hai');
      }
      setPhase('ready');
    } catch (e) {
      if (!alive.current) return;
      const info = describeFromError('list', e);
      if (info.fatal) { setPhase(info.fatal); return; }
      setLoadError(info.message);
      setPhase('error');
    }
  }, [projectId]);

  useEffect(() => { loadAll(); }, [loadAll]);

  /** E6 again for the open draft (after LAYOUT_VERSION, PLOT_NOT_FOUND, E25/E26). */
  const reloadDraft = useCallback(async () => {
    const d = draftRef.current;
    if (!d) { loadAll(true); return; }
    try {
      const r = await getLayout(projectId, d.detail.id);
      if (!alive.current) return;
      if (r.layout.state !== 'review') { loadAll(true); return; }
      setDraft(toDraft(r));
      setLoadNonce((n) => n + 1);
    } catch {
      loadAll(true);
    }
  }, [projectId, loadAll]);

  // ─── Writes (button handlers only) ────────────────────────────────────────
  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, []);

  /** Maps an error to text + the follow-up reload the table in design 9 asks for. */
  const fail = useCallback((op: EditorOp, e: unknown) => {
    const info = describeFromError(op, e);
    if (info.disableMs > 0) lock(info.disableMs);
    if (info.fatal) setPhase(info.fatal);
    if (info.reload !== 'none' || !info.keepInput) showToast(info.message);
    if (info.reload === 'E5') loadAll(true);
    else if (info.reload === 'E6') reloadDraft();
    return info;
  }, [lock, showToast, loadAll, reloadDraft]);

  const onGenerate = useCallback(async (keys: string[]): Promise<GenerateOutcome> => {
    const out = await guard(async (): Promise<GenerateOutcome> => {
      try {
        await generateLayout(projectId, keys);
        setNotice(null);
        await loadAll(true);
        return {};
      } catch (e) {
        const info = fail('generate', e);
        return { error: info.message, dropKey: info.dropKey };
      }
    });
    return out ?? { error: 'Ek kaam pehle se chal raha hai.' };
  }, [guard, projectId, loadAll, fail]);

  const onCancel = useCallback(() => {
    const d = draftRef.current;
    if (!d) return;
    Alert.alert('Layout cancel karein?', 'Ban rahi sheets rok di jayengi.', [
      { text: 'Nahi', style: 'cancel' },
      {
        text: 'Cancel karo', style: 'destructive',
        onPress: () => guard(async () => {
          try { await cancelLayout(projectId, d.detail.id); await loadAll(true); } catch (e) { fail('cancel', e); }
        }),
      },
    ]);
  }, [guard, projectId, loadAll, fail]);

  const onRetrySheet = useCallback((idx: number) => {
    const d = draftRef.current;
    if (!d) return;
    guard(async () => {
      try {
        await retrySheet(projectId, d.detail.id, idx);
        // In review the layout goes back to generating, and E25 returns no plots, so reload (E6 gives the new version).
        if (nextAfterEdit('retrySheet') === 'reloadE6') await loadAll(true);
      } catch (e) { fail('retrySheet', e); }
    });
  }, [guard, projectId, loadAll, fail]);

  const onRemoveSheet = useCallback((idx: number) => {
    const d = draftRef.current;
    if (!d) return;
    guard(async () => {
      try {
        await removeSheet(projectId, d.detail.id, idx);
        // The response has no plots/reflagged (server recomputes number flags): reload E6, do not patch.
        if (nextAfterEdit('removeSheet') === 'reloadE6') await reloadDraft();
      } catch (e) { fail('removeSheet', e); }
    });
  }, [guard, projectId, reloadDraft, fail]);

  const onEdit = useCallback(async (plotId: string, edit: PlotEdit): Promise<EditOutcome> => {
    const out = await guard(async (): Promise<EditOutcome> => {
      const d = draftRef.current;
      if (!d) return { ok: false, message: 'Draft nahi mila.' };
      try {
        const res = await editPlot(projectId, d.detail.id, plotId, edit, d.version);
        // Serialised: the answer's version is what the next edit sends. Patch locally, no refetch.
        setDraft((cur) => {
          if (!cur) return cur;
          const next = applyEditResult(
            { plots: cur.plots, version: cur.version, blockers: cur.blockers },
            { plotId, deleted: 'deleted' in edit },
            res,
          );
          return { ...cur, ...next };
        });
        return { ok: true };
      } catch (e) {
        const data = (e as PlotMapError)?.data ?? {};
        const text = typeof data.error === 'string' ? data.error : (e as Error)?.message;
        if (('kind' in edit || 'area' in edit) && isOldServerEditError(errStatus(e), (e as PlotMapError)?.code, text)) {
          setOldServer(true); // server without BE-1: Area/Kind go read-only for this session
          return { ok: false, message: 'Ye edit abhi server par available nahi hai' };
        }
        return { ok: false, message: fail('edit', e).message };
      }
    });
    return out ?? { ok: false, message: 'Ek kaam pehle se chal raha hai.' };
  }, [guard, projectId, fail]);

  const onPublish = useCallback(() => {
    const d = draftRef.current;
    if (!d) return;
    guard(async () => {
      try {
        const r = await publishLayout(projectId, d.detail.id, d.version);
        const c = r?.carried;
        setNotice(
          c && (c.plots || c.bookings)
            ? `Publish ho gaya. ${c.plots ?? 0} plots aur ${c.bookings ?? 0} requests naye layout mein gayi.`
            : 'Publish ho gaya.',
        );
        await loadAll(true);
      } catch (e) {
        const info = describeFromError('publish', e);
        // NOT_DRAFT or a lost answer may mean the first publish went through: reload and say so if it did.
        if ((e as PlotMapError)?.code === 'NOT_DRAFT' || info.ambiguous) publishConflict.current = true;
        fail('publish', e);
      }
    });
  }, [guard, projectId, loadAll, fail]);

  const onDiscard = useCallback(() => {
    const d = draftRef.current;
    if (!d) return;
    guard(async () => {
      try { await discardLayout(projectId, d.detail.id); await loadAll(true); } catch (e) { fail('discard', e); }
    });
  }, [guard, projectId, loadAll, fail]);

  // ─── Navigation ───────────────────────────────────────────────────────────
  const leave = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(dashboard)/projects');
  }, [router]);

  const goBack = useCallback((): boolean => {
    if (busyRef.current) return true; // blocked while a write (publish) is running
    if (uploadingRef.current) {
      Alert.alert('Upload chal raha hai', 'Ab bahar gaye to upload ruk jayega.', [
        { text: 'Ruko', style: 'cancel' },
        { text: 'Bahar jao', style: 'destructive', onPress: leave },
      ]);
      return true;
    }
    leave();
    return true;
  }, [leave]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', goBack);
      return () => sub.remove();
    }, [goBack]),
  );

  const openMap = (tab?: 'requests') =>
    router.push({ pathname: '/(dashboard)/plot-map', params: tab ? { projectId, tab } : { projectId } });

  // ─── Render ───────────────────────────────────────────────────────────────
  const failureFor = (id?: string): string | null => {
    if (!id) return null;
    const f = failures[id];
    if (!f) return id in failures ? 'Layout nahi ban paya.' : null;
    const p = describeSheetProblem({ failure: f, state: 'failed' }, 'failed');
    return p.serverMessage && p.rawCode && !p.reason.startsWith('Code:') ? `${p.reason}. ${p.serverMessage}` : p.reason;
  };

  const renderBody = () => {
    if (phase === 'loading') {
      return <View style={s.center}><ActivityIndicator color={colors.brand} /><Text style={s.muted}>Layout dekh rahe hain...</Text></View>;
    }
    if (phase === 'unavailable') {
      return <Message text="Plot map is project ke liye enabled nahi hai" />;
    }
    if (phase === 'forbidden') {
      return <Message text="Aapko is kaam ka adhikar nahi hai" />;
    }
    if (phase === 'error') {
      return <Message text={loadError ?? 'Layout nahi khul paya.'} retry={() => loadAll()} />;
    }

    if (view.view === 'generating' && draft) {
      return (
        <ProgressPanel
          projectId={projectId}
          layoutId={draft.detail.id}
          detail={draft.detail}
          onDetail={(r) => setDraft(toDraft(r))}
          onFinished={() => loadAll(true)}
          onCancel={onCancel}
          onRetrySheet={onRetrySheet}
          busy={busy}
          writeLocked={writeLocked}
        />
      );
    }
    if (view.view === 'review' && draft) {
      return (
        <ReviewPanel
          layoutId={draft.detail.id}
          detail={draft.detail}
          plots={draft.plots}
          blockers={draft.blockers}
          version={draft.version}
          loadNonce={loadNonce}
          hasLive={layouts.some((l) => l.isLive)}
          busy={busy}
          writeLocked={writeLocked}
          oldServer={oldServer}
          onEdit={onEdit}
          onPublish={onPublish}
          onDiscard={onDiscard}
          onRetrySheet={onRetrySheet}
          onRemoveSheet={onRemoveSheet}
        />
      );
    }
    if (view.view === 'live' && liveData && !showImport) {
      return (
        <LiveSummary
          payload={liveData}
          notice={notice}
          banner={view.banner && !bannerOff ? failureFor(view.failureReadId ?? merged[0]?.id) : null}
          onDismissBanner={() => setBannerOff(true)}
          onOpenMap={() => openMap()}
          onOpenRequests={() => openMap('requests')}
          onNewLayout={() => setShowImport(true)}
        />
      );
    }
    const failedText = view.view === 'failed' && !view.neutralNote ? failureFor(view.layoutId) : null;
    return (
      <ImportPanel
        projectId={projectId}
        maxSheets={limits?.maxSheets ?? DEFAULT_MAX_SHEETS}
        writeLocked={writeLocked}
        neutralNote={view.neutralNote ? 'Aapne layout cancel kiya tha.' : null}
        failureText={failedText}
        onGenerate={onGenerate}
        onUploadingChange={(u) => { uploadingRef.current = u; }}
        onFatal={(k) => setPhase(k)}
      />
    );
  };

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable style={s.back} onPress={goBack} accessibilityRole="button" accessibilityLabel="Wapas">
          <ArrowLeft size={22} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Text style={s.sub}>Layout Editor</Text>
        </View>
        {phase === 'ready' && view.view === 'live' && !showImport ? (
          <Pressable style={s.link} onPress={() => openMap()} accessibilityRole="button">
            <Text style={s.linkText}>Plot Map</Text>
          </Pressable>
        ) : null}
        {showImport ? (
          <Pressable style={s.link} onPress={() => setShowImport(false)} accessibilityRole="button">
            <Text style={s.linkText}>Live layout</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={[s.body, { paddingBottom: insets.bottom }]}>{renderBody()}</View>

      {toast ? (
        <View style={[s.toast, { bottom: insets.bottom + 72 }]} pointerEvents="none">
          <Text style={s.toastText}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Message({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <View style={s.center}>
      <Text style={s.msg}>{text}</Text>
      {retry ? <EditorButton label="Dobara try karo" onPress={retry} style={{ marginTop: spacing.lg }} /> : null}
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
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.md },
  linkText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  body: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  muted: { fontSize: 13, color: colors.muted2 },
  msg: { fontSize: 15, color: colors.ink, textAlign: 'center' },
  toast: {
    position: 'absolute', left: spacing.lg, right: spacing.lg, backgroundColor: colors.ink,
    borderRadius: radius.md, padding: spacing.md,
  },
  toastText: { color: colors.white, fontSize: 13, textAlign: 'center' },
});
