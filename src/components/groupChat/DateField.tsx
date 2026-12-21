// Read-only field that opens the native Android date picker. Previously the
// site-visit forms had a free-typed YYYY-MM-DD box, which allowed typos and past
// dates; the picker returns a real date and minimumDate blocks the past. The value
// stays a YYYY-MM-DD string so the payload and validateVisitSchedule are unchanged.
import React from 'react';
import { Pressable, Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Calendar } from '../../icons';
import { colors, radius } from '../../theme';
import { parseIsoDate, startOfToday, toIsoDate } from '../../lib/groupChat/visitDate';

export default function DateField({ value, onChange, placeholder = 'Select date', style }: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const open = () => {
    DateTimePickerAndroid.open({
      value: parseIsoDate(value) ?? startOfToday(),
      mode: 'date',
      minimumDate: startOfToday(),
      onChange: (e, d) => { if (e.type === 'set' && d) onChange(toIsoDate(d)); },
    });
  };
  return (
    <Pressable style={[st.field, style]} onPress={open} accessibilityRole="button" accessibilityLabel="Select visit date">
      <Text style={[st.text, !value && { color: colors.muted }]}>{value || placeholder}</Text>
      <Calendar size={16} color={colors.brand} />
    </Pressable>
  );
}

const st = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.white },
  text: { fontSize: 13, color: colors.ink },
});