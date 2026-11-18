// SheetTabs: the tab strip of a multi-sheet plot layout. The screen renders it
// only when the layout has more than one sheet, so a single-sheet layout (every
// layout before multi-sheet support) shows no strip and looks as it always did.
//
// A horizontal ScrollView because up to 10 sheets with long names do not fit a
// phone width; the active chip is the brand colour, same chip look as the
// screen's Map / Plots tabs.
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors, radius, spacing } from '../../theme';

export type SheetTabItem = { idx: number; name: string; available: number };

type Props = {
  sheets: SheetTabItem[];
  activeIdx: number;
  onSelect: (idx: number) => void;
};

export default function SheetTabs({ sheets, activeIdx, onSelect }: Props) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={s.strip}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
    >
      {sheets.map((sh) => {
        const on = sh.idx === activeIdx;
        return (
          <Pressable
            key={sh.idx}
            onPress={() => onSelect(sh.idx)}
            style={[s.chip, on && s.chipOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${sh.name}, ${sh.available} available`}
          >
            <Text style={[s.name, on && s.nameOn]} numberOfLines={1}>{sh.name}</Text>
            <Text style={[s.count, on && s.countOn]}>{sh.available}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  strip: { flexGrow: 0 },
  content: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 180,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
  },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  name: { flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.ink },
  nameOn: { color: colors.white },
  count: {
    fontSize: 12, fontWeight: '800', color: colors.greenText, backgroundColor: colors.greenBg,
    paddingHorizontal: 7, paddingVertical: 1, borderRadius: radius.full, overflow: 'hidden',
  },
  countOn: { color: colors.brand, backgroundColor: colors.white },
});
