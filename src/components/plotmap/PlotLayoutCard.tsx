// PlotLayoutCard: the "Plot Layout" preview on the property detail sheet, for
// buyers and brokers who book. Read-only: the cropped drawing with coloured plot
// polygons and numbers, the Available / Booked / Sold counts, and the way into the
// native Plot Map. Renders nothing (no error text) when the project is not a plot
// project, has no published map, or the request fails. See lib/plotLayoutCard.ts.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LayoutTemplate } from '../../icons';
import { colors, radius, spacing, unitColors } from '../../theme';
import PlotMapCanvas from './PlotMapCanvas';
import { loadPlotLayoutPreview, type PlotLayoutPreview } from '../../lib/plotLayoutCard';

export function usePlotLayoutPreview(
  slug?: string | null,
  propertyType?: string | null,
  projectType?: string | null,
): PlotLayoutPreview | null {
  const [preview, setPreview] = useState<PlotLayoutPreview | null>(null);
  useEffect(() => {
    let alive = true;
    setPreview(null);
    loadPlotLayoutPreview(slug, propertyType, projectType)
      .then((v) => { if (alive) setPreview(v); })
      .catch(() => { /* hidden: the rest of the page keeps working */ });
    return () => { alive = false; };
  }, [slug, propertyType, projectType]);
  return preview;
}

export default function PlotLayoutCard({ slug, projectId, propertyType, projectType, onBeforeNavigate, style }: {
  slug?: string | null;
  projectId?: string | null;
  propertyType?: string | null;
  projectType?: string | null;
  /** Close the host sheet/modal first so the map does not open underneath it. */
  onBeforeNavigate?: () => void;
  style?: any;
}) {
  const router = useRouter();
  const preview = usePlotLayoutPreview(slug, propertyType, projectType);
  if (!preview || !slug) return null;

  const open = () => {
    onBeforeNavigate?.();
    router.push({ pathname: '/(dashboard)/plot-map', params: { slug, ...(projectId ? { projectId } : {}) } } as any);
  };
  const { counts } = preview;

  return (
    <View style={[s.card, style]}>
      <Text style={s.title}>Plot Layout</Text>
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel="Open plot map">
        <View style={s.preview} pointerEvents="none">
          <PlotMapCanvas
            plots={preview.plots}
            imageUrl={preview.imageUrl}
            imageW={preview.imageW}
            imageH={preview.imageH}
            viewport={preview.viewport}
            interactive={false}
            height={220}
          />
        </View>
      </Pressable>
      <View style={s.legend}>
        <LegendItem color={unitColors.available} label="Available" value={counts.available} />
        <LegendItem color={unitColors.booked} label="Booked" value={counts.booked} />
        <LegendItem color={unitColors.sold} label="Sold" value={counts.sold} />
      </View>
      <Text style={s.total}>{`Kul plots: ${counts.total}`}</Text>
      <Pressable style={s.cta} onPress={open} accessibilityRole="button" accessibilityLabel="Plot select karke book karo">
        <LayoutTemplate size={16} color="#fff" />
        <Text style={s.ctaText}>Plot select karke book karo</Text>
      </Pressable>
    </View>
  );
}

function LegendItem({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text style={s.legendText}>{`${label} ${value}`}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
  },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  preview: { width: '100%', height: 220, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 13, color: colors.muted2, fontWeight: '600' },
  total: { fontSize: 13, color: colors.muted2 },
  cta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    backgroundColor: colors.brand, borderRadius: radius.md, paddingVertical: 12,
  },
  ctaText: { color: '#fff', fontWeight: '800', fontSize: 14 },
});
