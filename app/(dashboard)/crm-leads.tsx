// CRM Leads — AI leads table + Human Lead Manager + Course.
// Opened from the Home dashboard's "CRM" bottom-bar button.

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet, TextInput, FlatList, useWindowDimensions,
} from 'react-native';
import { BottomWave } from '../../src/components/AuthDecor';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Monitor, Users, GraduationCap, Search, ChevronLeft, ChevronRight,
} from '../../src/icons';
import { crmBridgeApi, CrmLead } from '../../src/lib/api';
import CrmLeadDrawer from '../../src/components/crm/CrmLeadDrawer';
import HumanLeadManager from '../../src/components/crm/HumanLeadManager';
import LeadCourse from '../../src/components/crm/LeadCourse';
import { SkeletonRow } from '../../src/components/Skeleton';
import EmptyState from '../../src/components/EmptyState';
import { colors } from '../../src/theme';
import { leadsErrorKind, LeadsErrorKind } from '../../src/lib/crmLeadsError';

const STATUS_PILLS = ['All', 'HOT', 'WARM', 'COLD', 'CREATED'];
const STATUS_C: Record<string, { bg: string; text: string; dot: string }> = {
  HOT:     { bg: '#FEE2E2', text: '#B91C1C', dot: '#EF4444' },
  WARM:    { bg: '#FEF3C7', text: '#B45309', dot: '#F59E0B' },
  COLD:    { bg: '#DBEAFE', text: '#1D4ED8', dot: '#3B82F6' },
  CREATED: { bg: '#F5F5F4', text: '#57534E', dot: '#A8A29E' },
};

export default function CrmLeadsScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width: winW } = useWindowDimensions();
  const [mode, setMode] = useState<'ai' | 'human' | 'course'>('human');

  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Previously `catch { setLeads([]) }` — an offline/5xx or NOT_LINKED failure
  // rendered "No leads found", indistinguishable from a real empty result and
  // with no retry. loadError drives an explicit error state instead.
  const [loadError, setLoadError] = useState<LeadsErrorKind | null>(null);

  // Only the newest request may write state. Previously responses applied in
  // arrival order, so a slow page-2 / old-search response could land after a
  // newer one and replace the list with stale rows.
  const reqSeqRef = useRef(0);
  const pageRef = useRef(page);
  pageRef.current = page;

  const fetchLeads = useCallback(async (pg: number, q: string, status: string) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const params: any = { page: pg, limit: 20 };
      if (q) params.search = q;
      if (status !== 'All') params.status = status;
      const res = await crmBridgeApi.getLeads(params);
      if (seq !== reqSeqRef.current) return;
      setLeads(res.leads || []);
      setTotalPages(res.pages || 1);
      setLoadError(null);
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      setLeads([]); setLoadError(leadsErrorKind(e));
    }
    finally { if (seq === reqSeqRef.current) setLoading(false); }
  }, []);

  useEffect(() => {
    if (mode === 'ai') fetchLeads(page, search, statusFilter);
  }, [page, statusFilter, mode]);

  // A pending debounce used to fire after the screen unmounted.
  useEffect(() => () => { if (searchTimeout.current) clearTimeout(searchTimeout.current); }, []);

  const handleSearch = (t: string) => {
    // Previously setPage(1) ran on every keystroke: from page 2 that fired the
    // page effect immediately (with the half-typed term) and then the debounce
    // fetched again — two requests per search. Now only the debounce acts: it
    // resets the page (the effect then fetches with the final term) or, when
    // already on page 1, fetches directly.
    setSearch(t);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      if (pageRef.current !== 1) setPage(1);
      else fetchLeads(1, t, statusFilter);
    }, 400);
  };

  const modes: { key: 'ai' | 'human' | 'course'; label: string; Icon: typeof Monitor }[] = [
    { key: 'human', label: 'Human Lead Qualification', Icon: Users },
    // Label text only — the key stays 'ai' so routing/logic is unchanged. The
    // user asked the displayed string to read "AI Lead Qualification" (was
    // "Lead Matching"), pairing it with "Human Lead Qualification".
    { key: 'ai', label: 'AI Lead Qualification', Icon: Monitor },
  ];

  return (
    <View style={[s.root, { paddingTop: embedded ? 0 : insets.top }]}>
      {/* Soft decorative wave behind the list (reference). Decorative only. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <BottomWave width={winW} />
      </View>
      {/* Header — hidden when embedded inside the Overview tabs */}
      {!embedded && (
        <View style={s.header}>
          <Pressable onPress={() => router.back()} hitSlop={8} style={s.backBtn}>
            <ChevronLeft size={24} color={colors.ink} />
          </Pressable>
          <View>
            <Text style={s.title}>CRM Pipeline</Text>
            <Text style={s.sub}>Lead intelligence</Text>
          </View>
        </View>
      )}

      {/* Mode toggle */}
      <View style={s.modeBar}>
        {modes.map(({ key, label, Icon }) => {
          const active = mode === key;
          return (
            <Pressable key={key} onPress={() => setMode(key)} style={[s.modeBtn, active && s.modeBtnActive]}>
              <Icon size={15} color={active ? colors.brand : colors.muted2} />
              <Text style={[s.modeText, active && s.modeTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {mode === 'ai' && (
        <View style={{ flex: 1 }}>
          {/* Search */}
          <View style={s.searchWrap}>
            <View style={s.searchRow}>
              <Search size={15} color={colors.muted} />
              <TextInput value={search} onChangeText={handleSearch} placeholder="Search name, phone..."
                placeholderTextColor={colors.muted} style={s.searchInput} />
            </View>
          </View>

          {/* Status pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            nestedScrollEnabled
            style={s.pillsScroll}
            contentContainerStyle={s.pillsContent}
          >
            {STATUS_PILLS.map(sp => (
              <Pressable
                key={sp}
                // Previously this called fetchLeads directly AND changed
                // statusFilter/page, which the [page, statusFilter, mode] effect
                // also fetches on, so one tap fired two identical
                // /crm-bridge/leads requests. Now the effect owns the fetch;
                // only a re-tap of the already-active pill on page 1 (no state
                // change, so no effect) fetches here, keeping tap-to-refresh.
                onPress={() => {
                  const same = sp === statusFilter && page === 1;
                  setStatusFilter(sp); setPage(1);
                  if (same) fetchLeads(1, search, sp);
                }}
                style={[s.pill, statusFilter === sp && s.pillActive]}
              >
                {sp !== 'All' && <View style={[s.pillDot, { backgroundColor: STATUS_C[sp]?.dot }]} />}
                <Text style={[s.pillText, statusFilter === sp && s.pillTextActive]}>{sp}</Text>
              </Pressable>
            ))}
          </ScrollView>

          {/* Leads */}
          {loading ? (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
              {[0,1,2,3,4].map(i => <SkeletonRow key={i} />)}
            </ScrollView>
          ) : (
            <FlatList
              data={leads}
              keyExtractor={l => l.id}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
              ListEmptyComponent={
                loadError === 'not_linked' ? (
                  // No Retry: retrying cannot succeed until the account is linked.
                  <EmptyState icon={<Monitor size={28} color={colors.muted} />} title="CRM account not linked" subtitle="Link your CRM account to see leads here." />
                ) : loadError === 'generic' ? (
                  <EmptyState
                    icon={<Monitor size={28} color={colors.muted} />}
                    title="Couldn't load leads"
                    subtitle="Check your connection and try again."
                    actionLabel="Retry"
                    onAction={() => fetchLeads(page, search, statusFilter)}
                  />
                ) : (
                  <EmptyState icon={<Monitor size={28} color={colors.muted} />} title="No leads found" subtitle="Try adjusting search or filter." />
                )
              }
              ListFooterComponent={totalPages > 1 ? (
                <View style={s.pagination}>
                  <Pressable disabled={page <= 1} onPress={() => setPage(p => p - 1)} style={[s.pageBtn, page <= 1 && { opacity: 0.3 }]}>
                    <ChevronLeft size={16} color={colors.brand} />
                  </Pressable>
                  <Text style={s.pageText}>Page {page} of {totalPages}</Text>
                  <Pressable disabled={page >= totalPages} onPress={() => setPage(p => p + 1)} style={[s.pageBtn, page >= totalPages && { opacity: 0.3 }]}>
                    <ChevronRight size={16} color={colors.brand} />
                  </Pressable>
                </View>
              ) : null}
              renderItem={({ item: lead }) => {
                const sc = STATUS_C[lead.status] || STATUS_C.CREATED;
                const pct = Math.min(100, lead.score);
                const col = pct >= 70 ? colors.green : pct >= 40 ? colors.amber : colors.red;
                return (
                  <Pressable onPress={() => setSelectedLeadId(lead.id)} style={s.leadCard}>
                    <View style={s.avatar}><Text style={s.avatarText}>{(lead.first_name || '?').charAt(0).toUpperCase()}</Text></View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.leadName} numberOfLines={1}>{lead.first_name} {lead.last_name || ''}</Text>
                      <Text style={s.leadMeta} numberOfLines={1}>{lead.source || 'Unknown'}</Text>
                      <View style={s.scoreTrack}><View style={[s.scoreFill, { width: `${pct}%` as any, backgroundColor: col }]} /></View>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 5 }}>
                      <View style={[s.statusBadge, { backgroundColor: sc.bg }]}>
                        <View style={[s.statusDot, { backgroundColor: sc.dot }]} />
                        <Text style={[s.statusText, { color: sc.text }]}>{lead.status}</Text>
                      </View>
                      <Text style={[s.scoreNum, { color: col }]}>{lead.score}pts</Text>
                    </View>
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      )}

      {mode === 'human' && (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }}><HumanLeadManager onNavigateToLearn={() => setMode('course')} /></ScrollView>
      )}
      {mode === 'course' && (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }}><LeadCourse /></ScrollView>
      )}

      <CrmLeadDrawer leadId={selectedLeadId} onClose={() => setSelectedLeadId(null)} />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFF9F2' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: 'rgba(255,251,245,0.92)', borderBottomWidth: 1, borderBottomColor: '#F0E3D0' },
  backBtn: { padding: 2 },
  title: { fontSize: 18, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 11, color: colors.muted, marginTop: 1 },
  modeBar: { flexDirection: 'row', backgroundColor: 'rgba(255,251,245,0.92)', borderBottomWidth: 1, borderBottomColor: '#F0E3D0' },
  modeBtn: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 11, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  modeBtnActive: { borderBottomColor: colors.brand },
  modeText: { fontSize: 13, fontWeight: '600', color: colors.muted2 },
  modeTextActive: { color: colors.brand, fontWeight: '700' },
  searchWrap: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFFDF9', borderWidth: 1, borderColor: '#F0E3D0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  searchInput: { flex: 1, fontSize: 13, color: colors.ink },
  pillsScroll: { flexGrow: 0, flexShrink: 0 },
  pillsContent: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: '#FFFDF9', borderWidth: 1, borderColor: '#F0E3D0' },
  pillActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '700', color: colors.muted2 },
  pillTextActive: { color: '#fff' },
  leadCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFDF9', borderRadius: 14, borderWidth: 1, borderColor: '#F3E8D8', padding: 12 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  leadName: { fontSize: 13, fontWeight: '700', color: colors.ink },
  leadMeta: { fontSize: 10, color: colors.muted2, marginTop: 2 },
  scoreTrack: { height: 3, borderRadius: 2, backgroundColor: colors.line, marginTop: 5, overflow: 'hidden' },
  scoreFill: { height: '100%', borderRadius: 2 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  statusDot: { width: 5, height: 5, borderRadius: 3 },
  statusText: { fontSize: 9, fontWeight: '700' },
  scoreNum: { fontSize: 10, fontWeight: '700' },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 14 },
  pageBtn: { padding: 9, borderRadius: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  pageText: { fontSize: 12, fontWeight: '600', color: colors.ink },
});
