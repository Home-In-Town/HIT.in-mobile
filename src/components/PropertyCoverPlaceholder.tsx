// Decision 2b placeholder (now a pale-green tile, was peach) for listings that have no real cover image.
//
// WHY: the friend's redesign filled every photo slot with a bundled stock photo
// (photoFor / propertyPhotos.ts) picked at random. In a real-estate app that is
// misleading — a buyer would read the fake photo as the actual property — so we
// never port propertyPhotos.ts. Instead a listing with no cover gets this
// neutral peach/cream tile with a centred orange Building2, sized to match the
// photo slot it replaces so the card layout stays identical.

import React from 'react';
import { View, StyleSheet, ViewStyle, StyleProp } from 'react-native';
import { Building2 } from '../icons';
import { colors } from '../theme';

export default function PropertyCoverPlaceholder({
  width,
  height,
  size,
  seed: _seed,
  style,
  borderRadius,
}: {
  width?: number | string;
  height?: number | string;
  size?: number;
  // Accepted for call-site compatibility with the incoming UI (it picked one of 10
  // bundled stock photos from this). Unused: see header comment.
  seed?: string;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
}) {
  // Icon scales to the slot unless an explicit size is given; clamped so it
  // never dominates a small thumbnail or vanishes in a large hero.
  const iconSize =
    size ??
    (typeof height === 'number' ? Math.max(20, Math.min(56, Math.round(height * 0.4))) : 28);

  return (
    <View
      style={[
        s.tile,
        width != null && { width: width as any },
        height != null && { height: height as any },
        borderRadius != null && { borderRadius },
        style,
      ]}
    >
      <Building2 size={iconSize} color={colors.brand} strokeWidth={1.75} />
    </View>
  );
}

const s = StyleSheet.create({
  // Warm peach fill on a soft beige border — the friend's no-cover palette.
  // Hardcoded hexes (not theme tokens) because they are the exact placeholder
  // shades from the reference, slightly lighter than night2/line.
  tile: {
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
