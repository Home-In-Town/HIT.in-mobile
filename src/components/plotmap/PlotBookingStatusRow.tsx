// PlotBookingStatusRow: one compact line of Available / Booked / Sold for a plot
// project, read from the published layout plot map only (never from flat units).
// Shows "Layout not published yet" when no layout exists. Renders nothing for a
// flat project or while the first answer is loading, so flat cards are untouched.
// Palette: white card, neutral border, brand accent; the status dots keep
// their own colours because they carry meaning.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, unitColors } from '../../theme';
import { loadPlotLayoutPayload } from '../../lib/plotLayoutCard';
import {
  isPlotLike,
  plotBookingStatusFromPayload,
  LAYOUT_NOT_PUBLISHED_LABEL,
  type PlotBookingStatus,
} from '../../lib/plotBookingStatus';

export function usePlotBookingStatus(
  slug?: string | null,
  propertyType?: string | null,
  projectType?: string | null,
): PlotBookingStatus | 'loading' | null {
  const plot = isPlotLike({ propertyType, projectType });
  const [status, setStatus] = useState<PlotBookingStatus | 'loading' | null>(plot && slug ? 'loading' : null);
  useEffect(() => {
    if (!plot || !slug) { setStatus(null); return; }
    let alive = true;
    setStatus('loading');
    loadPlotLayoutPayload(slug, propertyType, projectType)
      .then((p) => { if (alive) setStatus(plotBookingStatusFromPayload(p)); })
      .catch(() => { if (alive) setStatus({ state: 'none' }); });
    return () => { alive = false; };
  }, [plot, slug, propertyType, projectType]);
  return status;
}

export default function PlotBookingStatusRow({ slug, propertyType, projectType, onPress, style }: {
  slug?: string | null;
  propertyType?: string | null;
  projectType?: string | null;
  onPress?: () => void;
  style?: any;
}) {
  const status = usePlotBookingStatus(slug, propertyType, projectType);
  if (!status || status === 'loading') return null;

  const body = status.state === 'published' ? (
    <>
      <Item color={unitColors.available} text={`${status.counts.available} available`} />
      <Item color={unitColors.booked} text={`${status.counts.booked} booked`} />
      <Item color={unitColors.sold} text={`${status.counts.sold} sold`} />
    </>
  ) : (
    <Text style={s.none}>{LAYOUT_NOT_PUBLISHED_LABEL}</Text>
  );
  if (!onPress) return <View style={[s.row, style]}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={[s.row, style]} accessibilityRole="button" accessibilityLabel="Plot booking status. View details">
      {body}
      <Text style={s.more}>›</Text>
    </Pressable>
  );
}

function Item({ color, text }: { color: string; text: string }) {
  return (
    <View style={s.item}>
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text style={s.text}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingBottom: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  dot: { width: 8, height: 8, borderRadius: 2 },
  text: { fontSize: 10, color: colors.muted2 },
  none: { fontSize: 10, color: colors.muted2, fontStyle: 'italic' },
  more: { fontSize: 14, color: colors.brand, fontWeight: '700' },
});
