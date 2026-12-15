// ImportPanel: pick plan images (gallery / Files), upload them (max 2 in parallel,
// per-row progress / retry / remove) and hand the uploaded keys to Generate.
//
// Previous behaviour: this step opened sales.homeintown.in in the browser. Nothing
// here writes a layout until the user taps `Layout generate karo`.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { ImagePlus, Image as ImageIcon, X } from '../../../icons';
import { colors, radius, spacing } from '../../../theme';
import EditorButton from './EditorButton';
import { uploadPlotmapImage, type UploadHandle } from '../../../lib/plotMapUpload';
import {
  DEFAULT_MAX_SHEETS, PDF_HINT, canGenerate, describeFromError, nextUploadable, validatePick, type PickAsset,
} from '../../../lib/plotMapEditor';

type RowStatus = 'queued' | 'uploading' | 'done' | 'failed';
type Row = {
  id: string;
  uri: string;
  name: string;
  mimeType?: string | null;
  status: RowStatus;
  progress: number;
  key?: string;
  error?: string;
  warning?: string;
  /** Blocked by validatePick: never uploaded, only removable. */
  blocked?: boolean;
};

export type GenerateOutcome = { error?: string; dropKey?: boolean };

type Props = {
  projectId: string;
  maxSheets?: number;
  writeLocked?: boolean;
  /** Neutral line above the picker (e.g. after the user cancelled a layout). */
  neutralNote?: string | null;
  /** Failure text of the previous attempt. */
  failureText?: string | null;
  onGenerate: (imageKeys: string[]) => Promise<GenerateOutcome>;
  onUploadingChange?: (uploading: boolean) => void;
  onFatal?: (kind: 'unavailable' | 'forbidden') => void;
};

let rowSeq = 0;
const newRowId = () => `r${Date.now().toString(36)}${(rowSeq++).toString(36)}`;

function imageSize(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), () => resolve(null));
  });
}

export default function ImportPanel({
  projectId, maxSheets = DEFAULT_MAX_SHEETS, writeLocked, neutralNote, failureText, onGenerate, onUploadingChange, onFatal,
}: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const handles = useRef<Map<string, UploadHandle>>(new Map());
  const started = useRef<Set<string>>(new Set());
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;

  const patch = useCallback((id: string, p: Partial<Row>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));
  }, []);

  const startUpload = useCallback((row: Row) => {
    started.current.add(row.id);
    patch(row.id, { status: 'uploading', progress: 0, error: undefined });
    const h = uploadPlotmapImage({
      projectId,
      asset: { uri: row.uri, name: row.name, mimeType: row.mimeType },
      onProgress: (pct) => patch(row.id, { progress: pct }),
    });
    handles.current.set(row.id, h);
    h.promise
      .then((r) => patch(row.id, { status: 'done', progress: 100, key: r.fileKey }))
      .catch((e) => {
        if (e?.code === 'ABORTED') return; // removed by the user
        const info = describeFromError('upload', e);
        if (info.fatal) onFatal?.(info.fatal);
        patch(row.id, { status: 'failed', error: info.message });
      })
      .finally(() => handles.current.delete(row.id));
  }, [patch, projectId, onFatal]);

  // Pump the queue: at most 2 uploads at once (NF5).
  useEffect(() => {
    for (const id of nextUploadable(rows, 2)) {
      if (started.current.has(id)) continue;
      const row = rows.find((r) => r.id === id);
      if (row) startUpload(row);
    }
    onUploadingChange?.(rows.some((r) => r.status === 'uploading' || r.status === 'queued'));
  }, [rows, startUpload, onUploadingChange]);

  useEffect(() => () => {
    handles.current.forEach((h) => h.abort());
    handles.current.clear();
  }, []);

  const accepted = rows.filter((r) => !r.blocked).length;

  const addAssets = useCallback(async (assets: PickAsset[]) => {
    const added: Row[] = [];
    let count = rowsRef.current.filter((r) => !r.blocked).length;
    for (const a of assets) {
      if (!a.uri) continue;
      const asset: PickAsset = { ...a };
      if (!asset.width || !asset.height) {
        const sz = await imageSize(a.uri);
        if (sz) { asset.width = sz.width; asset.height = sz.height; }
      }
      if (asset.fileSize == null) {
        try {
          const info: any = await FileSystem.getInfoAsync(a.uri);
          if (info?.exists && typeof info.size === 'number') asset.fileSize = info.size;
        } catch { /* the server's 413 is the backstop */ }
      }
      const check = validatePick(asset, { currentCount: count, maxSheets });
      const row: Row = {
        id: newRowId(), uri: a.uri, name: a.name || 'plan', mimeType: a.mimeType,
        status: check.ok ? 'queued' : 'failed', progress: 0,
      };
      if (check.ok) {
        count += 1;
        row.warning = check.warning;
      } else {
        row.blocked = true;
        row.error = check.message;
      }
      added.push(row);
    }
    if (added.length) setRows((prev) => [...prev, ...added]);
  }, [maxSheets]);

  const pickGallery = async () => {
    try {
      const remaining = Math.max(1, maxSheets - accepted);
      // quality 1: any lower value re-encodes the plan as JPEG and softens the thin lines the detector needs.
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, quality: 1,
      });
      if (res.canceled) return;
      await addAssets(res.assets.map((a) => ({
        uri: a.uri, name: a.fileName, mimeType: a.mimeType, fileSize: a.fileSize, width: a.width, height: a.height,
      })));
    } catch {
      Alert.alert('Gallery nahi khuli', 'Dobara try karo.');
    }
  };

  const pickFiles = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['image/png', 'image/jpeg'], multiple: true, copyToCacheDirectory: true,
      });
      if (res.canceled) return;
      await addAssets(res.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType, fileSize: a.size })));
    } catch {
      Alert.alert('Files nahi khuli', 'Dobara try karo.');
    }
  };

  const removeRow = (id: string) => {
    handles.current.get(id)?.abort();
    started.current.delete(id);
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const retryRow = (id: string) => {
    started.current.delete(id);
    patch(id, { status: 'queued', progress: 0, error: undefined, key: undefined });
  };

  const generate = async () => {
    if (submitting) return;
    setSubmitting(true);
    setGenError(null);
    const keys = rows.filter((r) => r.status === 'done' && r.key).map((r) => r.key as string);
    try {
      const out = await onGenerate(keys);
      if (out.error) {
        setGenError(out.error);
        if (out.dropKey) {
          // Duplicate or unknown imageKey: forget the keys of the repeated rows (all of them when
          // none repeat) and make those rows upload again.
          const dup = new Set(keys.filter((k, i) => keys.indexOf(k) !== i));
          setRows((prev) => prev.map((r) => {
            if (r.status !== 'done' || !r.key) return r;
            if (dup.size > 0 && !dup.has(r.key)) return r;
            started.current.delete(r.id);
            return { ...r, status: 'queued', progress: 0, key: undefined };
          }));
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const uploading = rows.some((r) => r.status === 'uploading' || r.status === 'queued');
  const canGo = canGenerate(rows.filter((r) => !r.blocked)) && !writeLocked;

  return (
    <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
      {neutralNote ? <Text style={s.neutral}>{neutralNote}</Text> : null}
      {failureText ? (
        <View style={s.errCard}>
          <Text style={s.errTitle}>Layout nahi ban paya</Text>
          <Text style={s.errText}>{failureText}</Text>
        </View>
      ) : null}

      <Text style={s.h}>Layout ki image daalo</Text>
      <Text style={s.p}>
        PNG ya JPEG, 25 MB tak, kam se kam 1500 px lambi side. Ek layout mein {maxSheets} sheets tak.
      </Text>
      <Text style={s.hint}>{PDF_HINT}</Text>

      <View style={s.pickRow}>
        <Pressable style={s.pick} onPress={pickGallery} accessibilityRole="button" accessibilityLabel="Gallery se image chuno">
          <ImagePlus size={20} color={colors.brand} />
          <Text style={s.pickText}>Gallery se</Text>
        </Pressable>
        <Pressable style={s.pick} onPress={pickFiles} accessibilityRole="button" accessibilityLabel="Files se image chuno">
          <ImageIcon size={20} color={colors.brand} />
          <Text style={s.pickText}>Files se</Text>
        </Pressable>
      </View>

      {rows.map((r) => (
        <View key={r.id} style={s.row}>
          <Image source={{ uri: r.uri }} style={s.thumb} />
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
            {r.status === 'uploading' || r.status === 'queued' ? (
              <View style={s.barBg}>
                <View style={[s.barFill, { width: `${r.status === 'queued' ? 0 : r.progress}%` }]} />
              </View>
            ) : null}
            <Text style={[s.state, r.status === 'failed' && s.stateErr, r.status === 'done' && s.stateOk]}>
              {r.status === 'queued' ? 'Line mein hai'
                : r.status === 'uploading' ? `Upload ho rahi hai ${r.progress}%`
                : r.status === 'done' ? 'Upload ho gayi'
                : r.error || 'Upload nahi hui'}
            </Text>
            {r.warning ? <Text style={s.warn}>{r.warning}</Text> : null}
          </View>
          {r.status === 'failed' && !r.blocked ? (
            <Pressable style={s.small} onPress={() => retryRow(r.id)} accessibilityRole="button">
              <Text style={s.smallText}>Dobara try</Text>
            </Pressable>
          ) : null}
          <Pressable style={s.x} onPress={() => removeRow(r.id)} accessibilityRole="button" accessibilityLabel="Hatao">
            <X size={18} color={colors.muted2} />
          </Pressable>
        </View>
      ))}

      {genError ? <Text style={s.genErr}>{genError}</Text> : null}

      <EditorButton
        label="Layout generate karo"
        onPress={generate}
        busy={submitting}
        disabled={!canGo}
        style={{ marginTop: spacing.lg }}
      />
      {uploading ? <Text style={s.wait}>Upload poora hone ka wait karo.</Text> : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: 40 },
  h: { fontSize: 17, fontWeight: '800', color: colors.ink },
  p: { fontSize: 13, color: colors.muted2, marginTop: 4 },
  hint: { fontSize: 12, color: colors.amberText, marginTop: 6 },
  neutral: {
    fontSize: 13, color: colors.muted2, backgroundColor: colors.slateBg, padding: spacing.md,
    borderRadius: radius.md, marginBottom: spacing.md,
  },
  errCard: {
    backgroundColor: colors.redBg, borderColor: colors.redBorder, borderWidth: 1, borderRadius: radius.md,
    padding: spacing.md, marginBottom: spacing.md,
  },
  errTitle: { fontSize: 14, fontWeight: '800', color: colors.redText },
  errText: { fontSize: 13, color: colors.redText, marginTop: 2 },
  pickRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  pick: {
    flex: 1, minHeight: 56, borderRadius: radius.md, borderWidth: 1, borderColor: colors.brand,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', gap: 4,
  },
  pickText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.md,
  },
  thumb: { width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.slateBg },
  name: { fontSize: 13, fontWeight: '700', color: colors.ink },
  barBg: { height: 6, borderRadius: 3, backgroundColor: colors.slateBg, marginTop: 6, overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: colors.brand },
  state: { fontSize: 12, color: colors.muted2, marginTop: 4 },
  stateErr: { color: colors.redText },
  stateOk: { color: colors.greenText },
  warn: { fontSize: 12, color: colors.amberText, marginTop: 2 },
  small: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  smallText: { fontSize: 12, fontWeight: '700', color: colors.brand },
  x: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  genErr: { fontSize: 13, color: colors.redText, marginTop: spacing.md },
  wait: { fontSize: 12, color: colors.muted2, textAlign: 'center', marginTop: 8 },
});
