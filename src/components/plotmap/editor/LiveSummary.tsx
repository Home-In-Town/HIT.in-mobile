// LiveSummary: the "published layout exists, no draft" state of the Layout Editor.
// Reads only (E2 payload from the screen). It never writes: opening this screen
// for a project with a live layout must never regenerate or republish it.
// `Naya layout import karo` is a secondary button behind a confirm.
import React, { useRef } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../../../theme';
import PlotMapCanvas from '../PlotMapCanvas';
import EditorButton from './EditorButton';
import { plotsForSheet, sheetsOf } from '../../../lib/plotMap';
import { computeViewport, frozenViewport } from '../../../lib/plotMapViewport';
import type { PlotMapPayload } from '../../../types/plotmap';

type Props = {
  payload: PlotMapPayload;
  /** "Pichla layout nahi ban paya: ..." (dismissible, in memory only). */
  banner?: string | null;
  notice?: string | null;
  onDismissBanner?: () => void;
  onOpenMap: () => void;
  onOpenRequests: () => void;
  onNewLayout: () => void;
};

export default function LiveSummary({
  payload, banner, notice, onDismissBanner, onOpenMap, onOpenRequests, onNewLayout,
}: Props) {
  const sheet = sheetsOf(payload)[0];
  const sheetPlots = plotsForSheet(payload.plots, sheet.idx);
  const vp = useRef<{ key: string; box: ReturnType<typeof computeViewport> } | null>(null);
  vp.current = frozenViewport(vp.current, `${payload.layoutId}::`, () =>
    computeViewport(sheetPlots, sheet.viewport, payload.viewport),
  );
  const c = payload.counts;

  const confirmNew = () => {
    Alert.alert(
      'Naya layout import karein?',
      'Purana live layout tab tak chalta rahega jab tak naya publish na ho.',
      [{ text: 'Nahi', style: 'cancel' }, { text: 'Haan, import karo', onPress: onNewLayout }],
    );
  };

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      {notice ? <Text style={s.notice}>{notice}</Text> : null}
      {banner ? (
        <View style={s.banner}>
          <Text style={s.bannerText}>Pichla layout nahi ban paya: {banner}</Text>
          {onDismissBanner ? (
            <Pressable style={s.dismiss} onPress={onDismissBanner} accessibilityRole="button">
              <Text style={s.dismissText}>Theek hai</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <Text style={s.title}>Layout live hai</Text>
      <View style={s.stats}>
        <Stat label="Total plots" value={c.plots} />
        <Stat label="Available" value={c.available} tone="green" />
        <Stat label="Booked" value={c.booked} />
        {typeof c.pending === 'number' ? <Stat label="Pending" value={c.pending} tone="amber" /> : null}
      </View>

      {sheet?.image ? (
        <View style={s.preview}>
          <PlotMapCanvas
            plots={sheetPlots}
            imageUrl={sheet.image.url}
            imageW={sheet.image.w}
            imageH={sheet.image.h}
            viewport={vp.current.box}
            interactive={false}
            height={220}
          />
        </View>
      ) : null}

      <EditorButton label="Plot Map kholo" onPress={onOpenMap} style={{ marginTop: spacing.lg }} />
      <EditorButton label="Booking requests" variant="secondary" onPress={onOpenRequests} style={{ marginTop: spacing.sm }} />
      <EditorButton label="Naya layout import karo" variant="ghost" onPress={confirmNew} style={{ marginTop: spacing.md }} />
    </ScrollView>
  );
}

function Stat({ label, value, tone }: { label: string; value?: number; tone?: 'green' | 'amber' }) {
  return (
    <View style={s.stat}>
      <Text style={[s.statValue, tone === 'green' && { color: colors.greenText }, tone === 'amber' && { color: colors.amberText }]}>
        {value ?? 0}
      </Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: 40 },
  title: { fontSize: 18, fontWeight: '800', color: colors.ink },
  notice: {
    fontSize: 13, color: colors.greenText, backgroundColor: colors.greenBg, borderColor: colors.greenBorder,
    borderWidth: 1, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md,
  },
  banner: {
    backgroundColor: colors.amberBg, borderColor: colors.amberBorder, borderWidth: 1, borderRadius: radius.md,
    padding: spacing.md, marginBottom: spacing.md,
  },
  bannerText: { fontSize: 13, color: colors.amberText },
  dismiss: { minHeight: 48, justifyContent: 'center' },
  dismissText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  stat: {
    flexGrow: 1, minWidth: 90, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: radius.md, padding: spacing.md,
  },
  statValue: { fontSize: 22, fontWeight: '800', color: colors.ink },
  statLabel: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  preview: {
    marginTop: spacing.lg, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.white,
  },
});
