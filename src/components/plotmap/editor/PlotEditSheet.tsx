// PlotEditSheet: bottom sheet to fix one shape in Check & fix.
//
// The Number field exists only for kind 'plot' (the server rejects a number on cp,
// road, open or other). Delete is always available. Kind and Area degrade to
// read-only once the server answered the old "Send exactly one of number or
// deleted" text (BE-1 not deployed). Vertices are never editable.
import React, { useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { colors, radius, spacing } from '../../../theme';
import EditorButton from './EditorButton';
import { canEditNumber, flagLabel, kindLabel, validatePlotNumber } from '../../../lib/plotMapEditor';
import type { PlotKind } from '../../../types/plotmap';
import type { DraftPlot, PlotAreaUnit } from '../../../types/plotmapEditor';

export type EditOutcome = { ok: boolean; message?: string };

type Props = {
  plot: DraftPlot | null;
  /** Human label for non-plot shapes ("Road 2"). */
  shapeLabel?: string;
  busy: boolean;
  writeLocked?: boolean;
  /** Area/Kind controls are read-only (old server). */
  oldServer: boolean;
  onClose: () => void;
  onSaveNumber: (n: string) => Promise<EditOutcome>;
  onDelete: () => Promise<EditOutcome>;
  onChangeKind: (k: PlotKind) => Promise<EditOutcome>;
  onSaveArea: (area: number, unit: PlotAreaUnit) => Promise<EditOutcome>;
};

const KINDS: PlotKind[] = ['plot', 'cp', 'road', 'open', 'other'];
const UNITS: PlotAreaUnit[] = ['sqft', 'sqm', 'sqyd'];
const MAX_AREA = 10_000_000;

export default function PlotEditSheet({
  plot, shapeLabel, busy, writeLocked, oldServer, onClose, onSaveNumber, onDelete, onChangeKind, onSaveArea,
}: Props) {
  const [num, setNum] = useState('');
  const [area, setArea] = useState('');
  const [unit, setUnit] = useState<PlotAreaUnit>('sqft');
  const [err, setErr] = useState<string | null>(null);

  // Reset only when a different shape opens, so a rejected number stays typed (DUP_NUMBER keeps the input).
  useEffect(() => {
    setNum(plot?.number ?? '');
    setArea(plot?.area != null ? String(plot.area) : '');
    setUnit((plot?.areaUnit as PlotAreaUnit) ?? 'sqft');
    setErr(null);
  }, [plot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!plot) return null;
  const off = busy || !!writeLocked;
  const run = async (p: Promise<EditOutcome>) => {
    const r = await p;
    if (!r.ok) setErr(r.message ?? 'Kuch gadbad hui.');
    else setErr(null);
  };

  const saveNumber = () => {
    const v = validatePlotNumber(num);
    if (!v.ok) { setErr(v.error); return; }
    run(onSaveNumber(v.value));
  };
  const confirmDelete = () => {
    Alert.alert('Ye box hata dein? Wapas nahi aayega', undefined, [
      { text: 'Nahi', style: 'cancel' },
      { text: 'Hata do', style: 'destructive', onPress: () => run(onDelete()) },
    ]);
  };
  const pickKind = (k: PlotKind) => {
    if (k === plot.kind || off || oldServer) return;
    const apply = () => run(onChangeKind(k));
    if (plot.kind === 'plot' && k !== 'plot') {
      Alert.alert('Type badalna hai?', 'Plot ka number hat jayega.', [
        { text: 'Nahi', style: 'cancel' }, { text: 'Badlo', onPress: apply },
      ]);
    } else apply();
  };
  const saveArea = () => {
    const a = Number(area);
    if (!Number.isFinite(a) || a <= 0 || a > MAX_AREA) { setErr('Area 0 se zyada honi chahiye'); return; }
    run(onSaveArea(a, unit));
  };

  const title = plot.kind === 'plot' ? `Plot ${plot.number || '(number nahi)'}` : shapeLabel || kindLabel(plot.kind);
  const flags = plot.flags ?? [];

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Band karo" />
        <View style={s.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: spacing.lg }}>
            <Text style={s.title}>{title}</Text>

            {flags.length > 0 ? (
              <View style={s.flags}>
                {flags.map((f, i) => (
                  <Text key={i} style={s.flag}>{flagLabel(f)}</Text>
                ))}
              </View>
            ) : null}

            {canEditNumber(plot) ? (
              <>
                <Text style={s.label}>Plot number</Text>
                <TextInput
                  style={s.input}
                  value={num}
                  onChangeText={(t) => { setNum(t); setErr(null); }}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={24}
                  placeholder="jaise 12 ya 12A"
                  editable={!off}
                />
                <EditorButton label="Number save karo" onPress={saveNumber} busy={busy} disabled={writeLocked} style={{ marginTop: spacing.sm }} />
              </>
            ) : (
              <Text style={s.note}>Is box ka number nahi hota.</Text>
            )}

            <Text style={s.label}>Type</Text>
            <View style={s.chips}>
              {KINDS.map((k) => (
                <Pressable
                  key={k}
                  onPress={() => pickKind(k)}
                  style={[s.chip, plot.kind === k && s.chipOn, (off || oldServer) && s.chipOff]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: plot.kind === k, disabled: off || oldServer }}
                >
                  <Text style={[s.chipText, plot.kind === k && s.chipTextOn]}>{kindLabel(k)}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={s.label}>Area</Text>
            {oldServer ? (
              <Text style={s.note}>
                {plot.area != null ? `${plot.area} ${plot.areaUnit ?? ''}` : 'Area nahi hai'}. Ye edit abhi server par available nahi hai.
              </Text>
            ) : (
              <>
                <TextInput
                  style={s.input}
                  value={area}
                  onChangeText={(t) => { setArea(t); setErr(null); }}
                  keyboardType="decimal-pad"
                  placeholder="Area"
                  editable={!off}
                />
                <View style={[s.chips, { marginTop: spacing.sm }]}>
                  {UNITS.map((u) => (
                    <Pressable key={u} onPress={() => setUnit(u)} style={[s.chip, unit === u && s.chipOn]} accessibilityRole="button">
                      <Text style={[s.chipText, unit === u && s.chipTextOn]}>{u}</Text>
                    </Pressable>
                  ))}
                </View>
                <EditorButton label="Area save karo" variant="secondary" onPress={saveArea} busy={busy} disabled={writeLocked} style={{ marginTop: spacing.sm }} />
              </>
            )}

            {err ? <Text style={s.err}>{err}</Text> : null}

            <EditorButton label="Ye box hatao" variant="danger" onPress={confirmDelete} busy={busy} disabled={writeLocked} style={{ marginTop: spacing.lg }} />
            <EditorButton label="Band karo" variant="ghost" onPress={onClose} style={{ marginTop: spacing.xs }} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: `${colors.ink}66` },
  sheet: {
    backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    padding: spacing.lg, maxHeight: '85%',
  },
  title: { fontSize: 18, fontWeight: '800', color: colors.ink },
  flags: { marginTop: spacing.sm, gap: 4 },
  flag: {
    fontSize: 12, color: colors.amberText, backgroundColor: colors.amberBg, borderColor: colors.amberBorder,
    borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 4, alignSelf: 'flex-start',
  },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted2, marginTop: spacing.lg, marginBottom: 6 },
  input: {
    minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12,
    fontSize: 16, color: colors.ink, backgroundColor: colors.cream,
  },
  note: { fontSize: 13, color: colors.muted2, marginTop: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 40, paddingHorizontal: 14, borderRadius: radius.full, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipOff: { opacity: 0.5 },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  chipTextOn: { color: colors.white },
  err: { fontSize: 13, color: colors.redText, marginTop: spacing.md },
});
