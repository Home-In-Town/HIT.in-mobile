// "Documentation" sheet for builder and property groups. Every member can open and
// download the documents; Add / Replace / Delete are shown only when the server says
// `canManage` (platform admin or group admin), so the rule lives in one place (the
// backend) and the UI cannot drift from it.
// Palette: white card on a neutral border, brand accents (plain StyleSheet).
import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, Pressable, StyleSheet, Modal, ActivityIndicator, ScrollView, Alert,
} from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { FileText, Plus, Trash2, Upload, X } from '../../icons';
import { groupDocsApi, type GroupDocument } from '../../lib/api';
import { colors, radius } from '../../theme';
import { useToast } from '../Toast';
import {
  GROUP_DOCUMENT_MIME_TYPES, formatFileSize, isAllowedDocumentMime, safeDocumentFileName,
} from '../../lib/groupChat/documents';

export default function GroupDocumentsSheet({ visible, roomId, roomName, onClose }: {
  visible: boolean;
  roomId?: string | null;
  roomName?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [docs, setDocs] = useState<GroupDocument[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  // One flag for every write/download so a second tap cannot start a parallel upload.
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!roomId) return;
    setLoading(true);
    setLoadError('');
    try {
      const res = await groupDocsApi.list(roomId);
      setDocs(res.documents || []);
      setCanManage(!!res.canManage);
    } catch (e: any) {
      setLoadError(e?.message || 'Documents load nahi hue');
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  // Fresh list on every open; the list changes while the sheet is closed.
  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  // Returns the picked file, or null when cancelled / unsupported (toast already shown).
  const pickFile = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      type: GROUP_DOCUMENT_MIME_TYPES,
      copyToCacheDirectory: true,
    });
    if (res.canceled || !res.assets?.[0]) return null;
    const a = res.assets[0];
    const mimeType = a.mimeType || '';
    if (!isAllowedDocumentMime(mimeType)) {
      toast.show('Ye file type supported nahi hai', 'error');
      return null;
    }
    return { uri: a.uri, name: safeDocumentFileName(a.name, mimeType), mimeType };
  };

  const add = async () => {
    if (busy || !roomId) return;
    setBusy(true);
    try {
      const f = await pickFile();
      if (!f) return;
      await groupDocsApi.upload({ roomId, ...f });
      toast.show('Document add ho gaya', 'success');
      await load();
    } catch (e: any) {
      toast.show(e?.message || 'Upload nahi hua', 'error');
    } finally {
      setBusy(false);
    }
  };

  const replace = async (d: GroupDocument) => {
    if (busy || !roomId) return;
    setBusy(true);
    try {
      const f = await pickFile();
      if (!f) return;
      await groupDocsApi.replace({ roomId, docId: d.id, ...f });
      toast.show('Document replace ho gaya', 'success');
      await load();
    } catch (e: any) {
      toast.show(e?.message || 'Replace nahi hua', 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = (d: GroupDocument) => {
    if (busy || !roomId) return;
    Alert.alert('Delete document?', `"${d.name}" sabhi members ke liye hat jayega.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await groupDocsApi.remove(roomId, d.id);
            setDocs((prev) => prev.filter((x) => x.id !== d.id));
            toast.show('Document delete ho gaya', 'success');
          } catch (e: any) {
            toast.show(e?.message || 'Delete nahi hua', 'error');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  // Same download-then-share route as the brochure PDF (handleDownloadPdf).
  const open = async (d: GroupDocument) => {
    if (busy) return;
    setBusy(true);
    try {
      const target = `${FileSystem.cacheDirectory}${safeDocumentFileName(d.name, d.mimeType)}`;
      const result = await FileSystem.downloadAsync(d.url, target);
      if (result.status !== 200) throw new Error('Download nahi hua');
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, { mimeType: d.mimeType, dialogTitle: d.name });
      } else {
        toast.show('Is device par file share/open nahi ho sakti', 'error');
      }
    } catch (e: any) {
      toast.show(e?.message || 'Download nahi hua', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.overlay} onPress={onClose}>
        <Pressable style={st.sheet} onPress={() => {}}>
          <View style={st.header}>
            <View style={st.titleRow}>
              <FileText size={18} color={colors.brand} />
              <Text style={st.title} numberOfLines={1}>Documentation</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close"><X size={20} color={colors.ink} /></Pressable>
          </View>
          {roomName ? <Text style={st.sub} numberOfLines={1}>{roomName}</Text> : null}

          <ScrollView contentContainerStyle={st.body}>
            {canManage ? (
              <Pressable
                style={[st.btn, st.btnPrimary, busy && { opacity: 0.5 }]}
                disabled={busy}
                onPress={add}
                accessibilityRole="button"
              >
                {busy ? <ActivityIndicator size="small" color={colors.white} /> : (
                  <View style={st.btnRow}><Plus size={16} color={colors.white} /><Text style={st.btnPrimaryText}>Add document</Text></View>
                )}
              </Pressable>
            ) : null}

            {loading ? (
              <ActivityIndicator color={colors.brand} style={{ marginVertical: 20 }} />
            ) : loadError ? (
              <View style={st.errorBox}>
                <Text style={st.errorText}>{loadError}</Text>
                <Pressable style={[st.btn, st.btnOutline]} onPress={load}><Text style={st.btnOutlineText}>Retry</Text></Pressable>
              </View>
            ) : docs.length === 0 ? (
              <Text style={st.empty}>No documents yet</Text>
            ) : (
              docs.map((d) => (
                <View key={d.id} style={st.card}>
                  <Pressable style={st.cardMain} onPress={() => open(d)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Open ${d.name}`}>
                    <View style={st.iconBox}><FileText size={18} color={colors.brand} /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={st.docName} numberOfLines={2}>{d.name}</Text>
                      <Text style={st.docMeta} numberOfLines={1}>
                        {[formatFileSize(d.size), d.createdAt ? new Date(d.createdAt).toLocaleDateString() : ''].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  </Pressable>
                  {canManage ? (
                    <View style={st.rowActions}>
                      <Pressable style={[st.smallBtn, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => replace(d)} accessibilityRole="button">
                        <Upload size={14} color={colors.brand} /><Text style={st.smallBtnText}>Replace</Text>
                      </Pressable>
                      <Pressable style={[st.smallBtn, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => remove(d)} accessibilityRole="button">
                        <Trash2 size={14} color={colors.redText} /><Text style={[st.smallBtnText, { color: colors.redText }]}>Delete</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>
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
  body: { paddingHorizontal: 16, paddingBottom: 8, gap: 10 },
  empty: { fontSize: 13, color: colors.muted2, textAlign: 'center', paddingVertical: 24 },
  errorBox: { alignItems: 'center', gap: 10, marginVertical: 12 },
  errorText: { fontSize: 13, color: colors.redText, textAlign: 'center' },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.white, overflow: 'hidden' },
  cardMain: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  iconBox: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  docName: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  docMeta: { fontSize: 11.5, color: colors.muted2, marginTop: 2 },
  rowActions: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingVertical: 7, paddingHorizontal: 12 },
  smallBtnText: { fontSize: 12.5, fontWeight: '700', color: colors.brand },
  btn: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingVertical: 12, paddingHorizontal: 18 },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btnPrimary: { backgroundColor: colors.brand },
  btnPrimaryText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  btnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnOutlineText: { color: colors.brand, fontWeight: '800', fontSize: 14 },
});
