// UGC moderation: admin Reports queue (design §9.8).
//
// New: reports did not exist, so admins had nothing to review. The sidebar
// shows this entry to admins only, but that is presentation — every call here
// goes through protect + restrictTo('admin') on the server, which is the real
// boundary. The routes are not on today's production backend, so a 404
// "Route not found" shows a "server update ke baad" state instead of an error.
//
// ONE Modal (the detail bottom sheet), body driven by `selected` plus
// adminDetailReducer: the confirm panel and the result line are swapped in
// INSIDE the sheet. No Alert while it is open (an Alert under a visible RN
// Modal sits behind it) and no second Modal. The toast is a second channel
// only — it is drawn under the sheet.
//
// Edge-to-edge (targetSdk 36): KAV is the direct child of <Modal>, the sheet
// pads 28 + insets.bottom, maxHeight 88% with a { flexShrink: 1 } scroller.
import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, RefreshControl,
  Modal, KeyboardAvoidingView, Platform, ScrollView, TextInput, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Flag, X } from '../../src/icons';
import { useAuth } from '../../src/lib/authContext';
import { useToast } from '../../src/components/Toast';
import MenuButton from '../../src/components/MenuButton';
import { colors } from '../../src/theme';
import { adminReportsApi } from '../../src/lib/moderationApi';
import {
  isAdminRole, STATUS_CHIPS, adminReportsQuery, hasMorePages, ADMIN_PAGE_LIMIT, adminActionsFor,
  adminDetailReducer, initialAdminDetailState, ADMIN_ACTION_LABELS, ADMIN_CONFIRM_TEXT, isDestructiveAction,
  adminSuccessMessage, adminActionErrorMessage, isEndpointMissing, reasonLabel, TARGET_TYPE_LABELS,
  relativeTime, snapshotPreview, ReportDTO, ReportStatus, LiveTarget, REPORT_NOTE_MAX,
} from '../../src/lib/moderation';
import { isSafeHttpUrl } from '../../src/lib/safeUrl';

export default function AdminReportsScreen() {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = isAdminRole(user?.role);

  const [status, setStatus] = useState<ReportStatus>('open');
  const [reports, setReports] = useState<ReportDTO[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<{ message: string; missing: boolean } | null>(null);

  const [selected, setSelected] = useState<ReportDTO | null>(null);
  const [liveTarget, setLiveTarget] = useState<LiveTarget | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [adminNote, setAdminNote] = useState('');
  // One hook, above the non-admin early return (hook order never changes).
  const [detail, dispatch] = useReducer(adminDetailReducer, initialAdminDetailState);

  // Drops a list response for a chip the admin has since left.
  const statusRef = useRef(status);
  statusRef.current = status;

  const load = useCallback(async (forStatus: ReportStatus, nextPage: number) => {
    try {
      const res = await adminReportsApi.list(adminReportsQuery(forStatus, nextPage, ADMIN_PAGE_LIMIT));
      if (statusRef.current !== forStatus) return;
      setReports(prev => (nextPage === 1 ? res.reports : [...prev, ...res.reports.filter(r => !prev.some(p => p.id === r.id))]));
      setPage(nextPage);
      setTotal(res.total);
      setListError(null);
    } catch (e) {
      if (statusRef.current !== forStatus) return;
      if (nextPage === 1) {
        setListError({ message: adminActionErrorMessage(e), missing: isEndpointMissing(e) });
      } else {
        toast.error(adminActionErrorMessage(e));
      }
    } finally {
      if (statusRef.current === forStatus) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [toast]);

  useEffect(() => {
    if (!isAdmin) return;
    setLoading(true);
    setReports([]);
    load(status, 1);
  }, [isAdmin, status, load]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await adminReportsApi.get(id);
      setSelected(cur => (cur && cur.id === id ? res.report : cur));
      setLiveTarget(res.liveTarget);
    } catch (e) {
      setDetailError(adminActionErrorMessage(e));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openDetail = (r: ReportDTO) => {
    setSelected(r);
    setLiveTarget(null);
    setAdminNote('');
    dispatch({ type: 'reset' });
    loadDetail(r.id);
  };

  const closeDetail = () => {
    if (detail.step === 'sending') return;
    setSelected(null);
    dispatch({ type: 'reset' });
  };

  // Writes the server's answer for one report into the list. A report that is
  // no longer open drops off the Open chip.
  const applyReport = (r: ReportDTO) => {
    if (status === 'open' && r.status !== 'open') {
      if (reports.some(p => p.id === r.id)) setTotal(t => Math.max(0, t - 1));
      setReports(prev => prev.filter(p => p.id !== r.id));
      return;
    }
    setReports(prev => prev.map(p => (p.id === r.id ? r : p)));
  };

  const runAction = async () => {
    const action = detail.pending;
    const target = selected;
    if (!action || !target || detail.step !== 'confirm') return;
    dispatch({ type: 'confirm' });
    try {
      const res = await adminReportsApi.act(target.id, action, adminNote);
      const msg = adminSuccessMessage(action, res.cascaded);
      setSelected(res.report);
      applyReport(res.report);
      dispatch({ type: 'succeeded', message: msg });
      toast.success(msg);
    } catch (e) {
      const msg = adminActionErrorMessage(e);
      dispatch({ type: 'failed', message: msg });
      toast.error(msg);
      // 409 ALREADY_REVIEWED carries the current report; otherwise refetch so
      // the buttons reflect the real state.
      const data = (e && typeof e === 'object' && 'data' in e) ? (e as { data?: { report?: ReportDTO } }).data : undefined;
      if (data?.report && data.report.id === target.id) {
        setSelected(data.report);
        applyReport(data.report);
      } else {
        loadDetail(target.id);
      }
    }
  };

  if (!isAdmin) {
    return (
      <View style={[s.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={s.header}>
          <MenuButton />
          <Text style={s.title}>Reports</Text>
        </View>
        <View style={s.center}><Text style={s.emptyText}>Sirf admins ke liye</Text></View>
      </View>
    );
  }

  const actions = adminActionsFor(selected, liveTarget, user?.id);
  const sending = detail.step === 'sending';
  const mediaUrls = (selected?.contentSnapshot?.mediaUrls || []).filter(isSafeHttpUrl).slice(0, 10);

  const renderRow = ({ item: r }: { item: ReportDTO }) => {
    const preview = snapshotPreview(r);
    return (
      <Pressable
        onPress={() => openDetail(r)}
        style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }]}
        accessibilityRole="button"
        accessibilityLabel={`${reasonLabel(r.reason)} report on ${TARGET_TYPE_LABELS[r.targetType] || r.targetType}`}
      >
        <View style={s.cardTop}>
          <View style={s.reasonPill}><Text style={s.reasonText}>{reasonLabel(r.reason)}</Text></View>
          <Text style={s.typeText}>{TARGET_TYPE_LABELS[r.targetType] || r.targetType}</Text>
          <Text style={s.time}>{relativeTime(r.createdAt)}</Text>
        </View>
        <Text style={s.reporter} numberOfLines={1}>by {r.reporter?.name || 'Unknown'}{r.targetUser ? ` · about ${r.targetUser.name || 'user'}` : ''}</Text>
        {preview ? <Text style={s.preview} numberOfLines={2}>{preview}</Text> : null}
      </Pressable>
    );
  };

  return (
    <View style={[s.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={s.header}>
        <MenuButton />
        <View>
          <Text style={s.title}>Reports</Text>
          <Text style={s.sub}>{total} {status}</Text>
        </View>
      </View>

      <View style={s.chipRow}>
        {STATUS_CHIPS.map(c => (
          <Pressable
            key={c.key}
            onPress={() => setStatus(c.key)}
            style={[s.pill, status === c.key && s.pillActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: status === c.key }}
          >
            <Text style={[s.pillText, status === c.key && s.pillTextActive]}>{c.label}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <View style={s.center}><ActivityIndicator color={colors.brand} size="large" /></View>
      ) : listError ? (
        <View style={s.center}>
          <Text style={s.emptyText} accessibilityRole="alert">
            {listError.missing ? 'Reports server update ke baad dikhenge' : listError.message}
          </Text>
          {!listError.missing && (
            <Pressable style={s.retryBtn} onPress={() => { setLoading(true); load(status, 1); }} accessibilityRole="button">
              <Text style={s.retryText}>Retry</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <FlatList
          data={reports}
          keyExtractor={r => r.id}
          renderItem={renderRow}
          contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 32, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(status, 1); }} tintColor={colors.brand} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (loadingMore || refreshing || !hasMorePages(page, ADMIN_PAGE_LIMIT, total)) return;
            setLoadingMore(true);
            load(status, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.brand} style={{ marginVertical: 12 }} /> : null}
          ListEmptyComponent={
            <View style={s.empty}>
              <Flag size={30} color={colors.muted} />
              <Text style={s.emptyText}>Koi {status} report nahi hai</Text>
            </View>
          }
        />
      )}

      <Modal visible={!!selected} transparent animationType="slide" onRequestClose={closeDetail}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
          <Pressable style={s.overlay} onPress={closeDetail} accessibilityLabel="Close">
            <Pressable style={[s.sheet, { paddingBottom: 28 + insets.bottom }]} onPress={() => {}}>
              <View style={s.sheetHead}>
                <Text style={s.sheetTitle} numberOfLines={1} accessibilityRole="header">
                  {selected ? `${reasonLabel(selected.reason)} · ${TARGET_TYPE_LABELS[selected.targetType] || selected.targetType}` : 'Report'}
                </Text>
                <Pressable onPress={closeDetail} disabled={sending} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
                  <X size={20} color={colors.ink} />
                </Pressable>
              </View>

              <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
                {selected && (
                  <View style={{ gap: 8 }}>
                    <Text style={s.metaLine}>Status: <Text style={s.metaStrong}>{selected.status}</Text>{selected.actionTaken ? ` · ${ADMIN_ACTION_LABELS[selected.actionTaken]}` : ''}</Text>
                    <Text style={s.metaLine}>Reporter: <Text style={s.metaStrong}>{selected.reporter?.name || 'Unknown'}</Text> · {relativeTime(selected.createdAt)}</Text>
                    {selected.targetUser && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={s.metaLine}>Target: <Text style={s.metaStrong}>{selected.targetUser.name || 'User'}</Text>{selected.targetUser.role ? ` · ${selected.targetUser.role}` : ''}</Text>
                        {selected.targetUser.isActive === false && (
                          <View style={s.inactivePill}><Text style={s.inactiveText}>Inactive</Text></View>
                        )}
                      </View>
                    )}
                    {liveTarget?.roomName ? <Text style={s.metaLine}>Group: <Text style={s.metaStrong}>{liveTarget.roomName}</Text></Text> : null}
                    {selected.note ? <Text style={s.noteBox}>“{selected.note}”</Text> : null}
                    {selected.contentSnapshot?.title ? <Text style={s.snapTitle}>{selected.contentSnapshot.title}</Text> : null}
                    {selected.contentSnapshot?.text ? <Text style={s.snapText}>{selected.contentSnapshot.text}</Text> : null}
                    {mediaUrls.length > 0 && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {mediaUrls.map(u => (
                          <Image key={u} source={{ uri: u }} style={s.thumb} resizeMode="cover" accessibilityIgnoresInvertColors />
                        ))}
                      </ScrollView>
                    )}
                    {detailLoading ? <ActivityIndicator color={colors.brand} /> : null}
                    {detailError ? (
                      <Text style={s.errorLine} accessibilityLiveRegion="polite" accessibilityRole="alert">{detailError}</Text>
                    ) : null}

                    {detail.status && (
                      <Text
                        style={[s.statusLine, { color: detail.status.kind === 'success' ? colors.greenText : colors.redText }]}
                        accessibilityLiveRegion="polite"
                        accessibilityRole="alert"
                      >
                        {detail.status.message}
                      </Text>
                    )}

                    {(detail.step === 'confirm' || detail.step === 'sending') && detail.pending ? (
                      <View style={s.confirmBox}>
                        <Text style={s.confirmText}>{ADMIN_CONFIRM_TEXT[detail.pending]}</Text>
                        <View style={s.btnRow}>
                          <Pressable onPress={() => dispatch({ type: 'cancel' })} disabled={sending} style={[s.btn, s.btnGhost]} accessibilityRole="button">
                            <Text style={s.btnGhostText}>Cancel</Text>
                          </Pressable>
                          <Pressable
                            onPress={runAction}
                            disabled={sending}
                            style={[s.btn, isDestructiveAction(detail.pending) ? s.btnDanger : s.btnBrand, sending && { opacity: 0.6 }]}
                            accessibilityRole="button"
                            accessibilityLabel={`Confirm ${ADMIN_ACTION_LABELS[detail.pending]}`}
                            accessibilityState={{ disabled: sending, busy: sending }}
                          >
                            {sending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>{ADMIN_ACTION_LABELS[detail.pending]}</Text>}
                          </Pressable>
                        </View>
                      </View>
                    ) : actions.length > 0 ? (
                      <View style={{ gap: 8, marginTop: 4 }}>
                        <TextInput
                          value={adminNote}
                          onChangeText={setAdminNote}
                          placeholder="Admin note (optional)"
                          placeholderTextColor={colors.muted}
                          maxLength={REPORT_NOTE_MAX}
                          multiline
                          style={s.noteInput}
                          accessibilityLabel="Admin note (optional)"
                        />
                        {actions.map(a => (
                          <Pressable
                            key={a}
                            onPress={() => dispatch({ type: 'ask', action: a })}
                            style={[s.actionBtn, isDestructiveAction(a) ? s.actionDanger : s.actionPlain]}
                            accessibilityRole="button"
                          >
                            <Text style={[s.actionText, { color: isDestructiveAction(a) ? colors.redText : colors.ink }]}>{ADMIN_ACTION_LABELS[a]}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                )}
              </ScrollView>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 21, fontWeight: 'bold', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  chipRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  pill: { paddingHorizontal: 14, paddingVertical: 8, minHeight: 36, justifyContent: 'center', borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  pillActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  pillText: { fontSize: 12, fontWeight: '600', color: colors.muted2 },
  pillTextActive: { color: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 12 },
  emptyText: { fontSize: 13.5, color: colors.muted2, textAlign: 'center' },
  retryBtn: { minHeight: 44, paddingHorizontal: 20, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.brand },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  card: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 6 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reasonPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder },
  reasonText: { fontSize: 10.5, fontWeight: '700', color: colors.amberText },
  typeText: { flex: 1, fontSize: 11.5, fontWeight: '700', color: colors.muted2 },
  time: { fontSize: 10.5, color: colors.muted2 },
  reporter: { fontSize: 12, color: colors.ink },
  preview: { fontSize: 12, color: colors.muted2 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 18, paddingTop: 16, maxHeight: '88%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  sheetTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.ink },
  metaLine: { fontSize: 12.5, color: colors.muted2 },
  metaStrong: { fontWeight: '700', color: colors.ink },
  inactivePill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.slateBg, borderWidth: 1, borderColor: colors.slateBorder },
  inactiveText: { fontSize: 10, fontWeight: '700', color: colors.slateText },
  noteBox: { fontSize: 12.5, color: colors.ink, fontStyle: 'italic' },
  snapTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  snapText: { fontSize: 13, color: colors.ink, backgroundColor: colors.cream, borderRadius: 10, padding: 10 },
  thumb: { width: 96, height: 96, borderRadius: 10, backgroundColor: colors.line },
  errorLine: { fontSize: 12.5, color: colors.redText, fontWeight: '600' },
  statusLine: { fontSize: 13, fontWeight: '700', marginTop: 4 },
  confirmBox: { gap: 10, marginTop: 6, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.cream },
  confirmText: { fontSize: 13, color: colors.ink, lineHeight: 19 },
  btnRow: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  btnBrand: { backgroundColor: colors.brand },
  btnDanger: { backgroundColor: colors.red },
  btnGhost: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  btnText: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  btnGhostText: { color: colors.ink, fontSize: 13.5, fontWeight: '700' },
  noteInput: { minHeight: 56, maxHeight: 120, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, color: colors.ink, backgroundColor: colors.cream, textAlignVertical: 'top' },
  actionBtn: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  actionPlain: { borderColor: colors.line, backgroundColor: colors.white },
  actionDanger: { borderColor: colors.redBorder, backgroundColor: colors.redBg },
  actionText: { fontSize: 13.5, fontWeight: '700' },
});
