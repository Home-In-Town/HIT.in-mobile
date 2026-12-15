// PlotDetailsFields: the plot / land fields of the Add Project form (Configuration
// section, plot family only). The values and their parsing live in
// src/lib/propertySchema.ts; this file is only inputs.
//
// Previous behaviour: a plot project got one free-text "Plot Size Range" box
// and then the flat form's carpet / BHK groups. Now it asks what a land buyer
// compares: land area, number of plots, size range, price per sq ft and plot
// price ranges, road widths, layout type, NA / TP approvals and development
// status. Sizes are typed in sq ft and stored in sq ft; sq yd and sq m are
// shown read-only (many buyers think in sq yd, but the match engine reads sq ft).
import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '../../theme';
import {
  DEVELOPMENT_STATUSES,
  DEVELOPMENT_STATUS_TEXT,
  LAYOUT_TYPE_SUGGESTIONS,
  ROAD_WIDTH_SUGGESTIONS,
  fromSqft,
  parseNumberList,
  rangeText,
  type PlotFormValues,
  type PriceUnit,
} from '../../lib/propertySchema';

type Props = {
  value: PlotFormValues;
  onChange: (next: PlotFormValues) => void;
};

const PRICE_UNITS: Array<{ key: PriceUnit; label: string }> = [
  { key: 'thousand', label: 'Thousand' },
  { key: 'lakh', label: 'Lakh' },
  { key: 'cr', label: 'Crore' },
];

function num(v: string): number | null {
  const n = Number(v);
  return v.trim() && !isNaN(n) && n > 0 ? n : null;
}

export default function PlotDetailsFields({ value, onChange }: Props) {
  const set = <K extends keyof PlotFormValues>(k: K, v: PlotFormValues[K]) => onChange({ ...value, [k]: v });
  const toggleIn = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  const min = num(value.sizeMinSqft);
  const max = num(value.sizeMaxSqft) ?? min;
  const conv = (unit: 'sqyd' | 'sqm') => {
    if (min === null || max === null) return '';
    const a = fromSqft(min, unit);
    const b = fromSqft(max, unit);
    return a === null || b === null ? '' : rangeText(a, b);
  };
  const roads = parseNumberList(value.roadWidthsText);

  return (
    <View>
      <Text style={s.label}>Land Area</Text>
      <View style={s.rowGap}>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.landAreaValue}
          onChangeText={(t) => set('landAreaValue', t)}
          placeholder="e.g. 2.5"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
        {(['acre', 'sqft'] as const).map((u) => (
          <Pressable key={u} onPress={() => set('landAreaUnit', u)} style={[s.chip, value.landAreaUnit === u && s.chipOn]}>
            <Text style={[s.chipText, value.landAreaUnit === u && s.chipTextOn]}>{u === 'acre' ? 'Acre' : 'Sq ft'}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={s.label}>Number of Plots</Text>
      <TextInput
        style={s.input}
        value={value.totalPlots}
        onChangeText={(t) => set('totalPlots', t.replace(/[^0-9]/g, ''))}
        placeholder="e.g. 40"
        placeholderTextColor={colors.muted}
        keyboardType="number-pad"
      />

      <Text style={s.label}>Plot Size Range (sq ft) <Text style={s.req}>*</Text></Text>
      <View style={s.rowGap}>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.sizeMinSqft}
          onChangeText={(t) => set('sizeMinSqft', t)}
          placeholder="Min e.g. 1000"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
        <Text style={s.dash}>to</Text>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.sizeMaxSqft}
          onChangeText={(t) => set('sizeMaxSqft', t)}
          placeholder="Max e.g. 2400"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
      </View>
      {min !== null ? (
        <Text style={s.hint}>{`\u2248 ${conv('sqyd')} sq yd  \u00b7  ${conv('sqm')} sq m`}</Text>
      ) : null}

      <Text style={s.label}>Price per Sq Ft (₹)</Text>
      <View style={s.rowGap}>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.ppsfMin}
          onChangeText={(t) => set('ppsfMin', t)}
          placeholder="Min e.g. 1500"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
        <Text style={s.dash}>to</Text>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.ppsfMax}
          onChangeText={(t) => set('ppsfMax', t)}
          placeholder="Max e.g. 1750"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
      </View>

      <Text style={s.label}>Plot Price Range</Text>
      <View style={s.rowGap}>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.plotPriceMin}
          onChangeText={(t) => set('plotPriceMin', t)}
          placeholder="Min e.g. 15"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
        <Text style={s.dash}>to</Text>
        <TextInput
          style={[s.input, { flex: 1 }]}
          value={value.plotPriceMax}
          onChangeText={(t) => set('plotPriceMax', t)}
          placeholder="Max e.g. 42"
          placeholderTextColor={colors.muted}
          keyboardType="numeric"
        />
      </View>
      <View style={[s.chipsWrap, s.gapBottom]}>
        {PRICE_UNITS.map((u) => (
          <Pressable key={u.key} onPress={() => set('plotPriceUnit', u.key)} style={[s.chip, value.plotPriceUnit === u.key && s.chipOn]}>
            <Text style={[s.chipText, value.plotPriceUnit === u.key && s.chipTextOn]}>{u.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={s.label}>Road Widths (ft)</Text>
      <View style={[s.chipsWrap, { marginBottom: 8 }]}>
        {ROAD_WIDTH_SUGGESTIONS.map((w) => {
          const on = roads.includes(w);
          return (
            <Pressable
              key={w}
              onPress={() => {
                const next = on ? roads.filter((x) => x !== w) : [...roads, w].sort((a, b) => a - b);
                set('roadWidthsText', next.join(', '));
              }}
              style={[s.chip, on && s.chipOn]}
            >
              <Text style={[s.chipText, on && s.chipTextOn]}>{`${w} ft`}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        style={[s.input, s.gapBottom]}
        value={value.roadWidthsText}
        onChangeText={(t) => set('roadWidthsText', t)}
        placeholder="e.g. 30, 40 (up to 8 values)"
        placeholderTextColor={colors.muted}
        keyboardType="numbers-and-punctuation"
      />

      <Text style={s.label}>Layout Type</Text>
      <View style={[s.chipsWrap, s.gapBottom]}>
        {LAYOUT_TYPE_SUGGESTIONS.map((t) => {
          const on = value.layoutTypes.includes(t);
          return (
            <Pressable key={t} onPress={() => set('layoutTypes', toggleIn(value.layoutTypes, t))} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{t}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={s.label}>NA Order Number</Text>
      <TextInput
        style={[s.input, s.gapBottom]}
        value={value.naOrderNumber}
        onChangeText={(t) => set('naOrderNumber', t)}
        placeholder="e.g. NA/12/2024"
        placeholderTextColor={colors.muted}
        maxLength={60}
      />

      <Text style={s.label}>TP Approval</Text>
      <TextInput
        style={[s.input, s.gapBottom]}
        value={value.tpApproval}
        onChangeText={(t) => set('tpApproval', t)}
        placeholder="e.g. TP scheme number"
        placeholderTextColor={colors.muted}
        maxLength={120}
      />

      <Text style={s.label}>Development Status</Text>
      <View style={s.chipsWrap}>
        {DEVELOPMENT_STATUSES.map((d) => {
          const on = value.developmentStatus === d;
          return (
            <Pressable key={d} onPress={() => set('developmentStatus', on ? '' : d)} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{DEVELOPMENT_STATUS_TEXT[d]}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 11.5, fontWeight: '700', color: colors.muted2, marginBottom: 7 },
  req: { color: colors.red },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  dash: { fontSize: 12, color: colors.muted2, fontWeight: '700' },
  hint: { fontSize: 11, color: colors.brand, fontWeight: '700', marginTop: -8, marginBottom: 14 },
  gapBottom: { marginBottom: 14 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 11.5, fontWeight: '700', color: colors.muted2 },
  chipTextOn: { color: '#fff' },
});
