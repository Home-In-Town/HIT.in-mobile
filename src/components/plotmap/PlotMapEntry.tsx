// PlotMapEntry: the "Plot Map kholo" row shown on broker-facing property surfaces
// (group-chat property sheet and drawer, Project tab card, marketplace detail).
// It renders nothing until the gate says this is a plot project with a live map.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { LayoutTemplate } from '../../icons';
import { colors, spacing } from '../../theme';
import { plotMapAvailable } from '../../lib/plotMapGate';

export function usePlotMapGate(slug?: string | null, propertyType?: string | null, projectType?: string | null): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let alive = true;
    setOk(false);
    plotMapAvailable(slug, propertyType, projectType).then((v) => { if (alive) setOk(v); });
    return () => { alive = false; };
  }, [slug, propertyType, projectType]);
  return ok;
}

export default function PlotMapEntry({ slug, projectId, propertyType, projectType, onBeforeNavigate, style }: {
  slug?: string | null;
  projectId?: string | null;
  propertyType?: string | null;
  projectType?: string | null;
  /** Close the host sheet/modal first so the map does not open underneath it. */
  onBeforeNavigate?: () => void;
  style?: any;
}) {
  const router = useRouter();
  const ok = usePlotMapGate(slug, propertyType, projectType);
  if (!ok || !slug) return null;
  return (
    <Pressable
      style={[s.row, style]}
      onPress={() => {
        onBeforeNavigate?.();
        router.push({ pathname: '/(dashboard)/plot-map', params: { slug, ...(projectId ? { projectId } : {}) } } as any);
      }}
      accessibilityRole="button"
      accessibilityLabel="Open plot map"
    >
      <LayoutTemplate size={18} color={colors.brand} />
      <Text style={s.label}>Plot Map kholo</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  label: { color: colors.brand, fontWeight: '700', fontSize: 14 },
});