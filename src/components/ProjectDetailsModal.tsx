// Full project details popup — opens from the Projects list (grid + list views).
// Shows cover, gallery, pricing, configuration, amenities, RERA and status.
//
// Plot Layout section (task 34.4e): when project.slug is present, shows:
//   - An inline MapView liteMode preview card (previewUrl from the overlay)
//   - A 'View Plot Layout' button navigating to app/(dashboard)/plot-layout
//   - A 'Share plot layout' action
// All three are hidden (no error shown) when project.slug is absent or the
// project has no overlay — the layout screen handles its own "not available"
// state. R9.3 / design review Finding 13.
//
// Plot booking map: for a plot project whose public plot map exists (E1 answers
// 200) the project section shows a static preview of that map and a button to the
// interactive plot-map screen INSTEAD of the react-native-maps lite preview below.
// Previous behaviour: every plot project got the lat/lng overlay preview, which
// cannot show an uploaded layout image. Legacy projects (E1 answers 404) keep the
// overlay preview and View Plot Layout button exactly as before.
//
// Action buttons row (gallery, video, action buttons task): 5 quick-action pills
// (Quotation, Share, QR, Map, Brochure) live just below the cover/name block and
// above the details grid, so users find them without scrolling.
//
// Both variants render the spec sheet now. Previous behaviour: the pills, QR
// modal, video row and unit grid existed only in the default variant, which no
// call site renders (both pass variant="green"), so users never saw them; the
// green variant also shows the read-only unit grid for flat projects.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import SlidePageModal from './SlidePageModal';
import {
  Modal, View, Text, ScrollView, FlatList, Pressable, Image, StyleSheet, Dimensions,
  TouchableOpacity, Share, Linking, ActivityIndicator,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import MapView, { Overlay, PROVIDER_GOOGLE } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X, MapPin, IndianRupee, BedDouble, Ruler, CheckCircle,
  Building2, Layers, Compass, Landmark, LayoutTemplate, Share2,
  Phone, MessageCircle, ShieldCheck, Navigation, Check, Users,
  Film, QrCode, FileText,
} from '../icons';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { Project } from '../lib/api';
import { colors, radius, spacing } from '../theme';
import PropertyCoverPlaceholder from './PropertyCoverPlaceholder';
import { cleanAreaText } from '../lib/displayText';
import { isPlotData, plotRows, plotSizeLabel } from '../lib/plotSummary';
import { corners, cornersToGroundOverlay, plotLayoutUrl } from '../lib/plotLayout';
import { isPlotPropertyType } from '../lib/plotMap';
import { fetchPublicPlotMap } from '../lib/plotMapApi';
import PlotMapCanvas from './plotmap/PlotMapCanvas';
import UnitGrid from './units/UnitGrid';
import { computeViewport } from '../lib/plotMapViewport';
import { plotsForSheet } from '../lib/plotMap';
import type { PublicLayout } from '../types/plots';
import type { PlotMapPayload } from '../types/plotmap';

const API_URL =
  ((Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl) ??
  'https://sales-website-backend-624770114041.asia-south1.run.app/api';

/** Lightweight fetch of plot layout metadata — used only to check for overlay presence. */
async function tryFetchLayout(slug: string): Promise<PublicLayout | null> {
  try {
    const res = await fetch(
      `${API_URL}/public/projects/${encodeURIComponent(slug)}/layout`,
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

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

/** Primary action pinned to the bottom of the green details screen. */
export type DetailsAction = { label: string; kind: 'join' | 'chat'; onPress: () => void; loading?: boolean };

export default function ProjectDetailsModal({ project, onClose, variant = 'default', action, loading = false }: {
  project: Project | null;
  onClose: () => void;
  // 'green' = the Home / Properties page's cream + dark-green full-screen page.
  // 'default' keeps the original sheet used by the Projects screen.
  variant?: 'default' | 'green';
  // Green variant only: Join Group / Open Group Chat button (Lead Match).
  action?: DetailsAction;
  // Green variant only: real data still loading (shows a small indicator).
  loading?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  // QR modal — shown when the user taps 📱 QR in the action buttons row.
  const [qrVisible, setQrVisible] = useState(false);

  // Fetch layout metadata to check for overlay presence.
  // The result is null until loaded; both button and preview are hidden while null
  // and permanently hidden if the project has no overlay. R9.3 / Finding 13.
  const [plotLayout, setPlotLayout] = useState<PublicLayout | null | 'none'>('none');

  // New-mode plot map (E1). Fetched once per open, only for plot projects, so a
  // flat or villa project makes no extra request (addendum 13.3, E-2). It stays
  // null until loaded and after a 404, which sends the project down the legacy
  // overlay path below.
  const [plotMap, setPlotMap] = useState<PlotMapPayload | null>(null);
  // The preview draws sheet 0 (payload.image), cropped to the drawing like the full map.
  // Sheet 0 only: the image is sheet 0's, so another sheet's polygons would land on it.
  const previewPlots = useMemo(() => (plotMap ? plotsForSheet(plotMap.plots, 0) : []), [plotMap]);
  const previewViewport = useMemo(() => (plotMap
    ? computeViewport(previewPlots, plotMap.sheets?.find((x) => x.idx === 0)?.viewport, plotMap.viewport)
    : undefined), [plotMap?.layoutId, plotMap?.version, previewPlots]);

  useEffect(() => {
    let cancelled = false;
    setPlotMap(null);
    if (!project?.slug) {
      setPlotLayout('none');
      return;
    }
    const slug = project.slug;
    const loadLegacy = () => {
      setPlotLayout(null); // loading
      tryFetchLayout(slug).then((layout) => {
        if (!cancelled) setPlotLayout(layout ?? 'none');
      });
    };
    if (isPlotPropertyType(project.propertyType, project.type)) {
      setPlotLayout('none');
      fetchPublicPlotMap(slug)
        .then((data) => { if (!cancelled) setPlotMap(data); })
        .catch(() => { if (!cancelled) loadLegacy(); });
    } else {
      loadLegacy();
    }
    return () => { cancelled = true; };
  }, [project?.slug, project?.propertyType, project?.type]);

  const hasOverlay =
    plotLayout !== null &&
    plotLayout !== 'none' &&
    !!(plotLayout as PublicLayout).overlay;

  const layoutWithOverlay =
    hasOverlay && plotLayout !== null
      ? (plotLayout as PublicLayout)
      : null;

  // Plot sections (plot map preview / legacy plot layout) as a function of the
  // project so BOTH layouts render them: the default sheet and the green page.
  // Previous behaviour: they were inline in the default sheet only, so adopting
  // the green page would have dropped the plot map entry for plot projects.
  const renderPlotSections = (project: Project) => (
    <>
              {/* Plot Map (new mode): static preview of the uploaded layout image with
                  the plot polygons, plus the entry to the interactive screen. The
                  preview takes no gestures because it sits inside a vertical
                  ScrollView; the button opens the real map. */}
              {plotMap ? (
                <>
                  <Text style={m.sectionTitle}>Plot Map</Text>
                  <Pressable
                    onPress={() => {
                      onClose();
                      router.push({
                        pathname: '/(dashboard)/plot-map',
                        params: { slug: project.slug, projectId: project.id },
                      });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Open interactive plot map"
                  >
                    <View style={m.mapPreview} pointerEvents="none">
                      <PlotMapCanvas
                        plots={previewPlots}
                        imageUrl={plotMap.image.url}
                        imageW={plotMap.image.w}
                        imageH={plotMap.image.h}
                        viewport={previewViewport}
                        interactive={false}
                        height={200}
                      />
                    </View>
                  </Pressable>
                  <Text style={m.mapCounts}>
                    {`${plotMap.counts.available} Available \u00b7 ${plotMap.counts.booked} Booked / Sold \u00b7 ${plotMap.counts.plots} plots`}
                  </Text>
                  <View style={m.layoutBtnRow}>
                    <TouchableOpacity
                      style={[m.layoutBtn, m.layoutBtnPrimary]}
                      onPress={() => {
                        onClose();
                        router.push({
                          pathname: '/(dashboard)/plot-map',
                          params: { slug: project.slug, projectId: project.id },
                        });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Open interactive plot map"
                    >
                      <LayoutTemplate size={16} color="#fff" />
                      <Text style={m.layoutBtnTextPrimary}>Plot Map kholo</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[m.layoutBtn, m.layoutBtnSecondary]}
                      onPress={async () => {
                        if (project.slug) {
                          await Share.share({ message: plotLayoutUrl(project.slug) });
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Share plot map"
                    >
                      <Share2 size={16} color={colors.brand} />
                      <Text style={m.layoutBtnTextSecondary}>Share</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : null}
              {/* Plot Layout — only shown when project has an overlay (R9.3 / Finding 13).
                  Hidden entirely when overlay === null; no error message shown. */}
              {layoutWithOverlay?.overlay?.transform ? (
                <>
                  <Text style={m.sectionTitle}>Plot Layout</Text>
                  {/* Inline liteMode preview map */}
                  <MapView
                    style={m.liteMap}
                    provider={PROVIDER_GOOGLE}
                    liteMode
                    mapType="satellite"
                    scrollEnabled={false}
                    zoomEnabled={false}
                    rotateEnabled={false}
                    initialRegion={{
                      latitude: layoutWithOverlay.overlay!.transform!.center.lat,
                      longitude: layoutWithOverlay.overlay!.transform!.center.lng,
                      latitudeDelta: 0.005,
                      longitudeDelta: 0.005,
                    }}
                  >
                    {layoutWithOverlay.overlay?.previewUrl ? (
                      <Overlay
                        image={{ uri: layoutWithOverlay.overlay.previewUrl }}
                        bounds={
                          cornersToGroundOverlay(
                            corners(layoutWithOverlay.overlay.transform!),
                          ).bounds as any
                        }
                        bearing={
                          cornersToGroundOverlay(
                            corners(layoutWithOverlay.overlay.transform!),
                          ).bearing
                        }
                        opacity={0.75}
                      />
                    ) : null}
                  </MapView>

                  {/* View + Share buttons */}
                  <View style={m.layoutBtnRow}>
                    <TouchableOpacity
                      style={[m.layoutBtn, m.layoutBtnPrimary]}
                      onPress={() => {
                        onClose();
                        router.push({
                          pathname: '/(dashboard)/plot-layout',
                          params: { slug: project.slug, projectId: project.id },
                        });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="View interactive plot layout"
                    >
                      <LayoutTemplate size={16} color="#fff" />
                      <Text style={m.layoutBtnTextPrimary}>View Plot Layout</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[m.layoutBtn, m.layoutBtnSecondary]}
                      onPress={async () => {
                        if (project.slug) {
                          await Share.share({ message: plotLayoutUrl(project.slug) });
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Share plot layout"
                    >
                      <Share2 size={16} color={colors.brand} />
                      <Text style={m.layoutBtnTextSecondary}>Share</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : null}

    </>
  );

  // Green page keeps the last project while it slides out to the right.
  const lastProjectRef = useRef<Project | null>(null);
  if (project) lastProjectRef.current = project;
  if (variant === 'green') {
    const shown = project || lastProjectRef.current;
    if (!shown) return null;
    return (
      <GreenDetails
        visible={!!project} project={shown} onClose={onClose}
        bottomInset={insets.bottom} topInset={insets.top}
        action={action} loading={loading}
        plotSection={project ? renderPlotSections(shown) : null}
      />
    );
  }

  if (!project) return null;

  const cover = coverOf(project);
  const gallery = (project.galleryImages || []).map(urlOf).filter(Boolean) as string[];

  return (
    <>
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

              {/* ── Full image gallery ──────────────────────────────────────
                  Source: project.media?.galleryImages (each has .url).
                  Cover is prepended when it exists and not already in gallery.
                  Previous behaviour: gallery was only shown at the bottom using
                  the flat project.galleryImages array; this dedicated section
                  surfaces it at the top where the user expects it. */}
              {(() => {
                const coverUrl = cover;
                const mediaGallery: string[] = Array.isArray((project as any).media?.galleryImages)
                  ? (project as any).media.galleryImages.map((g: any) => (typeof g === 'string' ? g : g?.url)).filter(Boolean)
                  : [];
                const allImages: string[] = coverUrl && !mediaGallery.includes(coverUrl)
                  ? [coverUrl, ...mediaGallery]
                  : mediaGallery;
                if (allImages.length === 0) return (
                  <View style={m.galleryPlaceholder}>
                    <Text style={m.galleryPlaceholderText}>No images available</Text>
                  </View>
                );
                return (
                  <>
                    <Text style={m.sectionTitle}>Gallery</Text>
                    <FlatList
                      data={allImages}
                      keyExtractor={(item, i) => `${item}-${i}`}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ paddingRight: 8 }}
                      renderItem={({ item }) => (
                        <Image source={{ uri: item }} style={m.galleryFull} resizeMode="cover" />
                      )}
                    />
                  </>
                );
              })()}

              {/* ── Video row ───────────────────────────────────────────────
                  Source: project.media?.videos (each has .url). Tapping opens
                  the URL in the browser — no native player needed. Section is
                  skipped entirely when no videos exist. */}
              {(() => {
                const videos: string[] = Array.isArray((project as any).media?.videos)
                  ? (project as any).media.videos.map((v: any) => (typeof v === 'string' ? v : v?.url)).filter(Boolean)
                  : [];
                if (videos.length === 0) return null;
                return (
                  <>
                    <Text style={m.sectionTitle}>Videos</Text>
                    <FlatList
                      data={videos}
                      keyExtractor={(item, i) => `${item}-${i}`}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ paddingRight: 8 }}
                      renderItem={({ item }) => (
                        <Pressable
                          style={m.videoThumb}
                          onPress={() => Linking.openURL(item).catch(() => {})}
                          accessibilityRole="button"
                          accessibilityLabel="Play video"
                        >
                          <View style={m.videoPlayOverlay}>
                            <Film size={24} color="#fff" />
                          </View>
                        </Pressable>
                      )}
                    />
                  </>
                );
              })()}

              {/* ── Action buttons row ──────────────────────────────────────
                  5 pills: Quotation | Share | QR | Map | Brochure.
                  Horizontal ScrollView so narrow phones don't clip the last button. */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={m.actionRow}
                style={{ marginTop: 18 }}
              >
                {/* Quotation */}
                <Pressable
                  style={m.actionBtn}
                  onPress={() => {
                    router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: project.id } } as any);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Quotation"
                >
                  <FileText size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Quotation</Text>
                </Pressable>

                {/* Share Link */}
                <Pressable
                  style={m.actionBtn}
                  onPress={() => Share.share({
                    message: project.slug
                      ? `https://homeintown.in/projects/${project.slug}`
                      : project.name,
                  })}
                  accessibilityRole="button"
                  accessibilityLabel="Share link"
                >
                  <Share2 size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Share</Text>
                </Pressable>

                {/* QR */}
                <Pressable
                  style={m.actionBtn}
                  onPress={() => setQrVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="QR code"
                >
                  <QrCode size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>QR</Text>
                </Pressable>

                {/* Map */}
                <Pressable
                  style={m.actionBtn}
                  onPress={() => {
                    const lat = project.latitude;
                    const lng = project.longitude;
                    if (lat && lng) {
                      Linking.openURL(`geo:${lat},${lng}?q=${lat},${lng}`).catch(() => {});
                    } else if (project.googleMapLink) {
                      Linking.openURL(project.googleMapLink).catch(() => {});
                    } else {
                      // No location available — silent no-op in the default sheet;
                      // the green variant has a toast path via openMaps.
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Open in map"
                >
                  <MapPin size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Map</Text>
                </Pressable>

                {/* Brochure */}
                <Pressable
                  style={m.actionBtn}
                  onPress={() => {
                    const brochureUrl: string | null =
                      (project as any).media?.brochurePdf?.url ??
                      (typeof project.brochureUrl === 'string' ? project.brochureUrl : (project.brochureUrl as any)?.url) ??
                      null;
                    if (brochureUrl) {
                      Share.share({ message: `Brochure: ${project.name}`, url: brochureUrl });
                      Linking.openURL(brochureUrl).catch(() => {});
                    }
                    // No brochure — silent in default sheet; could add alert if needed.
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Brochure"
                >
                  <FileText size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Brochure</Text>
                </Pressable>
              </ScrollView>

              {/* Unit grid — flats only (spec's conditional section). Plot
                  projects get the plot map preview below instead, so availability
                  is not shown twice. Previous behaviour: this modal had no unit
                  grid at all — the grid existed only in the group-chat surfaces.
                  Read-only: this sheet is a viewing surface, not the editor. */}
              {project.units?.length && !isPlotData(project) ? (
                <>
                  <Text style={m.sectionTitle}>Units</Text>
                  <UnitGrid units={project.units} canEdit={false} />
                </>
              ) : null}

              {/* Key details grid */}
              <Text style={m.sectionTitle}>Overview</Text>
              <View style={m.grid}>
                <Detail icon={<Building2 size={15} color={colors.brand} />} label="Property Type" value={propertyLabel(project)} />
                <Detail icon={<Layers size={15} color={colors.brand} />} label="Status" value={statusLabel(project.projectStatus)} />
                {/* Plot projects: plot facts replace BHK / carpet area. Previous behaviour: every
                    project showed Configuration and Carpet Area, so a plot with stale values
                    (or none) read as a flat. */}
                {!isPlotData(project) && project.bhkOptions?.length ? (
                  <Detail icon={<BedDouble size={15} color={colors.brand} />} label="Configuration" value={project.bhkOptions.join(', ')} />
                ) : null}
                {/* Previous behaviour: `project.carpetAreaRange ?` passed for a
                    literal "undefined" string and rendered it as the Carpet Area
                    value. cleanAreaText collapses those placeholders to '' so the
                    whole Detail row is omitted. */}
                {!isPlotData(project) && cleanAreaText(project.carpetAreaRange) ? (
                  <Detail icon={<Ruler size={15} color={colors.brand} />} label="Carpet Area" value={cleanAreaText(project.carpetAreaRange)} />
                ) : null}
                {isPlotData(project) && !plotRows(project).some(([l]) => l === 'Plot Size') && plotSizeLabel(project) ? (
                  <Detail icon={<Ruler size={15} color={colors.brand} />} label="Plot Size" value={plotSizeLabel(project)} />
                ) : null}
                {isPlotData(project) ? plotRows(project).map(([label, value]) => (
                  <Detail key={label} icon={<Ruler size={15} color={colors.brand} />} label={label} value={value} />
                )) : null}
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

              {renderPlotSections(project)}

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

    {/* QR code modal — shown when user taps the QR action button above.
        Value is the project's public URL on homeintown.in. When no slug is
        present, a "Link not available" message is shown instead. */}
    <Modal visible={qrVisible} transparent animationType="fade" onRequestClose={() => setQrVisible(false)}>
      <Pressable style={m.qrOverlay} onPress={() => setQrVisible(false)}>
        <Pressable style={m.qrSheet} onPress={() => {}}>
          <Text style={m.qrTitle}>Property QR Code</Text>
          <Text style={m.qrSub} numberOfLines={1}>{project.name}</Text>
          {project.slug ? (
            <View style={m.qrBox}>
              <QRCode
                value={`https://homeintown.in/projects/${project.slug}`}
                size={200}
              />
            </View>
          ) : (
            <Text style={m.qrUnavailable}>Link not available</Text>
          )}
          <Pressable style={m.qrClose} onPress={() => setQrVisible(false)}>
            <X size={18} color={colors.ink} />
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
    </>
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
  sheet: { backgroundColor: colors.bgSurface, borderTopLeftRadius: 26, borderTopRightRadius: 26, height: '90%', overflow: 'hidden' },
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
  priceCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFDF9', borderWidth: 1, borderColor: colors.line, borderRadius: 20, padding: 16, marginTop: 16 },
  priceLabel: { fontSize: 9, fontWeight: '700', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  priceValue: { fontSize: 21, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  priceValueSmall: { fontSize: 14, fontWeight: '700', color: colors.ink },
  pricePerSqft: { marginLeft: 'auto', alignItems: 'flex-end' },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 22, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  detailBox: { width: (SCREEN_W - 18 * 2 - 10) / 2, backgroundColor: '#FFFDF9', borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 12 },
  detailHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  detailLabel: { fontSize: 9, fontWeight: '700', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  detailValue: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  amenityChip: { backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}22`, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20 },
  amenityText: { fontSize: 11, fontWeight: '700', color: colors.brand },
  galleryImg: { width: 160, height: 110, borderRadius: 12, backgroundColor: colors.cream },
  ownerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ownerAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  ownerInitial: { color: '#fff', fontSize: 17, fontWeight: '700' },
  ownerName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  ownerRole: { fontSize: 11, color: colors.muted2, fontWeight: '600', marginTop: 1, textTransform: 'capitalize' },
  // Plot layout section
  liteMap: { width: '100%', height: 180, borderRadius: radius.lg, overflow: 'hidden', marginBottom: spacing.sm },
  mapPreview: { width: '100%', height: 200, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  mapCounts: { fontSize: 13, color: colors.muted2, marginVertical: spacing.sm },
  layoutBtnRow: { flexDirection: 'row', gap: spacing.sm },
  layoutBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
  },
  layoutBtnPrimary: { backgroundColor: colors.brand },
  layoutBtnSecondary: { backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}33` },
  layoutBtnTextPrimary: { color: '#fff', fontWeight: '700', fontSize: 14 },
  layoutBtnTextSecondary: { color: colors.brand, fontWeight: '700', fontSize: 14 },
  // ── Action buttons row ────────────────────────────────────────────────────
  // 5 vertical pill buttons in a horizontal ScrollView. Each is ~70 wide,
  // icon on top, label below (like tab-bar icons), branded orange on a tinted
  // background. marginRight 12 gives breathing room between pills.
  actionRow: { paddingHorizontal: 16, gap: 12, flexDirection: 'row' },
  actionBtn: {
    width: 70,
    alignItems: 'center',
    backgroundColor: colors.brandTint,
    borderWidth: 1,
    borderColor: `${colors.brand}33`,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 6,
    gap: 5,
  },
  actionBtnLabel: { fontSize: 10.5, fontWeight: '700', color: colors.brand, textAlign: 'center' },
  // ── Full image gallery ────────────────────────────────────────────────────
  // Larger tiles (280×180) compared to the existing bottom gallery (160×110).
  galleryFull: { width: 280, height: 180, borderRadius: 12, marginRight: 8, backgroundColor: colors.cream },
  galleryPlaceholder: { height: 60, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream, borderRadius: 12, marginTop: 10 },
  galleryPlaceholderText: { fontSize: 12, color: colors.muted2 },
  // ── Video row ─────────────────────────────────────────────────────────────
  videoThumb: { width: 200, height: 140, borderRadius: 12, marginRight: 8, backgroundColor: '#1A1A1A', alignItems: 'center', justifyContent: 'center' },
  videoPlayOverlay: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.25)', alignItems: 'center', justifyContent: 'center' },
  // ── QR modal ──────────────────────────────────────────────────────────────
  qrOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  qrSheet: { backgroundColor: colors.bgSurface, borderRadius: 24, padding: 24, alignItems: 'center', width: 280, position: 'relative' },
  qrTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 4 },
  qrSub: { fontSize: 12, color: colors.muted2, marginBottom: 20, maxWidth: 220, textAlign: 'center' },
  qrBox: { padding: 12, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: colors.line },
  qrUnavailable: { fontSize: 14, color: colors.muted, paddingVertical: 20 },
  qrClose: { position: 'absolute', top: 12, right: 12, width: 32, height: 32, borderRadius: 16, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
});


function isRent(p: Project): boolean {
  const t = [p.type, p.category, p.propertyType, p.projectStatus, p.name].filter(Boolean).join(' ').toLowerCase();
  return /\b(rent|rental|lease|leasing)\b/.test(t);
}

function digits(n?: string): string {
  return String(n || '').replace(/[^\d+]/g, '');
}

function GreenDetails({ visible = true, project, onClose, bottomInset, topInset = 0, action, loading = false, plotSection = null }: {
  visible?: boolean; project: Project; onClose: () => void; bottomInset: number; topInset?: number; action?: DetailsAction; loading?: boolean;
  // Plot map / layout section from the host (ours; absent from the incoming snapshot).
  plotSection?: React.ReactNode;
}) {
  const router = useRouter();
  // QR modal state — the green page previously had no QR entry at all; the QR
  // pill + modal below reuse the default sheet's pattern and styles.
  const [qrVisible, setQrVisible] = useState(false);
  const cover = coverOf(project);
  const gallery = (project.galleryImages || []).map(urlOf).filter(Boolean) as string[];
  // Media-object gallery/videos (project.media.*) carry the same assets as the
  // flat fields on some projects, so both sources are merged and de-duplicated —
  // exactly what the default variant's gallery/video rows already do.
  const mediaGallery: string[] = Array.isArray((project as any).media?.galleryImages)
    ? (project as any).media.galleryImages.map((g: any) => (typeof g === 'string' ? g : g?.url)).filter(Boolean)
    : [];
  const images = [cover, ...gallery, ...mediaGallery]
    .filter((u): u is string => !!u)
    .filter((u, i, arr) => arr.indexOf(u) === i);
  const videos: string[] = ([
    ...(((project as any).videos || []) as any[]).map(urlOf),
    ...(Array.isArray((project as any).media?.videos)
      ? (project as any).media.videos.map((v: any) => (typeof v === 'string' ? v : v?.url))
      : []),
  ].filter(Boolean) as string[]).filter((u, i, arr) => arr.indexOf(u) === i);
  const [heroIdx, setHeroIdx] = useState(0);
  const hero = images[heroIdx] || null;
  const rent = isRent(project);
  // Plot projects: size comes from the plot summary and BHK is meaningless.
  // Previous behaviour (incoming snapshot): every project showed Config/Area, so
  // a plot with stale BHK values read as a flat.
  const plot = isPlotData(project);
  const area = plot ? plotSizeLabel(project) : (cleanAreaText(project.carpetAreaRange) || cleanAreaText(project.plotSizeRange));
  const place = [project.location, project.city].filter(Boolean).join(', ');
  const call = digits(project.cta?.callNumber);
  const wa = digits(project.cta?.whatsappNumber);
  const hasCta = !!(call || wa);

  const facts = [
    !plot && project.bhkOptions?.length ? { icon: <BedDouble size={18} color={colors.brand} />, label: 'Config', value: project.bhkOptions.join(', ') } : null,
    area ? { icon: <Ruler size={18} color={colors.brand} />, label: 'Area', value: area } : null,
    { icon: <Building2 size={18} color={colors.brand} />, label: 'Type', value: propertyLabel(project) },
    { icon: <Layers size={18} color={colors.brand} />, label: 'Status', value: statusLabel(project.projectStatus) },
  ].filter(Boolean) as { icon: React.ReactNode; label: string; value: string }[];

  const openMaps = () => {
    const url = project.googleMapLink
      || (project.latitude && project.longitude ? `https://www.google.com/maps/search/?api=1&query=${project.latitude},${project.longitude}` : '')
      || (place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${project.name} ${place}`)}` : '');
    if (url) Linking.openURL(url).catch(() => {});
  };

  return (
    <>
    <SlidePageModal visible={visible} transparent onRequestClose={onClose}>
      <View style={[g.overlay, { paddingTop: topInset }]}>
        <View style={g.sheet}>
          {/* Full-screen page: the ScrollView fills everything above the contact
              bar (flex: 1), so it always scrolls smoothly to the last row. */}
          <ScrollView
            style={{ flex: 1 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            overScrollMode="always"
            decelerationRate="normal"
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 36 }}
          >
            {/* Hero */}
            <View>
              {hero ? (
                <Image source={{ uri: hero }} style={g.hero} resizeMode="cover" />
              ) : (
                <PropertyCoverPlaceholder style={g.hero} seed={project.id || project.name} />
              )}
              <View style={g.grabber} />
              <Pressable onPress={onClose} hitSlop={10} style={g.closeBtn} accessibilityRole="button" accessibilityLabel="Close">
                <X size={20} color={colors.ink} />
              </Pressable>
              <View style={g.heroBadges}>
                <View style={[g.pill, { backgroundColor: colors.brand }]}>
                  <Text style={[g.pillText, { color: '#fff' }]}>{rent ? 'For Rent' : 'For Sale'}</Text>
                </View>
                {project.reraApproved && (
                  <View style={[g.pill, { backgroundColor: '#FFFFFFEE' }]}>
                    <ShieldCheck size={12} color={colors.verifiedBlue} />
                    <Text style={[g.pillText, { color: colors.brand }]}>RERA</Text>
                  </View>
                )}
              </View>
              {images.length > 1 && (
                <View style={g.counter}><Text style={g.counterText}>{heroIdx + 1}/{images.length}</Text></View>
              )}
            </View>

            {/* Gallery scroll row — spec's "[IMG1] [IMG2] →" images row. It replaces
                the old 62×46 thumbnail strip (which was the green page's only
                gallery): tiles are now full-width like the default sheet's row,
                and tapping a tile still swaps the hero above, so that behaviour
                is kept rather than lost. */}
            {images.length > 0 && (
              <>
                <Text style={[g.section, g.sectionPad]}>Gallery</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 18 }}
                >
                  {images.map((u, i) => (
                    <Pressable key={`${u}-${i}`} onPress={() => setHeroIdx(i)} accessibilityLabel={`Photo ${i + 1}`} accessibilityRole="imagebutton">
                      <Image source={{ uri: u }} style={[m.galleryFull, i === heroIdx && g.thumbActiveBorder]} resizeMode="cover" />
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            )}

            {/* Videos row — spec's "[VID1] [VID2] →" row, same shape as the
                default variant's. Skipped entirely when the project has no
                videos; tapping opens the URL in the browser. */}
            {videos.length > 0 && (
              <>
                <Text style={[g.section, g.sectionPad]}>Videos</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 18 }}
                >
                  {videos.map((url) => (
                    <Pressable
                      key={url}
                      style={m.videoThumb}
                      onPress={() => Linking.openURL(url).catch(() => {})}
                      accessibilityRole="button"
                      accessibilityLabel="Play video"
                    >
                      <View style={m.videoPlayOverlay}>
                        <Film size={24} color="#fff" />
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            )}

            <View style={g.pad}>
              <Text style={g.name}>{project.name}</Text>
              <Pressable style={g.locRow} onPress={openMaps} accessibilityRole="link" accessibilityLabel="Open location in maps">
                <MapPin size={15} color={colors.brand} />
                <Text style={g.loc} numberOfLines={2}>{place || 'Location on request'}</Text>
                <Navigation size={14} color={colors.brand} />
              </Pressable>

              {/* Price strip */}
              <View style={g.priceCard}>
                <View style={{ flex: 1 }}>
                  <Text style={g.priceLabel}>{rent ? 'Rent' : 'Starting Price'}</Text>
                  <Text style={g.priceValue}>{fmtPrice(project.startingPrice)}{rent && project.startingPrice ? '/mo' : ''}</Text>
                  {!!project.totalPriceRange && <Text style={g.priceSub}>{project.totalPriceRange}</Text>}
                </View>
                {project.pricePerSqFt ? (
                  <View style={g.perSqft}>
                    <Text style={g.priceLabelLight}>Per sq ft</Text>
                    <Text style={g.perSqftValue}>₹{project.pricePerSqFt.toLocaleString('en-IN')}</Text>
                  </View>
                ) : null}
              </View>

              {/* Quick facts */}
              <View style={g.facts}>
                {facts.map((f) => (
                  <View key={f.label} style={g.fact}>
                    <View style={g.factIcon}>{f.icon}</View>
                    <Text style={g.factLabel}>{f.label}</Text>
                    <Text style={g.factValue} numberOfLines={2}>{f.value}</Text>
                  </View>
                ))}
              </View>

              {/* Action pills row — spec's Quotation | Share | QR | Map | Brochure
                  row. Previous behaviour: these pills existed only in the
                  default variant of this modal, which no call site renders
                  (both pass variant="green"), so the green page — the only one
                  users see — had none of them. Same handlers as the default
                  variant; Map goes through openMaps() because it has the green
                  page's name/place fallbacks instead of a silent no-op. */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={m.actionRow}
                style={{ marginTop: 18 }}
              >
                <Pressable
                  style={m.actionBtn}
                  onPress={() => {
                    router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: project.id } } as any);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Quotation"
                >
                  <FileText size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Quotation</Text>
                </Pressable>

                <Pressable
                  style={m.actionBtn}
                  onPress={() => Share.share({
                    message: project.slug
                      ? `https://homeintown.in/projects/${project.slug}`
                      : project.name,
                  })}
                  accessibilityRole="button"
                  accessibilityLabel="Share link"
                >
                  <Share2 size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Share</Text>
                </Pressable>

                <Pressable
                  style={m.actionBtn}
                  onPress={() => setQrVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="QR code"
                >
                  <QrCode size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>QR</Text>
                </Pressable>

                <Pressable
                  style={m.actionBtn}
                  onPress={openMaps}
                  accessibilityRole="button"
                  accessibilityLabel="Open in map"
                >
                  <MapPin size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Map</Text>
                </Pressable>

                <Pressable
                  style={m.actionBtn}
                  onPress={() => {
                    const brochureUrl: string | null =
                      (project as any).media?.brochurePdf?.url ??
                      (typeof project.brochureUrl === 'string' ? project.brochureUrl : (project.brochureUrl as any)?.url) ??
                      null;
                    if (brochureUrl) {
                      Share.share({ message: `Brochure: ${project.name}`, url: brochureUrl });
                      Linking.openURL(brochureUrl).catch(() => {});
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Brochure"
                >
                  <FileText size={20} color={colors.brand} />
                  <Text style={m.actionBtnLabel}>Brochure</Text>
                </Pressable>
              </ScrollView>

              {/* Unit grid — flats only (spec's conditional section); plot projects
                  get the injected plot map section instead. Read-only, like the
                  group-chat details drawer's grid: this page is a viewer, the
                  editor lives with the group room. */}
              {project.units?.length && !isPlotData(project) ? (
                <>
                  <Text style={g.section}>Units</Text>
                  <UnitGrid units={project.units} canEdit={false} />
                </>
              ) : null}

              {/* Overview */}
              <Text style={g.section}>Overview</Text>
              {loading && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <ActivityIndicator size="small" color={colors.brand} />
                  <Text style={{ fontSize: 12, color: colors.muted2 }}>Loading full property details…</Text>
                </View>
              )}
              <View style={g.listCard}>
                <Row label="Listing For" value={rent ? 'Rent' : 'Sale'} />
                {!!(project.propertyType || project.category) && (
                  <Row label="Property Type" value={[project.category, project.propertyType].filter(Boolean).join(' · ')} />
                )}
                {!!place && <Row label="Address" value={place} />}
                {!!project.landmarks?.length && (
                  <Row label="Landmarks" value={project.landmarks.map(l => l?.name).filter(Boolean).join(', ')} />
                )}
                <Row label="Bank Loan" value={project.bankLoanAvailable ? 'Available' : 'Not available'} />
                {!!project.floorRange && !isPlotData(project) && <Row label="Floors" value={project.floorRange} />}
                {!!project.facingOptions?.length && <Row label="Facing" value={project.facingOptions.join(', ')} />}
                {project.gatedCommunity && <Row label="Community" value="Gated Community" />}
                {!!project.paymentPlan && <Row label="Payment Plan" value={project.paymentPlan} />}
                {!!project.reraNumber && <Row label="RERA No." value={project.reraNumber} />}
                <Row label="Listing" value={project.isPublished ? 'Published' : 'Draft'} last />
              </View>

              {/* Amenities */}
              {project.amenities?.length ? (
                <>
                  <Text style={g.section}>Amenities</Text>
                  <View style={g.chips}>
                    {project.amenities.map((a) => (
                      <View key={a} style={g.chip}>
                        <Check size={13} color={colors.brand} />
                        <Text style={g.chipText}>{a}</Text>
                      </View>
                    ))}
                  </View>
                </>
              ) : null}

              {plotSection}

              {/* Listed by */}
              {project.owner?.name ? (
                <>
                  <Text style={g.section}>Listed By</Text>
                  <View style={g.owner}>
                    <View style={g.ownerAvatar}><Text style={g.ownerInitial}>{project.owner.name.charAt(0).toUpperCase()}</Text></View>
                    <View style={{ flex: 1 }}>
                      <Text style={g.ownerName}>{project.owner.name}</Text>
                      <Text style={g.ownerRole}>{project.owner.companyName || project.owner.role}</Text>
                    </View>
                    {project.reraApproved && <CheckCircle size={18} color={colors.verifiedBlue} />}
                  </View>
                </>
              ) : null}

            </View>
          </ScrollView>

          {/* Call · WhatsApp · Group Chat — one boxless bar pinned to the bottom:
              small logo + text, equal spacing (only actions that exist). */}
          {(hasCta || action) && (
            <View style={[g.contactBar, { paddingBottom: 10 + Math.max(bottomInset, 8) }]}>
              {!!call && (
                <Pressable style={g.contactItem} onPress={() => Linking.openURL(`tel:${call}`).catch(() => {})} hitSlop={10} accessibilityRole="button" accessibilityLabel="Call">
                  <Phone size={18} color={colors.brand} />
                  <Text style={g.contactText}>Call</Text>
                </Pressable>
              )}
              {!!wa && (
                <Pressable
                  style={g.contactItem}
                  onPress={() => Linking.openURL(`https://wa.me/${wa.replace(/^\+/, '')}?text=${encodeURIComponent(`Hi, I am interested in ${project.name}`)}`).catch(() => {})}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="WhatsApp"
                >
                  <MessageCircle size={18} color="#1F8A4C" />
                  <Text style={g.contactText}>WhatsApp</Text>
                </Pressable>
              )}
              {action && (
                <Pressable style={g.contactItem} onPress={action.onPress} disabled={action.loading} hitSlop={10} accessibilityRole="button" accessibilityLabel={action.label}>
                  {action.loading ? <ActivityIndicator size="small" color={colors.brand} /> : <Users size={18} color={colors.brand} />}
                  <Text style={g.contactText}>{action.kind === 'chat' ? 'Group Chat' : 'Join Group'}</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      </View>
    </SlidePageModal>

      {/* QR code modal — opened by the QR pill above. Same pattern as the
          default variant's modal (which was unreachable code until now): the
          value is the project's public homeintown.in URL, and a slug-less
          project shows "Link not available" instead of a broken code. */}
      <Modal visible={qrVisible} transparent animationType="fade" onRequestClose={() => setQrVisible(false)}>
        <Pressable style={m.qrOverlay} onPress={() => setQrVisible(false)}>
          <Pressable style={m.qrSheet} onPress={() => {}}>
            <Text style={m.qrTitle}>Property QR Code</Text>
            <Text style={m.qrSub} numberOfLines={1}>{project.name}</Text>
            {project.slug ? (
              <View style={m.qrBox}>
                <QRCode
                  value={`https://homeintown.in/projects/${project.slug}`}
                  size={200}
                />
              </View>
            ) : (
              <Text style={m.qrUnavailable}>Link not available</Text>
            )}
            <Pressable style={m.qrClose} onPress={() => setQrVisible(false)}>
              <X size={18} color={colors.ink} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[g.row, !last && g.rowLine]}>
      <Text style={g.rowLabel}>{label}</Text>
      <Text style={g.rowValue} numberOfLines={2}>{value}</Text>
    </View>
  );
}

const FACT_W = (SCREEN_W - 18 * 2 - 10) / 2;

const g = StyleSheet.create({
  // Full-screen page (was a 92% bottom sheet over a tappable backdrop, which
  // left the scroll height unreliable on Android and cut the last rows off).
  overlay: { flex: 1, backgroundColor: colors.cream },
  sheet: { flex: 1, backgroundColor: colors.cream },
  hero: { width: '100%', height: 260, backgroundColor: colors.primaryLight },
  grabber: { position: 'absolute', top: 8, alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: '#FFFFFFCC' },
  closeBtn: { position: 'absolute', top: 16, right: 14, width: 38, height: 38, borderRadius: 19, backgroundColor: '#FFFFFFF2', alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4 },
  heroBadges: { position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 11 },
  pillText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3 },
  counter: { position: 'absolute', right: 14, bottom: 14, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  counterText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  thumbs: { gap: 8, paddingHorizontal: 18, paddingTop: 12 },
  // Gallery/Videos section titles outside g.pad carry their own side padding.
  sectionPad: { paddingHorizontal: 18 },
  // Highlights the gallery tile whose image is on the hero above it.
  thumbActiveBorder: { borderWidth: 2, borderColor: colors.brand },
  thumb: { width: 62, height: 46, borderRadius: 10, backgroundColor: colors.primaryLight, borderWidth: 2, borderColor: 'transparent' },
  thumbActive: { borderColor: colors.brand },
  pad: { paddingHorizontal: 18, paddingTop: 16 },
  name: { fontSize: 25, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  loc: { fontSize: 13, color: colors.muted2, fontWeight: '600', flexShrink: 1 },
  priceCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.brand, borderRadius: 20, padding: 16, marginTop: 16 },
  priceLabel: { fontSize: 10, fontWeight: '700', color: '#CFE3D6', letterSpacing: 0.6, textTransform: 'uppercase' },
  priceValue: { fontSize: 26, fontWeight: '800', color: '#fff', marginTop: 2 },
  priceSub: { fontSize: 11.5, color: '#CFE3D6', marginTop: 2 },
  perSqft: { alignItems: 'flex-end', paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: '#FFFFFF33' },
  priceLabelLight: { fontSize: 10, fontWeight: '700', color: '#CFE3D6', letterSpacing: 0.6, textTransform: 'uppercase' },
  perSqftValue: { fontSize: 16, fontWeight: '800', color: '#fff', marginTop: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  fact: { width: FACT_W, backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 12 },
  factIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  factLabel: { fontSize: 10, fontWeight: '700', color: colors.muted2, letterSpacing: 0.5, textTransform: 'uppercase' },
  factValue: { fontSize: 13.5, fontWeight: '800', color: colors.ink, marginTop: 2 },
  section: { fontSize: 16, fontWeight: '800', color: colors.ink, marginTop: 22, marginBottom: 10 },
  listCard: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, gap: 12 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: colors.line },
  rowLabel: { fontSize: 13, color: colors.muted2, fontWeight: '600' },
  rowValue: { fontSize: 13, color: colors.ink, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18 },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.brand },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 12 },
  ownerAvatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  ownerInitial: { color: '#fff', fontSize: 17, fontWeight: '800' },
  ownerName: { fontSize: 14.5, fontWeight: '800', color: colors.ink },
  ownerRole: { fontSize: 12, color: colors.muted2, fontWeight: '600', marginTop: 1, textTransform: 'capitalize' },
  // Boxless contact bar: items share the width equally (same spacing).
  contactBar: { flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center', paddingTop: 10, backgroundColor: colors.cream, borderTopWidth: 1, borderTopColor: colors.line },
  contactItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 4 },
  contactText: { fontSize: 12, fontWeight: '700', color: colors.brand },
  // End-of-page contact links: small green text, no box.
  ctaRow: { flexDirection: 'row', alignItems: 'center', gap: 22, marginTop: 22, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.line },
  ctaLink: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 },
  ctaLinkText: { fontSize: 13, fontWeight: '700', color: colors.brand },
});

