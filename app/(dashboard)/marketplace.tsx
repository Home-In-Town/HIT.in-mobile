import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet, TextInput,
  RefreshControl, Modal, Image, FlatList, ActivityIndicator, Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ShoppingBag, Plus, Search, Tag, X,
  MapPin, Building2, Filter, HandCoins, ChevronRight, Share2, ListPlus, MoreVertical,
} from '../../src/icons';
import { PropertyCard, CardIconButton } from '../../src/components/PropertiesHome';
import Svg, { Defs, LinearGradient as SvgGradient, Stop, Rect, Path } from 'react-native-svg';
import { PageBackdrop, GradientCircle } from '../../src/components/AuthDecor';
import PropertyCoverPlaceholder from '../../src/components/PropertyCoverPlaceholder';
import { marketplaceApi, MarketplaceListing, projectsApi, projectsApiExtended, Project } from '../../src/lib/api';
import { useAuth } from '../../src/lib/authContext';
import { can } from '../../src/lib/permissions';
import { useToast } from '../../src/components/Toast';
import { SkeletonCard } from '../../src/components/Skeleton';
import EmptyState from '../../src/components/EmptyState';
import MenuButton from '../../src/components/MenuButton';
import { ShareModal } from '../../src/components/ShareActions';
import PlotLayoutCard from '../../src/components/plotmap/PlotLayoutCard';
import { matchCountIds } from '../../src/lib/matchCountIds';
import { isPlotData } from '../../src/lib/plotSummary';
import { colors } from '../../src/theme';

// Convert a marketplace listing's project into the Project shape ShareModal needs.
function listingToProject(l: MarketplaceListing): Project {
  const p = (l.project as any) || {};
  const ci = p?.media?.coverImage ?? p?.coverImage;
  return {
    id: String(p?.id || p?._id || ''),
    name: p?.projectName || p?.name || 'Project',
    type: p?.projectType || p?.type || 'flat',
    city: p?.city || '',
    location: p?.location || '',
    startingPrice: p?.pricing?.startingPrice ?? p?.startingPrice ?? 0,
    bhkOptions: p?.configuration?.bhkOptions ?? p?.bhkOptions ?? [],
    carpetAreaRange: p?.configuration?.carpetAreaRange ?? p?.carpetAreaRange,
    plotSizeRange: p?.configuration?.plotSizeRange ?? p?.plotSizeRange,
    category: p?.category,
    propertyType: p?.propertyType,
    reraApproved: p?.reraApproved ?? false,
    projectStatus: p?.projectStatus || 'pre-launch',
    bankLoanAvailable: p?.pricing?.bankLoanAvailable ?? false,
    gatedCommunity: p?.configuration?.gatedCommunity ?? false,
    isPublished: true,
    slug: p?.slug,
    coverImage: ci ?? null,
    amenities: p?.amenities ?? [],
  } as Project;
}

/* ── helpers ── */
function fmtPrice(n: number): string {
  if (!n) return '—';
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(0)}L`;
  return `₹${n.toLocaleString('en-IN')}`;
}

function coverUrl(listing: MarketplaceListing): string | null {
  const p = listing.project as any;
  if (!p) return null;
  const ci = p.media?.coverImage ?? p.coverImage;
  if (!ci) return null;
  return typeof ci === 'string' ? ci : ci.url ?? null;
}

function getCity(listing: MarketplaceListing): string {
  return (listing.project as any)?.city || '';
}

function getProjectName(listing: MarketplaceListing): string {
  return (listing.project as any)?.projectName || (listing.project as any)?.name || 'Project';
}

function getBhk(listing: MarketplaceListing): string[] {
  // A plot has no bedrooms; stale bhkOptions must not show as chips in the detail sheet.
  if (isPlotData((listing.project as any) || {})) return [];
  return (listing.project as any)?.configuration?.bhkOptions ?? (listing.project as any)?.bhkOptions ?? [];
}

function getProject(listing: MarketplaceListing): any {
  return (listing.project as any) || {};
}

function getPrice(listing: MarketplaceListing): number {
  const p = getProject(listing);
  return p?.pricing?.startingPrice ?? p?.startingPrice ?? (listing as any)?.expectedValue ?? 0;
}

function getArea(listing: MarketplaceListing): string {
  const p = getProject(listing);
  return p?.configuration?.carpetAreaRange ?? p?.configuration?.plotSizeRange ??
    p?.carpetAreaRange ?? p?.plotSizeRange ?? '';
}

// Human-readable property label (mirrors web getPropertyLabel)
function propertyLabel(listing: MarketplaceListing): string {
  const p = getProject(listing);
  if (p?.propertyType) return p.propertyType;
  if (p?.category) return p.category;
  if (p?.projectType === 'plot' || p?.type === 'plot') return 'Plot';
  return 'Apartment';
}

function getProjectId(listing: MarketplaceListing): string {
  const p = getProject(listing);
  return String(p?._id || p?.id || '');
}

function getSlug(listing: MarketplaceListing): string {
  return getProject(listing)?.slug || '';
}

// Derive price-per-sqft from starting price and the lower-bound of an area range.
function pricePerSqFt(listing: MarketplaceListing): string | null {
  const price = getPrice(listing);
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

const STATUS_C: Record<string, { bg: string; text: string }> = {
  Active: { bg: '#E3F4EA', text: '#1F6B45' },
  Paused: { bg: colors.amberBg, text: colors.amberText },
  Sold:   { bg: colors.blueBg,  text: colors.blueText },
  Closed: { bg: colors.slateBg, text: colors.slateText },
};

/** Soft leaves + bottom fade laid over the hero photo (decorative only). */
function HeroDecor({ height }: { height: number }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* warm wash so a white-background product image still sits on the cream theme */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(250,214,168,0.30)' }]} />
      <Svg width="100%" height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <SvgGradient id="heroFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.cream} stopOpacity="0" />
            <Stop offset="1" stopColor={colors.cream} stopOpacity="1" />
          </SvgGradient>
        </Defs>
        <Rect x="0" y={height - 90} width="100%" height="90" fill="url(#heroFade)" />
      </Svg>
      {/* leaves bottom-left */}
      <View style={{ position: 'absolute', left: 0, bottom: 34 }}>
        <Svg width={70} height={90} viewBox="0 0 70 90">
          <Path d="M6 90 C 8 62 16 40 30 20 C 42 40 40 64 22 82 Z" fill="#5E957A" opacity={0.8} />
          <Path d="M18 90 C 22 70 36 58 56 54 C 54 72 40 86 18 90 Z" fill="#8DB8A0" opacity={0.75} />
        </Svg>
      </View>
      {/* leaves bottom-right */}
      <View style={{ position: 'absolute', right: 0, bottom: 34 }}>
        <Svg width={70} height={90} viewBox="0 0 70 90">
          <Path d="M64 90 C 62 62 54 40 40 20 C 28 40 30 64 48 82 Z" fill="#5E957A" opacity={0.8} />
          <Path d="M52 90 C 48 70 34 58 14 54 C 16 72 30 86 52 90 Z" fill="#8DB8A0" opacity={0.75} />
        </Svg>
      </View>
    </View>
  );
}

/* ── Listing Detail Sheet ── */
function ListingDetailSheet({ listing, onClose }: { listing: MarketplaceListing | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  if (!listing) return null;
  const cover = coverUrl(listing);
  const bhk = getBhk(listing);
  const sc = STATUS_C[listing.status] || STATUS_C.Active;
  const price = (listing.project as any)?.pricing?.startingPrice ?? 0;
  const isSelling = listing.listingType === 'selling';
  const HERO_H = 270;

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.cream }}>
        <PageBackdrop />

        <ScrollView contentContainerStyle={{ paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
          {/* Hero photo. Real cover renders as before; with no cover we show the
              decision-2b placeholder sized to the hero — NOT a fake stock photo. */}
          <View style={{ height: HERO_H, backgroundColor: colors.primaryLight }}>
            {cover ? (
              <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <PropertyCoverPlaceholder style={StyleSheet.absoluteFill} size={56} />
            )}
            <HeroDecor height={HERO_H} />
          </View>

          <View style={{ paddingHorizontal: 16, gap: 14, marginTop: -6 }}>
            {/* Header */}
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[ds.typeBadge, { backgroundColor: isSelling ? colors.primaryLight : colors.blueBg }]}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: isSelling ? colors.brand : colors.blueText }}>
                    {listing.listingType.toUpperCase()}
                  </Text>
                </View>
                <View style={[ds.statusBadge, { backgroundColor: sc.bg }]}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: sc.text }}>{listing.status}</Text>
                </View>
              </View>
              <Text style={ds.projectName}>{getProjectName(listing)}</Text>
              {getCity(listing) ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <MapPin size={18} color={colors.brand} />
                  <Text style={ds.city}>{getCity(listing)}</Text>
                </View>
              ) : null}
            </View>

            {/* Plot Layout card for a plot project with a published map (plot project AND E1 200,
               cached per slug): cropped drawing, counts and the way into the Plot Map.
               Previous behaviour: a bare "Plot Map kholo" link, while the hero showed the raw
               sheet with its S.No/Plot/Area table, so a buyer never saw the layout itself.
               The card replaces the link; it hides silently when there is no map. */}
            <PlotLayoutCard
              slug={getSlug(listing)}
              projectId={getProject(listing)?.id || getProject(listing)?._id}
              propertyType={getProject(listing)?.propertyType}
              projectType={getProject(listing)?.type}
              onBeforeNavigate={onClose}
            />
            {/* BHK chips */}
            {bhk.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {bhk.map(b => (
                  <View key={b} style={ds.chip}>
                    <Text style={ds.chipText}>{b}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Price + commission */}
            <View style={ds.priceCard}>
              <View style={ds.priceHalf}>
                <View style={ds.tile}><Tag size={20} color={colors.brand} /></View>
                <View style={{ flexShrink: 1 }}>
                  <Text style={ds.priceLabel}>Starting Price</Text>
                  <Text style={ds.priceVal}>{fmtPrice(price)}</Text>
                </View>
              </View>
              <View style={ds.vDivider} />
              <View style={ds.priceHalf}>
                <View style={ds.tile}><HandCoins size={20} color={colors.brand} /></View>
                <View style={{ flexShrink: 1 }}>
                  <Text style={ds.priceLabel}>Commission</Text>
                  <Text style={ds.commVal} numberOfLines={1}>
                    {listing.commissionValue}{listing.commissionType === 'percentage' ? '%' : ''} {listing.commissionType}
                  </Text>
                </View>
              </View>
            </View>

            {/* Description */}
            {listing.description ? (
              <View style={ds.descCard}>
                <Text style={ds.descLabel}>Description</Text>
                <Text style={ds.descText}>{listing.description}</Text>
              </View>
            ) : null}

            {/* Listed by */}
            <View style={ds.listedByRow}>
              <GradientCircle size={58} letter={(listing.listedBy?.name || '?').charAt(0).toUpperCase()} fontSize={22} />
              <View style={{ flex: 1 }}>
                <Text style={ds.listedByName}>{listing.listedBy?.name || '—'}</Text>
                <Text style={ds.listedByRole}>{listing.listedBy?.companyName || listing.listedBy?.role || ''}</Text>
              </View>
              <ChevronRight size={22} color={colors.brand} />
            </View>
          </View>
        </ScrollView>

        {/* Close btn (fixed over the hero) */}
        <Pressable onPress={onClose} style={[ds.closeBtn, { top: insets.top + 12 }]} hitSlop={8}>
          <X size={22} color={colors.ink} />
        </Pressable>
      </View>
    </Modal>
  );
}

const ds = StyleSheet.create({
  closeBtn: {
    position: 'absolute', right: 14,
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 }, elevation: 4,
  },
  typeBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.line },
  statusBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#CDE8D6' },
  projectName: { fontSize: 30, fontWeight: '800', color: colors.ink },
  city: { fontSize: 16, color: '#5F6C86', fontWeight: '500' },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: colors.primaryLight },
  chipText: { fontSize: 13, fontWeight: '600', color: '#6E5B43' },
  priceCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: colors.line,
    paddingVertical: 16, paddingHorizontal: 12,
    shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2,
  },
  priceHalf: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  tile: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  vDivider: { width: 1, alignSelf: 'stretch', backgroundColor: colors.line, marginHorizontal: 8 },
  priceLabel: { fontSize: 13, color: '#5F6C86', fontWeight: '500' },
  priceVal: { fontSize: 24, fontWeight: '800', color: colors.ink, marginTop: 2 },
  commVal: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 4 },
  descCard: { backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 6 },
  descLabel: { fontSize: 13, fontWeight: '800', color: '#5F6C86' },
  descText: { fontSize: 15, color: colors.ink, lineHeight: 22 },
  listedByRow: {
    flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 14,
    shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2,
  },
  listedByName: { fontSize: 18, fontWeight: '800', color: colors.ink },
  listedByRole: { fontSize: 14, color: '#5F6C86', marginTop: 2 },
});

/* ── Create Listing Modal ── */
function CreateModal({ onClose, onCreated, projects }: { onClose: () => void; onCreated: () => void; projects: { id: string; name: string }[] }) {
  const toast = useToast();
  const [form, setForm] = useState({ projectId: '', listingType: 'selling' as 'selling' | 'buying', commissionType: 'percentage' as 'percentage' | 'fixed', commissionValue: '', description: '' });
  const [creating, setCreating] = useState(false);

  const handleCreate = async () => {
    if (!form.commissionValue) { toast.show('Commission required', 'error'); return; }
    setCreating(true);
    try {
      await marketplaceApi.createListing({ project: form.projectId || undefined, listingType: form.listingType, commissionType: form.commissionType, commissionValue: Number(form.commissionValue), description: form.description });
      toast.show('Listing created!', 'success');
      onCreated();
      onClose();
    } catch (e: any) { toast.show(e?.message || 'Failed', 'error'); }
    finally { setCreating(false); }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.cream }}>
        <View style={cm.header}>
          <Text style={cm.title}>New Listing</Text>
          <Pressable onPress={onClose}><X size={22} color={colors.ink} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {/* Type toggle */}
          <View style={cm.section}>
            <Text style={cm.label}>Listing Type</Text>
            <View style={cm.toggleRow}>
              {(['selling', 'buying'] as const).map(t => (
                <Pressable key={t} onPress={() => setForm(f => ({ ...f, listingType: t }))}
                  style={[cm.toggleBtn, form.listingType === t && cm.toggleBtnActive]}>
                  <Text style={[cm.toggleText, form.listingType === t && cm.toggleTextActive]}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Project picker */}
          {projects.length > 0 && (
            <View style={cm.section}>
              <Text style={cm.label}>Project (optional)</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                <Pressable onPress={() => setForm(f => ({ ...f, projectId: '' }))}
                  style={[cm.projChip, !form.projectId && cm.projChipActive]}>
                  <Text style={[cm.projChipText, !form.projectId && { color: colors.brand }]}>None</Text>
                </Pressable>
                {projects.map(p => (
                  <Pressable key={p.id} onPress={() => setForm(f => ({ ...f, projectId: p.id }))}
                    style={[cm.projChip, form.projectId === p.id && cm.projChipActive]}>
                    <Text style={[cm.projChipText, form.projectId === p.id && { color: colors.brand }]} numberOfLines={1}>{p.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Commission type */}
          <View style={cm.section}>
            <Text style={cm.label}>Commission Type</Text>
            <View style={cm.toggleRow}>
              {(['percentage', 'fixed'] as const).map(t => (
                <Pressable key={t} onPress={() => setForm(f => ({ ...f, commissionType: t }))}
                  style={[cm.toggleBtn, form.commissionType === t && cm.toggleBtnActive]}>
                  <Text style={[cm.toggleText, form.commissionType === t && cm.toggleTextActive]}>
                    {t === 'percentage' ? '% Percentage' : '₹ Fixed Amount'}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Commission value */}
          <View style={cm.section}>
            <Text style={cm.label}>Commission Value *</Text>
            <TextInput value={form.commissionValue} onChangeText={v => setForm(f => ({ ...f, commissionValue: v }))}
              keyboardType="numeric" placeholder={form.commissionType === 'percentage' ? 'e.g. 2 (for 2%)' : 'Amount in ₹'}
              placeholderTextColor={colors.muted} style={cm.input} />
          </View>

          {/* Description */}
          <View style={cm.section}>
            <Text style={cm.label}>Description</Text>
            <TextInput value={form.description} onChangeText={v => setForm(f => ({ ...f, description: v }))}
              multiline placeholder="Short description..." placeholderTextColor={colors.muted}
              style={[cm.input, { height: 80, textAlignVertical: 'top' }]} />
          </View>

          <Pressable onPress={handleCreate} disabled={creating} style={[cm.createBtn, creating && { opacity: 0.6 }]}>
            {creating ? <ActivityIndicator color="#fff" /> : <Text style={cm.createBtnText}>Create Listing</Text>}
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const cm = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: 'transparent', borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 17, fontWeight: '800', color: colors.ink },
  section: { gap: 8 },
  label: { fontSize: 12, fontWeight: '700', color: colors.ink },
  toggleRow: { flexDirection: 'row', gap: 10 },
  toggleBtn: { flex: 1, paddingVertical: 11, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', backgroundColor: colors.white },
  toggleBtnActive: { borderColor: colors.brand, backgroundColor: colors.brandTint },
  toggleText: { fontSize: 12, fontWeight: '600', color: colors.muted2 },
  toggleTextActive: { color: colors.brand },
  projChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, maxWidth: 140 },
  projChipActive: { borderColor: colors.brand, backgroundColor: colors.brandTint },
  projChipText: { fontSize: 11, fontWeight: '600', color: colors.muted2 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  createBtn: { backgroundColor: colors.brand, paddingVertical: 15, borderRadius: 14, alignItems: 'center' },
  createBtnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});

/* ── Requirement row (SELL view — buyer wants) ── */
function RequirementRow({ l, onView }: { l: MarketplaceListing; onView: () => void }) {
  const price = getPrice(l);
  const commLabel = l.commissionValue
    ? (l.commissionType === 'percentage' ? `${l.commissionValue}%` : `₹${Number(l.commissionValue).toLocaleString('en-IN')}`)
    : null;
  return (
    <Pressable onPress={onView} style={rr.row}>
      <View style={rr.icon}><MessageSquareIcon /></View>
      <View style={{ flex: 1 }}>
        <Text style={rr.name} numberOfLines={1}>{getProjectName(l)}</Text>
        {l.description ? <Text style={rr.desc} numberOfLines={1}>{l.description.replace(/^TARGET LOCATION:\s*/, '')}</Text> : null}
        {l.listedBy?.name ? <Text style={rr.by}>by {l.listedBy.name}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        {price > 0 ? <Text style={rr.price}>{fmtPrice(price)}</Text> : null}
        {commLabel ? <View style={rr.comm}><Text style={rr.commText}>{commLabel}</Text></View> : null}
      </View>
    </Pressable>
  );
}

function MessageSquareIcon() {
  return <Tag size={18} color={colors.brand} />;
}

const rr = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 12 },
  icon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 13.5, fontWeight: '800', color: colors.ink },
  desc: { fontSize: 10.5, color: colors.muted2, marginTop: 2 },
  by: { fontSize: 9.5, color: colors.muted, marginTop: 2, fontWeight: '600' },
  price: { fontSize: 14, fontWeight: '800', color: colors.brand },
  comm: { backgroundColor: colors.brand, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  commText: { fontSize: 9, fontWeight: '800', color: '#fff' },
});

/* ── Main Screen ── */
export default function MarketplaceScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();

  const [tab, setTab] = useState<'browse' | 'mine' | 'admin'>('browse');
  const [view, setView] = useState<'All' | 'Buy' | 'Sell'>('All');
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [mine, setMine] = useState<MarketplaceListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedListing, setSelectedListing] = useState<MarketplaceListing | null>(null);
  const [shareProject, setShareProject] = useState<Project | null>(null);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [matchCounts, setMatchCounts] = useState<Record<string, number>>({});

  // Filters state
  const [cityFilter, setCityFilter] = useState('');
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  // Plots vs everything else. There was no property-type filter before; a plot
  // buyer and a flat buyer browse different things (plot size vs BHK).
  const [familyFilter, setFamilyFilter] = useState<'all' | 'plots' | 'residential'>('all');

  const canCreate = can(user, 'listing.create');

  const load = useCallback(async () => {
    try {
      // allSettled, not Promise.all: previously one failing call (e.g. the
      // my-listings request) rejected the whole load, so a working Browse
      // feed was thrown away and the user saw only "Failed to load". Now a
      // partial failure applies whatever did load and says so; only when
      // both listing calls fail do we fall through to the old error path.
      const r = await Promise.allSettled([
        marketplaceApi.getListings(),
        marketplaceApi.getMyListings(),
        projectsApiExtended.getAllPublic().catch(() => []),
      ]);
      if (r[0].status === 'rejected' && r[1].status === 'rejected') throw r[0].reason;
      const all = r[0].status === 'fulfilled' ? r[0].value : [];
      const own = r[1].status === 'fulfilled' ? r[1].value : [];
      const published = r[2].status === 'fulfilled' ? r[2].value : [];
      if (r[0].status === 'rejected' || r[1].status === 'rejected') {
        toast.show('Some listings could not be loaded', 'error');
      }

      // Project ids already covered by a selling listing → don't duplicate as STD.
      const listedProjectIds = new Set(
        all.filter(l => l.listingType === 'selling')
          .map(l => String((l.project as any)?.id || (l.project as any)?._id || ''))
          .filter(Boolean)
      );

      // Turn each published (unlisted) project into a synthetic STD card so the
      // Browse tab shows all inventory — exactly like the website.
      const stdCards: MarketplaceListing[] = (published as any[])
        .filter(p => !listedProjectIds.has(String(p.id || p._id || '')))
        .map(p => ({
          id: `std_${p.id || p._id}`,
          isStd: true,
          project: {
            id: String(p.id || p._id || ''),
            projectName: p.name || p.projectName || 'Project',
            city: p.city,
            location: p.location,
            slug: p.slug,
            projectStatus: p.projectStatus,
            reraApproved: p.reraApproved,
            propertyType: p.propertyType,
            category: p.category,
            projectType: p.type,
            pricing: { startingPrice: p.startingPrice, bankLoanAvailable: p.bankLoanAvailable },
            configuration: {
              bhkOptions: p.bhkOptions,
              carpetAreaRange: p.carpetAreaRange,
              plotSizeRange: p.plotSizeRange,
              gatedCommunity: p.gatedCommunity,
            },
            plotDetails: p.plotDetails,
            media: { coverImage: typeof p.coverImage === 'string' ? { url: p.coverImage } : p.coverImage },
          },
          listedBy: { id: '', name: p?.owner?.name || '', companyName: p?.owner?.companyName, role: p?.owner?.role || '' },
          listingType: 'selling',
          commissionType: 'percentage',
          commissionValue: 0,
          description: '',
          status: 'Active',
        } as any));

      // Real listings first, then STD projects.
      setListings([...all, ...stdCards]);
      setMine(own);
    } catch (e: any) {
      toast.show(e?.message || 'Failed to load', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (showCreate) {
      projectsApi.getAllPublic().then(ps => {
        setProjects((ps as any[]).map((p: any) => ({ id: p.id || p._id || '', name: p.name || '' })));
      }).catch(() => {});
    }
  }, [showCreate]);

  const source = tab === 'browse' ? listings : tab === 'admin' ? listings : mine;

  const filtered = source.filter(l => {
    const matchSearch = !search || getProjectName(l).toLowerCase().includes(search.toLowerCase()) || getCity(l).toLowerCase().includes(search.toLowerCase());
    // ALL = selling/standard listings; BUY = selling; SELL = buying requirements
    const matchView =
      view === 'All' ? l.listingType !== 'buying' :
      view === 'Buy' ? l.listingType === 'selling' :
      l.listingType === 'buying';
    const matchCity = !cityFilter || getCity(l).toLowerCase().includes(cityFilter.toLowerCase());
    const price = getPrice(l);
    const matchBudgetMin = !budgetMin || price >= Number(budgetMin) * 100000;
    const matchBudgetMax = !budgetMax || price <= Number(budgetMax) * 100000;
    // 'all' keeps today's behaviour; the other two split plots from everything else.
    const matchFamily = familyFilter === 'all' || (familyFilter === 'plots') === isPlotData(getProject(l));
    return matchSearch && matchView && matchCity && matchBudgetMin && matchBudgetMax && matchFamily;
  });

  const activeFilterCount = [cityFilter, budgetMin, budgetMax, familyFilter !== 'all' ? 'x' : ''].filter(Boolean).length;

  // Fetch "N live buyers match" counts for the loaded project listings.
  // Previously this sent only the visible filtered ids, so each tab or view
  // switch built a new id list, missed matchCounts' 60 s cache and cost
  // another slow match-counts call. matchCountIds asks for the whole loaded
  // set (one stable cache key) while it fits the backend's 100-id slice, and
  // falls back to the visible set past that.
  useEffect(() => {
    const ids = matchCountIds(
      [...listings, ...mine].map(l => getProjectId(l)).filter(Boolean),
      filtered.map(l => getProjectId(l)).filter(Boolean),
    );
    if (ids.length === 0) return;
    let cancelled = false;
    projectsApiExtended.matchCounts(ids)
      .then(counts => { if (!cancelled) setMatchCounts(prev => ({ ...prev, ...counts })); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listings, mine, tab, view]);

  // Open the full share sheet (Copy link, QR, brochure/PDF) for a listing's project.
  const shareListing = (l: MarketplaceListing) => setShareProject(listingToProject(l));
  // View Project -> the property's landing page on the map (dashboard Map tab).
  const viewOnMap = (l: MarketplaceListing) => {
    const id = getProjectId(l);
    if (!id) { toast.show('This listing is not linked to a project', 'error'); return; }
    (router as any).navigate({ pathname: '/(dashboard)/crm', params: { mapProject: id, mapNonce: String(Date.now()) } });
  };
  // 3-dot menu.
  const openListingMenu = (l: MarketplaceListing) => {
    Alert.alert(getProjectName(l) || 'Listing', undefined, [
      { text: 'View on Map', onPress: () => viewOnMap(l) },
      { text: 'View Details', onPress: () => setSelectedListing(l) },
      { text: 'Share', onPress: () => shareListing(l) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View style={[m.root, { paddingTop: embedded ? 0 : insets.top }]}>
      {/* Top bar: plain (no background photo, no subtitle line). "+ List" is an
          icon-only button on the right. Embedded keeps the small create row. */}
      {embedded ? (
        canCreate ? (
          <View style={m.embedActionRow}>
            <Pressable onPress={() => setShowCreate(true)} style={m.listIconBtn} hitSlop={6}
              accessibilityRole="button" accessibilityLabel="Create listing">
              <ListPlus size={21} color="#fff" strokeWidth={2.4} />
            </Pressable>
          </View>
        ) : null
      ) : (
        <View style={m.topBar}>
          <MenuButton color={colors.ink} />
          <Text style={[m.title, { flex: 1 }]}>Marketplace</Text>
          {canCreate && (
            <Pressable onPress={() => setShowCreate(true)} style={m.listIconBtn} hitSlop={6}
              accessibilityRole="button" accessibilityLabel="Create listing">
              <ListPlus size={21} color="#fff" strokeWidth={2.4} />
            </Pressable>
          )}
        </View>
      )}

      {/* Website-style tab row: Browse | My Listings | Admin + Create Listing button (only when NOT embedded, since embedded already shows the List button above) */}
      <View style={m.tabsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={m.tabsScroll} style={{ flex: 1 }}>
          {(['browse', 'mine', ...(canCreate ? ['admin'] : [])] as const).map(t => (
            <Pressable key={t} onPress={() => setTab(t as any)} style={[m.tabBtn, tab === t && m.tabBtnActive]}>
              <Text style={[m.tabText, tab === t && m.tabTextActive]}>
                {t === 'browse' ? 'Browse' : t === 'mine' ? 'My Listings' : 'Admin'}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {/* Filter + search icons, right beside the Admin tab. */}
        <Pressable onPress={() => setShowFilters(f => !f)} style={m.iconOnly} hitSlop={6}
          accessibilityRole="button" accessibilityLabel="Filters">
          <Filter size={21} color={colors.brand} strokeWidth={activeFilterCount > 0 ? 2.8 : 2} />
          {activeFilterCount > 0 && (
            <View style={m.filterBadge}><Text style={m.filterBadgeText}>{activeFilterCount}</Text></View>
          )}
        </Pressable>
        <Pressable onPress={() => setShowSearch(v => !v)} style={m.iconOnly} hitSlop={6}
          accessibilityRole="button" accessibilityLabel={showSearch ? 'Close search' : 'Search listings'}>
          <Search size={21} color={colors.brand} strokeWidth={showSearch ? 2.8 : 2} />
        </Pressable>
      </View>

      {/* Listing list — segment + search scroll WITH the cards (ListHeaderComponent) */}
      {loading ? (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          {[0, 1, 2].map(i => <SkeletonCard key={i} />)}
        </ScrollView>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={l => l.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 12 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View style={{ paddingTop: 10, gap: 10 }}>
              {/* Boxless ALL / BUY / SELL tabs (active = green + underline). */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 0 }}>
                <View style={{ flex: 1, flexDirection: 'row', gap: 18 }}>
                  {(['All', 'Buy', 'Sell'] as const).map(v => (
                    <Pressable key={v} onPress={() => setView(v)} style={m.segTab}
                      accessibilityRole="button" accessibilityState={{ selected: view === v }}>
                      <Text style={[m.segText, view === v && m.segTextActive]}>{v.toUpperCase()}</Text>
                      {view === v && <View style={m.segUnderline} />}
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Search (toggled by the search icon) */}
              {showSearch && (
              <View style={m.searchRow}>
                <Search size={18} color={colors.brand} />
                <TextInput value={search} onChangeText={setSearch} placeholder="Search by name, locality..."
                  placeholderTextColor={colors.muted} style={m.searchInput} autoFocus />
                <Pressable onPress={() => { setSearch(''); setShowSearch(false); }} hitSlop={8}><X size={15} color={colors.muted} /></Pressable>
              </View>
              )}

              {/* Expandable advanced filters */}
              {showFilters && (
                <View style={m.filtersBox}>
                  <View style={m.filterRow}>
                    <View style={m.filterField}>
                      <Text style={m.filterLabel}>City</Text>
                      <TextInput value={cityFilter} onChangeText={setCityFilter} placeholder="e.g. Pune"
                        placeholderTextColor={colors.muted} style={m.filterInput} />
                    </View>
                    <View style={m.filterField}>
                      <Text style={m.filterLabel}>Min (L)</Text>
                      <TextInput value={budgetMin} onChangeText={setBudgetMin} placeholder="30"
                        keyboardType="numeric" placeholderTextColor={colors.muted} style={m.filterInput} />
                    </View>
                    <View style={m.filterField}>
                      <Text style={m.filterLabel}>Max (L)</Text>
                      <TextInput value={budgetMax} onChangeText={setBudgetMax} placeholder="200"
                        keyboardType="numeric" placeholderTextColor={colors.muted} style={m.filterInput} />
                    </View>
                  </View>
                  <View style={m.familyRow}>
                    {([['all', 'Sab'], ['plots', 'Plots'], ['residential', 'Residential']] as const).map(([k, label]) => (
                      <Pressable key={k} onPress={() => setFamilyFilter(k)} style={[m.familyChip, familyFilter === k && m.familyChipOn]}>
                        <Text style={[m.familyChipText, familyFilter === k && { color: '#fff' }]}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {activeFilterCount > 0 && (
                    <Pressable onPress={() => { setCityFilter(''); setBudgetMin(''); setBudgetMax(''); setFamilyFilter('all'); }} style={m.clearBtn}>
                      <Text style={m.clearBtnText}>Clear filters</Text>
                    </Pressable>
                  )}
                </View>
              )}


            </View>
          }
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brand} />}
          ListEmptyComponent={
            <EmptyState
              icon={<ShoppingBag size={28} color={colors.muted} />}
              title={tab === 'mine' ? 'No listings yet' : 'No listings found'}
              subtitle={tab === 'mine' ? 'Create your first listing to get started.' : 'Try changing filters or create a new listing.'}
              actionLabel={canCreate ? 'Create Listing' : undefined}
              onAction={canCreate ? () => setShowCreate(true) : undefined}
            />
          }
          renderItem={({ item: l }) =>
            view === 'Sell' ? (
              <RequirementRow l={l} onView={() => setSelectedListing(l)} />
            ) : (
              // Same card as Projects / Home: the whole card opens the listing (no
              // "View Project" button); share + menu are icons on the photo.
              <PropertyCard
                project={listingToProject(l)}
                onPress={() => setSelectedListing(l)}
                footerNote={matchCounts[getProjectId(l)] ? `${matchCounts[getProjectId(l)]} buyer match${matchCounts[getProjectId(l)] === 1 ? '' : 'es'}` : undefined}
                onViewProperty={() => viewOnMap(l)}
                actions={
                  <>
                    <CardIconButton onPress={() => shareListing(l)} label={`Share ${getProjectName(l)}`}>
                      <Share2 size={17} color={colors.brand} />
                    </CardIconButton>
                    <CardIconButton onPress={() => openListingMenu(l)} label={`More options for ${getProjectName(l)}`}>
                      <MoreVertical size={17} color={colors.brand} />
                    </CardIconButton>
                  </>
                }
              />
            )
          }
        />
      )}

      {/* Listing detail */}
      {selectedListing && (
        <ListingDetailSheet listing={selectedListing} onClose={() => setSelectedListing(null)} />
      )}

      {/* Create listing */}
      {showCreate && (
        <CreateModal
          onClose={() => setShowCreate(false)}
          onCreated={load}
          projects={projects}
        />
      )}

      {/* Share sheet (Copy link, QR, brochure/PDF) */}
      {shareProject && (
        <ShareModal project={shareProject} onClose={() => setShareProject(null)} />
      )}
    </View>
  );
}

const m = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  embedActionRow: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  listIconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  iconOnly: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  segTab: { paddingVertical: 10, paddingHorizontal: 2, position: 'relative' },
  segText: { fontSize: 14, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  segTextActive: { color: colors.brand, fontWeight: '800' },
  segUnderline: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, borderRadius: 2, backgroundColor: colors.brand },
  title: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: 13, color: '#5F6C86', fontWeight: '500', marginTop: 1 },
  // Warm tab row (was opaque white on neutral line)
  // Transparent floating-pill tab row (same look as footer + My Group row).
  tabsRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 10, marginVertical: 6, paddingHorizontal: 4, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(31,77,58,0.10)' },
  tabsScroll: { gap: 0, paddingLeft: 6 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white },
  tabBtn: { paddingHorizontal: 13, paddingVertical: 12, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabBtnActive: { borderBottomColor: colors.brand },
  tabText: { fontSize: 15, fontWeight: '600', color: '#5F6C86' },
  tabTextActive: { color: colors.brand, fontWeight: '800' },
  // Create Listing CTA button (orange gradient via OrangeFill, was a flat brand fill)
  createBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 20, height: 44, borderRadius: 12, overflow: 'hidden' },
  createBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  filterBadge: { position: 'absolute', top: -4, right: -4, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  filterBadgeText: { fontSize: 8, fontWeight: '800', color: '#fff' },
  searchWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, shadowColor: colors.ink, shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, padding: 0 },
  pill: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  pillActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  pillText: { fontSize: 11, fontWeight: '600', color: colors.muted2 },
  pillTextActive: { color: '#fff' },
  filtersBox: { backgroundColor: colors.white, marginHorizontal: 16, marginBottom: 8, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 10 },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterField: { flex: 1, gap: 4 },
  filterLabel: { fontSize: 10, fontWeight: '700', color: colors.muted2 },
  filterInput: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, color: colors.ink, backgroundColor: colors.cream },
  familyRow: { flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 4 },
  familyChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  familyChipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  familyChipText: { fontSize: 12.5, fontWeight: '700', color: colors.muted2 },
  clearBtn: { alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.slateBg },
  clearBtnText: { fontSize: 11, fontWeight: '600', color: colors.slateText },
  // Cards (2-column grid)
  card: { flex: 1, backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  cardImg: { width: '100%', height: 110 },
  noImg: { backgroundColor: colors.slateBg, alignItems: 'center', justifyContent: 'center' },
  typeBadgeOverlay: { position: 'absolute', top: 8, left: 8, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 },
  cardBody: { padding: 10, gap: 4 },
  cardName: { fontSize: 12, fontWeight: '700', color: colors.ink },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  cityText: { fontSize: 10, color: colors.muted2 },
  bhkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  bhkChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.slateBg },
  bhkText: { fontSize: 9, fontWeight: '600', color: colors.slateText },
  price: { fontSize: 12, fontWeight: '800', color: colors.brand },
  commRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  commText: { fontSize: 10, fontWeight: '700', color: colors.brand, flex: 1 },
  statusDot: { width: 5, height: 5, borderRadius: 3 },
  statusTxt: { fontSize: 9, fontWeight: '700' },
});
