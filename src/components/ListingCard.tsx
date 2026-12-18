// Shared marketplace-style property card. Extracted from marketplace.tsx so the
// exact same UI/layout/styling is reused by both the Marketplace screen and the
// Projects screen (project cards render through this component too).
//
// The card reads its display data from a loose `project` object that may be
// either the backend's nested shape (project.media.coverImage, project.pricing,
// project.configuration) OR the app's flattened Project shape — every helper
// falls back across both, so a flat Project can be passed straight through.
import React from 'react';
import { View, Text, Pressable, StyleSheet, Image } from 'react-native';
import {
  MapPin, Eye, Share2, CheckCircle, Star, Tag, MoreVertical,
} from '../icons';
import { MarketplaceListing } from '../lib/api';
import { colors } from '../theme';
import PropertyCoverPlaceholder from './PropertyCoverPlaceholder';
import { cleanAreaText } from '../lib/displayText';
import { isPlotData, plotCountLabel, plotRateLabel, plotSizeLabel } from '../lib/plotSummary';

/* ── helpers (identical behavior to the former marketplace.tsx inline copy) ── */
export function fmtPrice(n: number): string {
  if (!n) return '—';
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(0)}L`;
  return `₹${n.toLocaleString('en-IN')}`;
}

export function coverUrl(listing: MarketplaceListing): string | null {
  const p = listing.project as any;
  if (!p) return null;
  const ci = p.media?.coverImage ?? p.coverImage;
  if (!ci) return null;
  return typeof ci === 'string' ? ci : ci.url ?? null;
}

export function getCity(listing: MarketplaceListing): string {
  return (listing.project as any)?.city || '';
}

export function getProjectName(listing: MarketplaceListing): string {
  return (listing.project as any)?.projectName || (listing.project as any)?.name || 'Project';
}

// Previous behaviour: returned the stored BHK list for every project, so a plot
// project (the backend no longer clears bhkOptions on a switch to a plot type)
// could show a stale '2BHK' tag. A plot has no bedrooms: always empty.
export function getBhk(listing: MarketplaceListing): string[] {
  if (isPlotData(getProject(listing))) return [];
  return (listing.project as any)?.configuration?.bhkOptions ?? (listing.project as any)?.bhkOptions ?? [];
}

export function getProject(listing: MarketplaceListing): any {
  return (listing.project as any) || {};
}

export function getPrice(listing: MarketplaceListing): number {
  const p = getProject(listing);
  return p?.pricing?.startingPrice ?? p?.startingPrice ?? (listing as any)?.expectedValue ?? 0;
}

// A plot project's area is its plot size, never a stale carpet area.
export function getArea(listing: MarketplaceListing): string {
  const p = getProject(listing);
  if (isPlotData(p)) return plotSizeLabel(p);
  return p?.configuration?.carpetAreaRange ?? p?.configuration?.plotSizeRange ??
    p?.carpetAreaRange ?? p?.plotSizeRange ?? '';
}

// Human-readable property label (mirrors web getPropertyLabel)
export function propertyLabel(listing: MarketplaceListing): string {
  const p = getProject(listing);
  if (p?.propertyType) return p.propertyType;
  if (p?.category) return p.category;
  if (p?.projectType === 'plot' || p?.type === 'plot') return 'Plot';
  return 'Apartment';
}

export function getProjectId(listing: MarketplaceListing): string {
  const p = getProject(listing);
  return String(p?._id || p?.id || '');
}

export function getSlug(listing: MarketplaceListing): string {
  return getProject(listing)?.slug || '';
}

// Derive price-per-sqft from starting price and the lower-bound of an area range.
export function pricePerSqFt(listing: MarketplaceListing): string | null {
  const price = getPrice(listing);
  // The plot's own price-per-sq-ft range beats a rate derived from the starting
  // price (which is the smallest plot's price, not a per-area figure).
  const rate = isPlotData(getProject(listing)) ? plotRateLabel(getProject(listing)) : '';
  if (rate) return rate;
  const area = getArea(listing);
  if (!price || !area) return null;
  const lower = area.toLowerCase();
  if (/(acre|hectare|guntha|bigha)/.test(lower)) return null;
  const m = lower.match(/\d[\d,]*/);
  if (!m) return null;
  const sqft = Number(m[0].replace(/,/g, ''));
  if (!sqft || sqft <= 0) return null;
  return `₹${Math.round(price / sqft).toLocaleString('en-IN')}/sqft`;
}

// Warm palette tokens for this compact card. Hardcoded hexes are the friend's
// exact "cream card" shades (slightly off from theme tokens) — see decision 1a.
const TAG_TEXT = '#6E5B43';
const PHOTO = 66; // square photo edge (compact card, matches the Projects reference)

// Status chip (Projects + Marketplace share this card). Ready/UC/Pre-launch keep
// meaning colours; the neutral fallback uses the cream card surface.
function statusChip(status: string): { label: string; bg: string; text: string; border: string } | null {
  if (!status) return null;
  if (status === 'pre-launch') return { label: 'Pre Launch', bg: colors.primaryLight, text: colors.brand, border: colors.line };
  if (status === 'ready-to-move' || status === 'ready') return { label: 'Ready', bg: '#DDF2DF', text: '#2F7A3A', border: '#C4E5C8' };
  if (status === 'under-construction') return { label: 'Under Construction', bg: '#FFFFFF', text: colors.ink, border: '#EADFCF' };
  return { label: status, bg: '#FFFFFF', text: colors.ink, border: '#EADFCF' };
}

/* ── Warm compact listing card shared by Projects and Marketplace ──
   Small square photo on the left (real cover, or a PropertyCoverPlaceholder when
   there is none — decision 2b, we never port the friend's fake stock photos),
   details on the right, and a bottom row with the status / match line on the
   left and small View Project / Share pills on the right. */
export default function ListingCard({ l, matchCount, onView, onShare, onMenu }: {
  l: MarketplaceListing; matchCount: number; onView: () => void; onShare: () => void;
  // Optional 3-dot menu (used by the Projects screen). When omitted, no kebab shows.
  onMenu?: () => void;
}) {
  const cover = coverUrl(l);
  const p = getProject(l);
  const bhk = getBhk(l).slice(0, 2);
  // Previous behaviour: getArea() can return the literal "undefined" string (a
  // stringified-undefined carpetAreaRange/plotSizeRange), and the `area ?` guard
  // on the tag below passed on it, so the pill showed "undefined". cleanAreaText
  // collapses those placeholders to '' so the area pill is omitted. getArea keeps
  // feeding pricePerSqFt(l) unchanged — that path numeric-parses and is safe.
  const area = cleanAreaText(getArea(l));
  const price = getPrice(l);
  const perSqft = pricePerSqFt(l);
  // Plot cards show how many plots there are next to the size.
  const plotsTag = isPlotData(p) ? plotCountLabel(p) : '';
  const isStd = !!(l as any).isStd; // synthetic card from a published project (not a marketplace listing)
  const isSelling = !isStd && l.listingType === 'selling';
  const hasCommission = !isStd && Number(l.commissionValue) > 0;
  const commLabel = l.commissionType === 'percentage'
    ? `${l.commissionValue}%`
    : `₹${Number(l.commissionValue).toLocaleString('en-IN')}`;

  // "Earn ₹X at Y%" for percentage commissions with a known price.
  const earnLine = (hasCommission && l.commissionType === 'percentage' && price > 0)
    ? `Earn ${fmtPrice((price * Number(l.commissionValue)) / 100)} at ${l.commissionValue}%`
    : null;

  const rawStatus = String(p?.projectStatus || '');
  const chip = statusChip(rawStatus);
  // Reference layout: when the card already has a live-match line (or is a
  // pre-launch project) the status chip sits under the photo, otherwise it sits
  // on the bottom row next to the buttons.
  const chipUnderPhoto = !!chip && (matchCount > 0 || rawStatus === 'pre-launch');

  const chipView = chip ? (
    <View style={[mc.statusChip, { backgroundColor: chip.bg, borderColor: chip.border }]}>
      <Text style={[mc.statusText, { color: chip.text }]} numberOfLines={1}>{chip.label}</Text>
    </View>
  ) : null;

  return (
    <View style={mc.card}>
      <View style={mc.top}>
        {/* Left column: square photo (+ status chip when it belongs under the photo) */}
        <View style={{ minWidth: PHOTO, gap: 5, alignItems: 'flex-start' }}>
          <View style={mc.imgWrap}>
            {/* Real cover renders as before. With no cover we draw the decision-2b
                placeholder sized to the slot — NOT the friend's random stock photo. */}
            {cover ? (
              <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <PropertyCoverPlaceholder style={StyleSheet.absoluteFill} seed={getProjectId(l) || getProjectName(l)} />
            )}
            {/* STD / LISTED / REQ badge */}
            <View style={[mc.badge, { backgroundColor: isStd ? colors.ink : isSelling ? '#1F8A5B' : colors.indigo }]}>
              <Text style={mc.badgeText}>{isStd ? 'STD' : isSelling ? 'LISTED' : 'REQ'}</Text>
            </View>
            {/* commission badge (bottom-left so it never overlaps the type badge) */}
            {hasCommission && (
              <View style={mc.commBadge}>
                <Star size={8} color="#fff" />
                <Text style={mc.commBadgeText}>{commLabel}</Text>
              </View>
            )}
          </View>
          {chipUnderPhoto && chipView}
        </View>

        {/* Content */}
        <View style={mc.content}>
          <View style={mc.nameRow}>
            <Text style={mc.name} numberOfLines={1}>{getProjectName(l)}</Text>
            {/* 3-dot menu (Projects screen only) */}
            {onMenu && (
              <Pressable onPress={onMenu} hitSlop={12} style={mc.kebab}>
                <MoreVertical size={16} color={colors.ink} />
              </Pressable>
            )}
          </View>
          {getCity(l) ? (
            <View style={mc.locRow}>
              <MapPin size={10} color={colors.brand} />
              <Text style={mc.loc} numberOfLines={1}>
                {p?.location ? `${String(p.location).split(',')[0]}, ` : ''}{getCity(l).split(',')[0]}
              </Text>
            </View>
          ) : null}

          {/* BHK + area + type badges (warm beige pills) */}
          <View style={mc.tagRow}>
            {bhk.length > 0 && (
              <View style={mc.tag}><Text style={mc.tagText}>{bhk.join(', ')}</Text></View>
            )}
            {plotsTag ? (
              <View style={mc.tag}><Text style={mc.tagText}>{plotsTag}</Text></View>
            ) : null}
            {area ? (
              <View style={mc.tag}><Text style={mc.tagText}>{area}</Text></View>
            ) : null}
            <View style={mc.tag}><Text style={mc.tagText}>{propertyLabel(l)}</Text></View>
          </View>

          {/* Price + per sqft */}
          <View style={mc.priceRow}>
            <Text style={mc.price}>{fmtPrice(price)}</Text>
            {perSqft ? (
              <View style={mc.perSqftPill}><Text style={mc.perSqft}>{perSqft}</Text></View>
            ) : null}
          </View>

          {/* RERA / Gated / Loan — kept as meaning chips */}
          {(p?.reraApproved || p?.configuration?.gatedCommunity || p?.pricing?.bankLoanAvailable) && (
            <View style={mc.chipsRow}>
              {p?.reraApproved && (
                <View style={[mc.chip, { backgroundColor: colors.greenBg, borderColor: colors.greenBorder }]}>
                  <CheckCircle size={9} color={colors.greenText} />
                  <Text style={[mc.chipText, { color: colors.greenText }]}>RERA</Text>
                </View>
              )}
              {p?.configuration?.gatedCommunity && (
                <View style={mc.chip}><Text style={mc.chipText}>Gated</Text></View>
              )}
              {p?.pricing?.bankLoanAvailable && (
                <View style={[mc.chip, { backgroundColor: colors.greenBg, borderColor: colors.greenBorder }]}>
                  <Text style={[mc.chipText, { color: colors.greenText }]}>Loan</Text>
                </View>
              )}
            </View>
          )}

          {/* Bottom row: match / earn / status on the left, small actions on the right */}
          <View style={mc.bottomRow}>
            <View style={{ flex: 1, flexShrink: 1 }}>
              {matchCount > 0 ? (
                <View style={mc.matchRow}>
                  <View style={mc.matchDot} />
                  <Text style={mc.matchText} numberOfLines={2}>{matchCount} live {matchCount === 1 ? 'buyer matches' : 'buyers match'} this</Text>
                </View>
              ) : earnLine ? (
                <View style={mc.matchRow}>
                  <Tag size={10} color={colors.greenText} />
                  <Text style={[mc.matchText, { color: colors.greenText }]} numberOfLines={2}>{earnLine}</Text>
                </View>
              ) : !chipUnderPhoto && chipView ? (
                <View style={{ alignItems: 'flex-start' }}>{chipView}</View>
              ) : null}
            </View>
            <View style={mc.miniActions}>
              <Pressable onPress={onView} hitSlop={6} style={mc.miniBtn}>
                <Eye size={12} color={colors.ink} />
                <Text style={mc.miniText} numberOfLines={1}>View Project</Text>
              </Pressable>
              <Pressable onPress={onShare} hitSlop={6} style={mc.miniBtn}>
                <Share2 size={12} color={colors.brand} />
                <Text style={mc.miniText} numberOfLines={1}>Share</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const mc = StyleSheet.create({
  // Decision 1a: the card is now the friend's cream surface on a beige border with
  // a warm shadow (was white on neutral line with a black shadow).
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 10,
    shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  top: { flexDirection: 'row', gap: 10 },
  imgWrap: { width: PHOTO, height: PHOTO, borderRadius: 12, overflow: 'hidden', position: 'relative', backgroundColor: colors.line },
  badge: { position: 'absolute', top: 4, left: 4, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 7.5, fontWeight: '800', color: '#fff', letterSpacing: 0.3 },
  commBadge: { position: 'absolute', bottom: 4, left: 4, flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: colors.brand, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5 },
  commBadgeText: { fontSize: 7.5, fontWeight: '800', color: '#fff' },
  statusChip: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 8, borderWidth: 1 },
  statusText: { fontSize: 8.5, fontWeight: '600' },
  content: { flex: 1, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 14, fontWeight: '800', color: colors.ink, flex: 1 },
  kebab: { padding: 1, marginRight: -2 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  loc: { fontSize: 9.5, color: '#5F6C86', fontWeight: '500', flex: 1 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tag: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 8, backgroundColor: colors.primaryLight },
  tagText: { fontSize: 8.5, fontWeight: '600', color: TAG_TEXT },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  price: { fontSize: 17, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  perSqftPill: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 8, backgroundColor: colors.primaryLight },
  perSqft: { fontSize: 8.5, color: TAG_TEXT, fontWeight: '600' },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  matchDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#3F8A2E' },
  matchText: { fontSize: 9, fontWeight: '500', color: '#2F4A2A', flexShrink: 1 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, borderWidth: 1, backgroundColor: colors.primaryLight, borderColor: colors.primaryLight },
  chipText: { fontSize: 8.5, fontWeight: '600', color: TAG_TEXT },
  bottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 'auto', paddingTop: 2 },
  miniActions: { flexDirection: 'row', gap: 6, flexShrink: 0 },
  miniBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 26, borderRadius: 9, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line, shadowColor: colors.ink, shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  miniText: { fontSize: 9.5, fontWeight: '700', color: colors.ink },
});
