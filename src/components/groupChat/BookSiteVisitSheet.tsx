// "Book site visit" from a builder group or a property group. The member picks the property (the builder
// group picks it first, in the list GroupChatEmbedded already shows), then a date and a time. Saving
// asks the server to post a card in the builder group and the property group, notify the people who
// need to know, and wait for a Picker to accept (HIT_Backend services/SiteVisitRequestService.js).
// Previously the Site Visit button only opened the CRM-lead form, so a plain member could not book a
// visit for themselves. That form is still reachable from the link at the bottom (agents, builders,
// admins). Palette: white card on a neutral border, brand accents (plain StyleSheet).
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ActivityIndicator } from 'react-native';
import { Calendar, X } from '../../icons';
import { siteVisitRequestsApi } from '../../lib/api';
import { colors, radius } from '../../theme';
import { useToast } from '../Toast';
import DateField from './DateField';
import TimeField from './TimeField';

export default function BookSiteVisitSheet({ visible, projectId, projectName, onClose, onUseCrmLead }: {
  visible: boolean;
  projectId?: string | null;
  projectName?: string;
  onClose: () => void;
  /** Present only for roles that may schedule a visit for a CRM lead (agent, builder, admin). */
  onUseCrmLead?: () => void;
}) {
  const toast = useToast();
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [saving, setSaving] = useState(false);

  // A clean form on every open.
  useEffect(() => {
    if (visible) { setDate(''); setTime(''); }
  }, [visible]);

  const formError = !date ? 'Pick a visit date' : !time ? 'Pick a visit time' : '';

  const save = async () => {
    if (saving || !projectId) return;
    if (formError) { toast.show(formError, 'error'); return; }
    setSaving(true);
    try {
      const res = await siteVisitRequestsApi.create({ projectId, date, time });
      if (res.duplicate) toast.show('You already booked this visit. A Picker will accept it.', 'info');
      else toast.show('Site visit booked. The group has been notified.', 'success');
      onClose();
    } catch (e: any) {
      // 403 = not a member of this group; 400 = date in the past / builder without a group.
      toast.show(e?.message || 'Could not book the site visit', 'error');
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
              <Text style={st.title} numberOfLines={1}>Book site visit</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close"><X size={20} color={colors.ink} /></Pressable>
          </View>
          {projectName ? <Text style={st.sub} numberOfLines={1}>{projectName}</Text> : null}

          <View style={st.body}>
            <Text style={st.label}>Visit date</Text>
            <DateField value={date} onChange={setDate} />
            <Text style={st.label}>Visit time</Text>
            <TimeField value={time} onChange={setTime} />
            <Text style={st.note}>A Picker will accept your request. The group and the builder are told about it.</Text>

            <View style={st.actions}>
              <Pressable
                style={[st.btn, st.btnPrimary, (saving || !projectId) && { opacity: 0.5 }]}
                disabled={saving || !projectId}
                onPress={save}
                accessibilityRole="button"
              >
                {saving ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={st.btnPrimaryText}>Book visit</Text>}
              </Pressable>
              <Pressable style={[st.btn, st.btnOutline]} onPress={onClose} accessibilityRole="button">
                <Text style={st.btnOutlineText}>Cancel</Text>
              </Pressable>
              {onUseCrmLead ? (
                <Pressable onPress={onUseCrmLead} hitSlop={6} accessibilityRole="button">
                  <Text style={st.link}>Schedule for a CRM lead instead</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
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
  note: { fontSize: 11.5, color: colors.muted2, marginTop: 4 },
  actions: { gap: 10, marginTop: 10, alignItems: 'stretch' },
  btn: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingVertical: 12, paddingHorizontal: 18 },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  btnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnOutlineText: { color: colors.brand, fontWeight: '800', fontSize: 14 },
  link: { color: colors.brand, fontWeight: '700', fontSize: 12.5, textAlign: 'center', paddingVertical: 4 },
});
