// "Schedule site visit" from inside a project group. The user picks one of their
// own leads (the server lists only leads they can access), a date and a time. Saving
// writes the visit date on the lead (the lead owns the schedule) and then creates the
// SiteVisit for THIS room's project, which makes the server post the `scheduled`
// card into the group. The card shows only if the user is a member of this project
// room; they are never auto-added, and the toast says so when no card was posted.
// Palette: white card on a neutral border, brand accents (plain StyleSheet).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, Pressable, StyleSheet, Modal, ActivityIndicator, ScrollView, TextInput,
} from 'react-native';
import { Calendar, Check, X } from '../../icons';
import { humanLeadsApi, siteVisitsApi, type HumanLead } from '../../lib/api';
import { colors, radius } from '../../theme';
import { useToast } from '../Toast';
import { firstNameOnly, scheduleOutcomeNotice, validateVisitSchedule } from '../../lib/groupChat/siteVisitCard';

export default function ScheduleSiteVisitSheet({ visible, projectId, projectName, onClose }: {
  visible: boolean;
  projectId?: string | null;
  projectName?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [leads, setLeads] = useState<HumanLead[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [leadId, setLeadId] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setLeads(await humanLeadsApi.list());
    } catch (e: any) {
      setLoadError(e?.message || 'Leads load nahi hue');
    } finally {
      setLoading(false);
    }
  }, []);

  // Fresh list and a clean form on every open.
  useEffect(() => {
    if (!visible) return;
    setSearch(''); setLeadId(null); setDate(''); setTime('');
    load();
  }, [visible, load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (q ? leads.filter((l) => `${l.name} ${l.phone}`.toLowerCase().includes(q)) : leads).slice(0, 40);
  }, [leads, search]);

  const formError = leadId ? validateVisitSchedule(date, time) : 'Pehle ek lead chuno';

  const save = async () => {
    if (saving || !projectId || formError || !leadId) { if (formError) toast.show(formError, 'error'); return; }
    setSaving(true);
    try {
      await humanLeadsApi.update(leadId, { siteVisitDate: date.trim(), siteVisitTime: time.trim() });
      const res = await siteVisitsApi.create({ leadId, projectId });
      const notice = scheduleOutcomeNotice(res);
      toast.show(notice.text, notice.type);
      onClose();
    } catch (e: any) {
      // 403 = no access to that lead; 400 = project has no map location. The server's
      // own message is the useful one.
      toast.show(e?.message || 'Visit schedule nahi hua', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.overlay} onPress={onClose}>
        <Pressable style={st.sheet} onPress={() => {}}>
          <View style={st.header}>
            <View style={st.titleRow}>
              <Calendar size={18} color={colors.brand} />
              <Text style={st.title} numberOfLines={1}>Schedule site visit</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close"><X size={20} color={colors.ink} /></Pressable>
          </View>
          {projectName ? <Text style={st.sub} numberOfLines={1}>{projectName}</Text> : null}

          <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
            <Text style={st.label}>Lead</Text>
            <TextInput
              style={st.input}
              value={search}
              onChangeText={setSearch}
              placeholder="Search lead by name or phone"
              placeholderTextColor={colors.muted}
            />
            {loading ? (
              <ActivityIndicator color={colors.brand} style={{ marginVertical: 16 }} />
            ) : loadError ? (
              <View style={st.errorBox}>
                <Text style={st.errorText}>{loadError}</Text>
                <Pressable style={[st.btn, st.btnOutline]} onPress={load}><Text style={st.btnOutlineText}>Retry</Text></Pressable>
              </View>
            ) : shown.length === 0 ? (
              <Text style={st.empty}>Koi lead nahi mili. Pehle CRM me lead add karo.</Text>
            ) : (
              <View style={st.leadList}>
                {shown.map((l) => {
                  const on = l.id === leadId;
                  return (
                    <Pressable key={l.id} onPress={() => setLeadId(l.id)} style={[st.leadRow, on && st.leadRowOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                      <View style={{ flex: 1 }}>
                        <Text style={st.leadName} numberOfLines={1}>{l.name}</Text>
                        <Text style={st.leadMeta} numberOfLines={1}>{[l.project, l.stage].filter(Boolean).join(' · ')}</Text>
                      </View>
                      {on ? <Check size={16} color={colors.brand} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            {leadId ? (
              <Text style={st.note}>
                Group me sirf client ka first name ({firstNameOf(leads, leadId)}) dikhega.
              </Text>
            ) : null}

            <Text style={st.label}>Visit date</Text>
            <TextInput style={st.input} value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.muted} autoCapitalize="none" />
            <Text style={st.label}>Visit time</Text>
            <TextInput style={st.input} value={time} onChangeText={setTime} placeholder="e.g. 11:00 AM" placeholderTextColor={colors.muted} />

            <View style={st.actions}>
              <Pressable
                style={[st.btn, st.btnPrimary, (saving || !!formError || !projectId) && { opacity: 0.5 }]}
                disabled={saving || !!formError || !projectId}
                onPress={save}
                accessibilityRole="button"
              >
                {saving ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={st.btnPrimaryText}>Schedule</Text>}
              </Pressable>
              <Pressable style={[st.btn, st.btnOutline]} onPress={onClose} accessibilityRole="button">
                <Text style={st.btnOutlineText}>Cancel</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function firstNameOf(leads: HumanLead[], id: string): string {
  return firstNameOnly(leads.find((l) => l.id === id)?.name);
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, maxHeight: '90%', paddingBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  sub: { paddingHorizontal: 18, fontSize: 12, color: colors.muted2, marginBottom: 4 },
  body: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  label: { fontSize: 11.5, fontWeight: '700', color: colors.muted2, marginTop: 6 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  leadList: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, overflow: 'hidden' },
  leadRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white },
  leadRowOn: { backgroundColor: colors.brandTint },
  leadName: { fontSize: 13, fontWeight: '700', color: colors.ink },
  leadMeta: { fontSize: 11, color: colors.muted2 },
  empty: { fontSize: 12.5, color: colors.muted2, paddingVertical: 12 },
  note: { fontSize: 11.5, color: colors.muted2 },
  errorBox: { alignItems: 'center', gap: 10, marginVertical: 12 },
  errorText: { fontSize: 13, color: colors.redText, textAlign: 'center' },
  actions: { gap: 10, marginTop: 10 },
  btn: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingVertical: 12, paddingHorizontal: 18 },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  btnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnOutlineText: { color: colors.brand, fontWeight: '800', fontSize: 14 },
});
