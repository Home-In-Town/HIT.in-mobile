/**
 * PhotoCard — property card laid out like the Godrej reference screenshot.
 *
 *   ┌───────────────────────────────────────────────┐
 *   │ ┌────────┐  Name                              │
 *   │ │ For    │  📍 Location                       │
 *   │ │ Sale   │  [BHK] [Area] [Type]               │
 *   │ │ photo  │  ₹85L | ₹13,077/sq.ft              │
 *   │ │        │  [Status] [View Project] [Chat]    │
 *   │ └────────┘                                    │
 *   └───────────────────────────────────────────────┘
 *
 * The photo is inset (rounded, with padding around it) and stretches to the
 * height of the info column, so it always lines up with the text. All three
 * bottom pills sit in the info column, to the right of the photo.
 * Blue theme (app brand token colors.brand) instead of the reference's orange.
 */

import React from 'react';
import { View, Text, Pressable, Image, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { MapPin, Eye, MessageCircle, BedDouble, Ruler, Home as HomeIcon, BadgeCheck } from '../icons';
import PropertyCoverPlaceholder from './PropertyCoverPlaceholder';
import PlotCardImage from './plotmap/PlotCardImage';
import { colors } from '../theme';



export default function PhotoCard({
  image, seed, price, chips = [], title, location,
  onPress, onViewProperty, onChat,
  style, accessibilityLabel, footer,
  status, pricePerSqft, listingLabel, plotImage,
  // Accepted for compatibility with existing callers; not drawn on this card.
  actions, broker, tag: _tag, imageHeight: _imageHeight,
}: {
  footer?: React.ReactNode;
  image?: string | null;
  seed?: string;
  tag?: string;
  price?: string;
  pricePerSqft?: string;
  /** e.g. "Under Construction" / "Ready to Move" */
  status?: string;
  /** "For Sale" / "For Rent" badge on the photo */
  listingLabel?: string;
  /**
   * Set for a project-backed card. A plot / land project then shows its layout preview
   * instead of the photo, and tapping the image opens the Plot Map (PlotCardImage).
   */
  plotImage?: Omit<React.ComponentProps<typeof PlotCardImage>, 'boxStyle' | 'children' | 'overlay'>;
  broker?: string;
  /** [BHK, area, type] — each optional */
  chips?: string[];
  title: string;
  location?: string;
  actions?: React.ReactNode;
  onPress?: () => void;
  onViewProperty?: () => void;
  onChat?: () => void;
  imageHeight?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  // Positional: [BHK, area, type]. A missing one stays missing (it must not slide
  // into the next chip's slot and pick up the wrong icon).
  const [bhk = '', area = '', type = ''] = chips;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.card, style, pressed && { opacity: 0.97, transform: [{ scale: 0.985 }] }]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
    >
      {/* Share / 3-dot (Projects + Marketplace only): top-right corner of the card. */}
      {!!actions && <View style={s.corner}>{actions}</View>}
      <View style={s.row}>
        {/* Photo: inset, rounded, stretches to the info column's height */}
        {(() => {
          const cover = image
            ? <Image source={{ uri: image }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            : <PropertyCoverPlaceholder seed={seed || title} style={StyleSheet.absoluteFill} />;
          const badge = !!listingLabel && (
            <View style={s.badge}>
              <Text style={s.badgeTxt} numberOfLines={1}>{listingLabel}</Text>
            </View>
          );
          // Plot / land cards swap the cover for the layout preview (see PlotCardImage);
          // flats and callers that pass no `plotImage` keep the plain photo box.
          return plotImage ? (
            <PlotCardImage {...plotImage} name={plotImage.name ?? title} boxStyle={s.photoBox} overlay={badge || undefined}>
              {cover}
            </PlotCardImage>
          ) : (
            <View style={s.photoBox}>{cover}{badge}</View>
          );
        })()}

        {/* Info */}
        <View style={s.info}>
          <View style={s.nameRow}>
            <Text style={[s.name, { flexShrink: 1 }, !!actions && s.nameWithActions]} numberOfLines={1}>{title}</Text>
            {!!broker && (
              <View style={s.broker}>
                <Text style={s.brokerTxt}>{broker}</Text>
                <BadgeCheck size={14} color={colors.verifiedBlue} />
              </View>
            )}
          </View>

          {(!!location || !!status) && (
            <View style={s.locRow}>
              <MapPin size={14} color={colors.brand} fill={colors.brand} />
              <Text style={s.loc} numberOfLines={2}>
                {location}
                {!!status && <Text style={s.statusInline}>{location ? '  ·  ' : ''}{status}</Text>}
              </Text>
            </View>
          )}

          {(!!bhk || !!area || !!type) && (
            <View style={s.chips}>
              {!!bhk && (
                <View style={s.chip}>
                  <BedDouble size={11} color={colors.brand} />
                  <Text style={s.chipTxt} numberOfLines={1}>{bhk}</Text>
                </View>
              )}
              {!!area && (
                <View style={s.chip}>
                  <Ruler size={11} color={colors.brand} />
                  <Text style={s.chipTxt} numberOfLines={1}>{area}</Text>
                </View>
              )}
              {!!type && (
                <View style={s.chip}>
                  <HomeIcon size={11} color={colors.brand} />
                  <Text style={s.chipTxt} numberOfLines={1}>{type}</Text>
                </View>
              )}
            </View>
          )}

          {!!price && (
            <View style={s.priceRow}>
              <Text style={s.price} numberOfLines={1}>{price}</Text>
              {!!pricePerSqft && (
                <>
                  <View style={s.priceSep} />
                  <Text style={s.priceSub} numberOfLines={1}>{pricePerSqft}</Text>
                </>
              )}
            </View>
          )}

          {footer}

          {(!!onViewProperty || !!onChat) && (
            <View style={s.actions}>
              {!!onViewProperty && (
                <Pressable
                  onPress={e => { e.stopPropagation?.(); onViewProperty(); }}
                  style={({ pressed }) => [s.pill, pressed && { opacity: 0.7 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="View Project"
                >
                  <Eye size={13} color={colors.brand} />
                  <Text style={s.pillTxt} numberOfLines={1}>View Project</Text>
                </Pressable>
              )}
              {!!onChat && (
                <Pressable
                  onPress={e => { e.stopPropagation?.(); onChat(); }}
                  style={({ pressed }) => [s.pill, s.chatPill, pressed && { opacity: 0.7 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Chat"
                >
                  <MessageCircle size={13} color={colors.brand} />
                  <Text style={[s.pillTxt, { color: colors.brand }]} numberOfLines={1}>Chat</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

export function PhotoCardIcon({ onPress, label, children }: { onPress: () => void; label: string; children: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.bgSurface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 10,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  row: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  // ~32% of the card width, as tall as the info column.
  photoBox: {
    width: '32%',
    minHeight: 120,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.primaryLight,
  },
  badge: {
    position: 'absolute', top: 8, left: 8,
    backgroundColor: colors.brand,
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 14,
  },
  badgeTxt: { color: colors.white, fontSize: 11, fontWeight: '800' },
  info: { flex: 1, minWidth: 0, gap: 5, justifyContent: 'flex-start' },
  name: { fontSize: 18, fontWeight: '800', color: colors.ink, lineHeight: 23 },
  nameWithActions: { paddingRight: 84 },
  // Title on the left; broker (full name + green tick) in the top-right corner.
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 },
  broker: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '58%', flexShrink: 0, paddingTop: 2 },
  brokerTxt: { flexShrink: 1, fontSize: 11.5, fontWeight: '700', color: colors.brand, textAlign: 'right' },
  corner: { position: 'absolute', top: 8, right: 8, flexDirection: 'row', alignItems: 'center', gap: 6, zIndex: 5 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  loc: { flex: 1, fontSize: 12, color: colors.muted2, fontWeight: '500', lineHeight: 16 },
  statusInline: { fontSize: 12, color: colors.brand, fontWeight: '700' },
  // Chips share one line when they fit and wrap only on very narrow screens.
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: colors.primaryLight, borderRadius: 12,
    paddingHorizontal: 7, paddingVertical: 4, maxWidth: '100%',
  },
  chipTxt: { fontSize: 10, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  priceRow: { flexDirection: 'row', alignItems: 'center' },
  price: { fontSize: 22, fontWeight: '900', color: colors.ink },
  priceSep: { width: 1.5, height: 18, backgroundColor: colors.line, marginHorizontal: 8 },
  priceSub: { flexShrink: 1, fontSize: 11.5, color: colors.muted2, fontWeight: '500' },
  // All three pills on one line, to the right of the photo.
  // marginTop:auto pushes the row to the bottom of the info column; flex-end puts
  // View Project then Chat in the bottom-right corner.
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginTop: 'auto', paddingTop: 2 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 9, paddingVertical: 5,
    borderRadius: 16, borderWidth: 1,
    borderColor: colors.brand, backgroundColor: colors.bgSurface,
  },
  chatPill: { borderColor: colors.brand, backgroundColor: colors.bgSurface },
  pillTxt: { fontSize: 10.5, fontWeight: '700', color: colors.brand },
  iconBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
});
