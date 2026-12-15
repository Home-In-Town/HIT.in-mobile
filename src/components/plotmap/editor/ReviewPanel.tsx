// ReviewPanel: Check & fix. Sheet tabs, the draft on PlotMapCanvas, problem
// banners, a filterable plot list, and the Publish / Discard bar.
//
// Every server write is a prop callback owned by the screen (one in flight at a
// time, because each answer carries the version the next call must send). This
// component only decides what to show and asks for confirmation.
import React, { useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../../../theme';
import PlotMapCanvas, { type PlotMapFocus } from '../PlotMapCanvas';
import SheetTabs from '../SheetTabs';
import EditorButton from './EditorButton';
import PlotEditSheet, { type EditOutcome } from './PlotEditSheet';
import { plotsForSheet } from '../../../lib/plotMap';
import { computeViewport, frozenViewport } from '../../../lib/plotMapViewport';
import {
  blockerPlotIds, blockerText, canPublish, describeSheetProblem, flagLabel, flaggedPlotIds, hasFlags,
  kindLabel, nonPlotShapes, qualityNotice, reviewRows, sheetActions, sheetNeedsAttention, warningText,
  type ReviewFilter,
} from '../../../lib/plotMapEditor';
import type { PlotKind } from '../../../types/plotmap';
import type { Blocker, DraftPlot, LayoutDetail, PlotAreaUnit, PlotEdit } from '../../../types/plotmapEditor';

type Props = {
  layoutId: string;
  detail: LayoutDetail;
  plots: DraftPlot[];
  blockers: Blocker[];
  version: number;
  /** Bumps on every E6 reload, so the frozen crop is recomputed only then. */
  loadNonce: number;
  hasLive: boolean;
  busy: boolean;
  writeLocked: boolean;
  oldServer: boolean;
  onEdit: (plotId: string, edit: PlotEdit) => Promise<EditOutcome>;
  onPublish: () => void;
  onDiscard: () => void;
  onRetrySheet: (idx: number) => void;
  onRemoveSheet: (idx: number) => void;
};

const FILTERS: Array<{ key: ReviewFilter; label: string }> = [
  { key: 'all', label: 'Sab' },
  { key: 'flagged', label: 'Dhyan do' },
  { key: 'other', label: 'Anya shapes' },
];

export default function ReviewPanel({
  layoutId, detail, plots, blockers, version, loadNonce, hasLive, busy, writeLocked, oldServer,
  onEdit, onPublish, onDiscard, onRetrySheet, onRemoveSheet,
}: Props) {
  const sheets = detail.sheets ?? [];
  const [activeIdx, setActiveIdx] = useState(sheets[0]?.idx ?? 0);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<PlotMapFocus | null>(null);
  const [fullImage, setFullImage] = useState(false);
  const focusSeq = useRef(0);

  const sheet = sheets.find((x) => x.idx === activeIdx) ?? sheets[0];
  const sheetPlots = useMemo(() => plotsForSheet(plots, sheet?.idx ?? 0), [plots, sheet?.idx]);
  const flagged = useMemo(() => flaggedPlotIds(plots, blockers), [plots, blockers]);

  // Crop frozen per layout + sheet + reload. Previous behaviour: recomputed from the live plots on every
  // render, so deleting the outermost box changed the fit and snapped the user's zoom.
  const vp = useRef<{ key: string; box: ReturnType<typeof computeViewport> } | null>(null);
  vp.current = frozenViewport(vp.current, `${layoutId}:${sheet?.idx ?? 0}:${loadNonce}`, () =>
    computeViewport(sheetPlots, sheet?.viewport),
  );

  const rows = useMemo(() => reviewRows(sheetPlots, filter), [sheetPlots, filter]);
  const shapeLabels = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of nonPlotShapes(sheetPlots)) m.set(x.plot.id, x.label);
    return m;
  }, [sheetPlots]);

  const selected = plots.find((p) => p.id === selectedId) ?? null;

  const focusPlot = (id: string) => {
    const p = plots.find((x) => x.id === id);
    if (p && (p.sheet ?? 0) !== (sheet?.idx ?? 0)) setActiveIdx(p.sheet ?? 0);
    focusSeq.current += 1;
    setFocus({ plotId: id, nonce: focusSeq.current });
  };
  const open = (id: string) => { setSelectedId(id); focusPlot(id); };

  const sheetProblem = sheet && (sheet.state === 'failed' || sheet.failure) ? describeSheetProblem(sheet, 'review') : null;
  const quality = qualityNotice(sheet?.quality);
  const warnings = (sheet?.warnings ?? []).map(warningText);
  const actions = sheetActions('review', sheets.length);
  const failedSheets = sheets.filter((x) => x.state === 'failed' || !!x.failure);

  const publishOk = canPublish({ layoutState: detail.state, blockers, busy, version, locked: writeLocked, sheets });

  const confirmPublish = () => {
    const extra = hasLive ? ' Purani requests plot number se naye layout mein jayengi.' : '';
    Alert.alert('Publish karein?', `Publish karne par ye layout live ho jayega.${extra}`, [
      { text: 'Nahi', style: 'cancel' },
      { text: 'Publish karo', onPress: onPublish },
    ]);
  };
  const confirmDiscard = () => {
    Alert.alert('Draft discard karein?', 'Ye draft hat jayega.', [
      { text: 'Nahi', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onDiscard },
    ]);
  };
  const confirmRemove = (idx: number) => {
    Alert.alert('Ye sheet hatayein?', 'Is sheet ke plots bhi hat jayenge.', [
      { text: 'Nahi', style: 'cancel' },
      { text: 'Hatao', style: 'destructive', onPress: () => onRemoveSheet(idx) },
    ]);
  };

  const tabItems = sheets.map((x) => ({
    idx: x.idx,
    name: `${sheetNeedsAttention(x) ? '! ' : ''}${x.name || `Sheet ${x.idx + 1}`}`,
    available: plotsForSheet(plots, x.idx).filter((p) => p.kind === 'plot').length,
  }));

  return (
    <View style={s.fill}>
      <ScrollView style={s.banners} contentContainerStyle={{ padding: spacing.md, gap: spacing.sm }}>
        {blockers.map((b, i) => {
          const ids = blockerPlotIds(b);
          return (
            <View key={`${b.code}${i}`} style={s.blocker}>
              <Text style={s.blockerText}>{blockerText(b)}</Text>
              {ids.length > 0 ? (
                <Pressable style={s.show} onPress={() => open(ids[0])} accessibilityRole="button">
                  <Text style={s.showText}>Dikhao</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
        {quality ? (
          <View style={s.warn}>
            <Text style={s.warnText}>
              Is sheet ki quality kam lag rahi hai{quality.score != null ? ` (score ${quality.score}${quality.grade ? `, ${quality.grade}` : ''})` : ''}.
            </Text>
            {quality.messages.map((m, i) => <Text key={i} style={s.warnSmall}>{m}</Text>)}
          </View>
        ) : null}
        {warnings.map((w, i) => (
          <View key={i} style={s.warn}>
            <Text style={s.warnText}>{w.text}</Text>
            {w.serverMessage ? <Text style={s.warnSmall}>{w.serverMessage}</Text> : null}
          </View>
        ))}
        {failedSheets.map((fs) => {
          const p = describeSheetProblem(fs, 'review');
          return (
            <View key={fs.idx} style={s.blocker}>
              <Text style={s.blockerText}>{fs.name || `Sheet ${fs.idx + 1}`}: {p.reason}</Text>
              {p.serverMessage ? <Text style={s.warnSmall}>{p.serverMessage}</Text> : null}
              <View style={s.rowBtns}>
                {actions.retry ? (
                  <EditorButton label="Retry" variant="secondary" onPress={() => onRetrySheet(fs.idx)} disabled={busy || writeLocked} style={s.flex} />
                ) : null}
                {actions.remove ? (
                  <EditorButton label="Hatao" variant="danger" onPress={() => confirmRemove(fs.idx)} disabled={busy || writeLocked} style={s.flex} />
                ) : actions.discardInstead ? (
                  <EditorButton label="Poora layout discard karo" variant="danger" onPress={confirmDiscard} disabled={busy || writeLocked} style={s.flex} />
                ) : null}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {sheets.length > 1 ? <SheetTabs sheets={tabItems} activeIdx={sheet?.idx ?? 0} onSelect={setActiveIdx} /> : null}

      {sheet?.image && !sheetProblem ? (
        <PlotMapCanvas
          plots={sheetPlots}
          imageUrl={sheet.image.url}
          imageW={sheet.image.w}
          imageH={sheet.image.h}
          selectedId={selectedId}
          flaggedIds={flagged}
          kindsTappable={['plot', 'cp']}
          onSelect={(id) => (id ? open(id) : setSelectedId(null))}
          focus={focus}
          viewport={vp.current.box}
          fullImage={fullImage}
          height={260}
        />
      ) : (
        <View style={s.noImage}><Text style={s.warnSmall}>Is sheet ki image nahi dikh sakti.</Text></View>
      )}

      {sheet?.image && !sheetProblem ? (
        // Owner can look at the whole sheet to find a plot the detector missed; the map
        // itself shows only the drawing (the mask hides the table and stamps).
        <Pressable
          onPress={() => setFullImage((v) => !v)}
          style={[s.chip, s.fullToggle, fullImage && s.chipOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: fullImage }}
        >
          <Text style={[s.chipText, fullImage && s.chipTextOn]}>{fullImage ? 'Sirf map dekho' : 'Poori image dekho'}</Text>
        </Pressable>
      ) : null}
      <View style={s.chips}>
        {FILTERS.map((f) => (
          <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[s.chip, filter === f.key && s.chipOn]} accessibilityRole="button">
            <Text style={[s.chipText, filter === f.key && s.chipTextOn]}>{f.label}</Text>
          </Pressable>
        ))}
      </View>

      <FlatList
        style={s.fill}
        data={rows}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={s.empty}>{filter === 'flagged' ? 'Dhyan dene wala kuch nahi.' : 'Kuch nahi mila.'}</Text>}
        renderItem={({ item }) => (
          <Pressable style={s.item} onPress={() => open(item.id)} accessibilityRole="button">
            <Text style={s.itemTitle}>
              {item.kind === 'plot' ? `Plot ${item.number || '(number nahi)'}` : shapeLabels.get(item.id) || kindLabel(item.kind as PlotKind)}
            </Text>
            {hasFlags(item) ? <Text style={s.itemFlag}>{(item.flags ?? []).map(flagLabel).join(', ')}</Text> : null}
          </Pressable>
        )}
      />

      <View style={s.bar}>
        <EditorButton label="Discard" variant="danger" onPress={confirmDiscard} disabled={busy || writeLocked} style={s.flex} />
        <EditorButton label="Publish karo" onPress={confirmPublish} busy={busy} disabled={!publishOk} style={s.flex} />
      </View>

      <PlotEditSheet
        plot={selected}
        shapeLabel={selected ? shapeLabels.get(selected.id) : undefined}
        busy={busy}
        writeLocked={writeLocked}
        oldServer={oldServer}
        onClose={() => setSelectedId(null)}
        onSaveNumber={async (n) => { const r = await onEdit(selected!.id, { number: n }); if (r.ok) setSelectedId(null); return r; }}
        onDelete={async () => { const r = await onEdit(selected!.id, { deleted: true }); if (r.ok) setSelectedId(null); return r; }}
        onChangeKind={(k) => onEdit(selected!.id, { kind: k })}
        onSaveArea={(a: number, u: PlotAreaUnit) => onEdit(selected!.id, { area: a, areaUnit: u })}
      />
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  banners: { flexGrow: 0, maxHeight: 170 },
  blocker: {
    backgroundColor: colors.redBg, borderColor: colors.redBorder, borderWidth: 1, borderRadius: radius.md, padding: spacing.md,
  },
  blockerText: { fontSize: 13, color: colors.redText, fontWeight: '700' },
  warn: {
    backgroundColor: colors.amberBg, borderColor: colors.amberBorder, borderWidth: 1, borderRadius: radius.md, padding: spacing.md,
  },
  warnText: { fontSize: 13, color: colors.amberText, fontWeight: '700' },
  warnSmall: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  show: { minHeight: 48, justifyContent: 'center' },
  showText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  rowBtns: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  noImage: { height: 120, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  chip: {
    minHeight: 40, paddingHorizontal: 14, borderRadius: radius.full, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center',
  },
  fullToggle: { alignSelf: 'flex-start', marginLeft: spacing.md, marginTop: spacing.sm, minHeight: 48, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  chipTextOn: { color: colors.white },
  empty: { textAlign: 'center', color: colors.muted2, padding: spacing.xl },
  item: {
    minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white,
  },
  itemTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  itemFlag: { fontSize: 12, color: colors.amberText, marginTop: 2 },
  bar: {
    flexDirection: 'row', gap: spacing.md, padding: spacing.md, backgroundColor: colors.white,
    borderTopWidth: 1, borderTopColor: colors.line,
  },
});
