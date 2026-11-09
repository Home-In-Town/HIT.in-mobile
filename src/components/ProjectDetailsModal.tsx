// Full project details popup — opens from the Projects list (grid + list views).
// Shows cover, gallery, pricing, configuration, amenities, RERA and status.

import React from 'react';
import {
  Modal, View, Text, ScrollView, Pressable, Image, StyleSheet, Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X, MapPin, IndianRupee, BedDouble, Ruler, CheckCircle,
  Building2, Layers, Compass, Landmark,
} from '../icons';
import MapView, { Overlay, PROVIDER_GOOGLE } from 'react-native-maps';
import { useRouter } from 'expo-router';
import { Project } from '../lib/api';
import { colors, radius, spacing } from '../theme';
import { Eye, Share2 } from '../icons';
import PropertyCoverPlaceholder from './PropertyCoverPlaceholder';
import { cleanAreaText } from '../lib/displayText';
import { usePlotLayoutOverlay } from '../hooks/usePlotLayoutOverlay';
import { chooseOverlayImage } from '../lib/overlayImage';
import { cornersToGroundOverlay, overlayGeometry, regionForLayout, plotLayoutUrl } from '../lib/plotLayout';

// Share is imported from react-native separately so the lint rule that wants
// the icon `Share2` and the API `Share` kept distinct stays satisfied.
import { Share as RNShare } from 'react-native';

const { width: SCREEN_W } = Dimensions.get('window');

function fmtPrice(n?: number): string {
  if (!n) return 'POA';
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  return `₹${n.toLocaleString('en-IN')}`;
}

function coverOf(p: Project): string | null {
  if (!p.coverImage) return null;
  return typeof p.coverImage === 'string' ? p.coverImage : (p.coverImage as any).url ?? null;
}

function urlOf(m: any): string | null {
  if (!m) return null;
  return typeof m === 'string' ? m : m.url ?? null;
}

function statusLabel(s: string): string {
  if (s === 'ready-to-move' || s === 'ready') return 'Ready to Move';
  if (s === 'under-construction') return 'Under Construction';
  if (s === 'pre-launch') return 'Pre Launch';
  return s;
}

function propertyLabel(p: Project): string {
  if (p.propertyType) return p.propertyType;
  if (p.category) return p.category;
  if (p.type === 'plot') return 'Plot';
  return 'Apartment';
}

export default function ProjectDetailsModal({ project, onClose }: {
  project: Project | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Inline plot-layout preview (R9.2, R9.14): same public layout response as the
  // full viewer. null overlay (or a draft / failed fetch) → no card, no button,
  // no share, and no error is shown.
  const plotLayout = usePlotLayoutOverlay(project && project.isPublished ? project.slug : null);
  if (!project) return null;

  const cover = coverOf(project);
  const gallery = (project.galleryImages || []).map(urlOf).filter(Boolean) as string[];

  return (
    <Modal visible={!!project} animationType="slide" transparent onRequestClose={onClose}>
      <View style={m.overlay}>
        <Pressable style={m.backdropTouch} onPress={onClose} />
        <View style={m.sheet}>
          {/* Grabber + close */}
          <View style={m.topBar}>
            <View style={m.grabber} />
            <Pressable onPress={onClose} hitSlop={10} style={m.closeBtn}>
              <X size={20} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView
            style={m.scroll}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
          >
            {/* Cover. Real cover renders as before; no-cover shows the decision-2b
                placeholder sized to the cover slot — NOT a fake stock photo. */}
            {cover ? (
              <Image source={{ uri: cover }} style={m.cover} resizeMode="cover" />
            ) : (
              <PropertyCoverPlaceholder style={m.cover} size={44} />
            )}

            <View style={m.pad}>
              {/* Title + location */}
              <Text style={m.name}>{project.name}</Text>
              <View style={m.locRow}>
                <MapPin size={14} color={colors.brand} />
                <Text style={m.loc}>{project.location ? `${project.location}, ` : ''}{project.city}</Text>
              </View>

              {/* Badges */}
              <View style={m.badgeRow}>
                <View style={[m.badge, project.isPublished ? m.badgeLive : m.badgeDraft]}>
                  <Text style={[m.badgeText, { color: project.isPublished ? colors.greenText : colors.muted2 }]}>
                    {project.isPublished ? 'Published' : 'Draft'}
                  </Text>
                </View>
                <View style={[m.badge, m.badgeNeutral]}>
                  <Text style={[m.badgeText, { color: '#6E5B43' }]}>{statusLabel(project.projectStatus)}</Text>
                </View>
                {project.reraApproved && (
                  <View style={[m.badge, m.badgeRera]}>
                    <CheckCircle size={11} color={colors.brand} />
                    <Text style={[m.badgeText, { color: colors.brand }]}>RERA</Text>
                  </View>
                )}
              </View>

              {/* Plot layout preview: non-interactive lite map, always the Preview_Copy. */}
              {!!plotLayout?.overlay && (
                <PlotLayoutPreview
                  layout={plotLayout}
                  onOpen={() => {
                    onClose();
                    router.push({ pathname: '/(dashboard)/plot-layout', params: { slug: project.slug || '', projectId: project.id } } as any);
                  }}
                  onShare={() => {
                    const url = plotLayoutUrl(project.slug || '');
                    RNShare.share({ message: `${project.name} plot layout: ${url}` }).catch(() => {});
                  }}
                />
              )}

              {/* Price highlight */}
              <View style={m.priceCard}>
                <IndianRupee size={18} color={colors.brand} />
                <View>
                  <Text style={m.priceLabel}>Starting Price</Text>
                  <Text style={m.priceValue}>{fmtPrice(project.startingPrice)}</Text>
                </View>
                {project.pricePerSqFt ? (
                  <View style={m.pricePerSqft}>
                    <Text style={m.priceLabel}>Per sq ft</Text>
                    <Text style={m.priceValueSmall}>₹{project.pricePerSqFt.toLocaleString('en-IN')}</Text>
                  </View>
                ) : null}
              </View>

              {/* Key details grid */}
              <Text style={m.sectionTitle}>Overview</Text>
              <View style={m.grid}>
                <Detail icon={<Building2 size={15} color={colors.brand} />} label="Property Type" value={propertyLabel(project)} />
                <Detail icon={<Layers size={15} color={colors.brand} />} label="Status" value={statusLabel(project.projectStatus)} />
                {project.bhkOptions?.length ? (
                  <Detail icon={<BedDouble size={15} color={colors.brand} />} label="Configuration" value={project.bhkOptions.join(', ')} />
                ) : null}
                {/* Previous behaviour: `project.carpetAreaRange ?` passed for a
                    literal "undefined" string and rendered it as the Carpet Area
                    value. cleanAreaText collapses those placeholders to '' so the
                    whole Detail row is omitted. */}
                {cleanAreaText(project.carpetAreaRange) ? (
                  <Detail icon={<Ruler size={15} color={colors.brand} />} label="Carpet Area" value={cleanAreaText(project.carpetAreaRange)} />
                ) : null}
                {project.gatedCommunity ? (
                  <Detail icon={<Compass size={15} color={colors.brand} />} label="Community" value="Gated Community" />
                ) : null}
                {project.reraNumber ? (
                  <Detail icon={<Landmark size={15} color={colors.brand} />} label="RERA No." value={project.reraNumber} />
                ) : null}
                <Detail icon={<IndianRupee size={15} color={colors.brand} />} label="Bank Loan" value={project.bankLoanAvailable ? 'Available' : 'Not available'} />
              </View>

              {/* Amenities */}
              {project.amenities?.length ? (
                <>
                  <Text style={m.sectionTitle}>Amenities</Text>
                  <View style={m.chipsWrap}>
                    {project.amenities.map((a) => (
                      <View key={a} style={m.amenityChip}>
                        <Text style={m.amenityText}>{a}</Text>
                      </View>
                    ))}
                  </View>
                </>
              ) : null}

              {/* Gallery */}
              {gallery.length ? (
                <>
                  <Text style={m.sectionTitle}>Gallery</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                    {gallery.map((g, i) => (
                      <Image key={i} source={{ uri: g }} style={m.galleryImg} resizeMode="cover" />
                    ))}
                  </ScrollView>
                </>
              ) : null}

              {/* Owner */}
              {project.owner?.name ? (
                <>
                  <Text style={m.sectionTitle}>Listed By</Text>
                  <View style={m.ownerRow}>
                    <View style={m.ownerAvatar}><Text style={m.ownerInitial}>{project.owner.name.charAt(0).toUpperCase()}</Text></View>
                    <View>
                      <Text style={m.ownerName}>{project.owner.name}</Text>
                      <Text style={m.ownerRole}>{project.owner.companyName || project.owner.role}</Text>
                    </View>
                  </View>
                </>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function PlotLayoutPreview({ layout, onOpen, onShare }: {
  layout: NonNullable<ReturnType<typeof usePlotLayoutOverlay>>;
  onOpen: () => void;
  onShare: () => void;
}) {
  const ov = layout.overlay!;
  const g = cornersToGroundOverlay(ov.corners) || overlayGeometry(ov);
  // Always the Preview_Copy (never zoomed in here); a legacy overlay falls back
  // to the full image, a failed preview is not retried in this small card.
  const uri = chooseOverlayImage({
    previewUrl: ov.previewUrl, detailUrl: ov.detailUrl, fullUrl: ov.imageUrl,
    previewWidthPx: null, overlayWidthPx: 0, detailReady: false, previewFailed: false, detailFailed: false,
  });
  const region = regionForLayout({ lat: layout.lat, lng: layout.lng, boundary: layout.boundary, plots: layout.plots })
    ?? { latitude: ov.center.lat, longitude: ov.center.lng, latitudeDelta: 0.003, longitudeDelta: 0.003 };
  // Frame the overlay itself: it is the subject of the card.
  const overlayRegion = {
    latitude: ov.center.lat,
    longitude: ov.center.lng,
    latitudeDelta: Math.max((g.bounds.north - g.bounds.south) * 1.6, region.latitudeDelta * 0.2, 0.0015),
    longitudeDelta: Math.max((g.bounds.east - g.bounds.west) * 1.6, region.longitudeDelta * 0.2, 0.0015),
  };
  return (
    <View style={m.plotCard}>
      <View style={m.plotMapWrap} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <MapView
          style={StyleSheet.absoluteFillObject}
          provider={PROVIDER_GOOGLE}
          liteMode
          mapType="satellite"
          initialRegion={overlayRegion}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
        >
          {!!uri && (
            <Overlay
              image={{ uri }}
              bounds={[[g.bounds.south, g.bounds.west], [g.bounds.north, g.bounds.east]]}
              bearing={g.bearing}
              opacity={ov.opacity}
            />
          )}
        </MapView>
      </View>
      <View style={m.plotActions}>
        <Pressable style={m.plotPrimary} onPress={onOpen} accessibilityRole="button" accessibilityLabel="View plot layout">
          <Eye size={16} color={colors.white} />
          <Text style={m.plotPrimaryText}>View Plot Layout</Text>
        </Pressable>
        <Pressable style={m.plotOutline} onPress={onShare} accessibilityRole="button" accessibilityLabel="Share plot layout">
          <Share2 size={16} color={colors.brand} />
          <Text style={m.plotOutlineText}>Share</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Detail({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <View style={m.detailBox}>
      <View style={m.detailHead}>{icon}<Text style={m.detailLabel}>{label}</Text></View>
      <Text style={m.detailValue}>{value}</Text>
    </View>
  );
}

const m = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  backdropTouch: { ...StyleSheet.absoluteFillObject },
  sheet: { backgroundColor: '#FFF9F2', borderTopLeftRadius: 26, borderTopRightRadius: 26, height: '90%', overflow: 'hidden' },
  scroll: { flex: 1 },
  topBar: { paddingTop: 10, paddingBottom: 4, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line },
  closeBtn: { position: 'absolute', right: 14, top: 8, width: 34, height: 34, borderRadius: 17, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
  cover: { width: '100%', height: 200 },
  noCover: { backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
  pad: { padding: 18 },
  name: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  loc: { fontSize: 12, color: colors.muted2, fontWeight: '600' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  badgeLive: { backgroundColor: colors.greenBg, borderColor: colors.greenBorder },
  badgeDraft: { backgroundColor: colors.cream, borderColor: colors.line },
  // Neutral status badge is now a warm beige pill (was the blue meaning chip).
  badgeNeutral: { backgroundColor: '#F7EBDA', borderColor: '#F0E3D0' },
  badgeRera: { backgroundColor: colors.brandTint, borderColor: `${colors.brand}33` },
  badgeText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.3, textTransform: 'uppercase' },
  priceCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFDF9', borderWidth: 1, borderColor: '#F3E8D8', borderRadius: 20, padding: 16, marginTop: 16 },
  priceLabel: { fontSize: 9, fontWeight: '700', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  priceValue: { fontSize: 21, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  priceValueSmall: { fontSize: 14, fontWeight: '700', color: colors.ink },
  pricePerSqft: { marginLeft: 'auto', alignItems: 'flex-end' },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 22, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  detailBox: { width: (SCREEN_W - 18 * 2 - 10) / 2, backgroundColor: '#FFFDF9', borderRadius: 16, borderWidth: 1, borderColor: '#F3E8D8', padding: 12 },
  detailHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  detailLabel: { fontSize: 9, fontWeight: '700', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  detailValue: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  amenityChip: { backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}22`, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20 },
  amenityText: { fontSize: 11, fontWeight: '700', color: colors.brand },
  galleryImg: { width: 160, height: 110, borderRadius: 12, backgroundColor: colors.cream },
  // Plot layout preview card: white on a neutral border with brand-orange actions.
  plotCard: { marginTop: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, overflow: 'hidden' },
  plotMapWrap: { height: 160, backgroundColor: colors.cream },
  plotActions: { flexDirection: 'row', gap: spacing.sm, padding: spacing.md },
  plotPrimary: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, borderRadius: radius.md, backgroundColor: colors.brand },
  plotPrimaryText: { fontSize: 13, fontWeight: '800', color: colors.white },
  plotOutline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  plotOutlineText: { fontSize: 13, fontWeight: '800', color: colors.brand },
  ownerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ownerAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  ownerInitial: { color: '#fff', fontSize: 17, fontWeight: '700' },
  ownerName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  ownerRole: { fontSize: 11, color: colors.muted2, fontWeight: '600', marginTop: 1, textTransform: 'capitalize' },
});
