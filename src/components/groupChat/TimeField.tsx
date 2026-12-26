// Read-only field that opens the native Android clock. Sibling of DateField: previously the visit time
// was typed by hand ("11:00 AM"), which allowed typos the server then rejected. The value is the
// 12-hour text the server expects.
import React from 'react';
import { Pressable, Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Clock } from '../../icons';
import { colors, radius } from '../../theme';
import { formatClockTime, parseClockTime } from '../../lib/groupChat/siteVisitRequestCard';

export default function TimeField({ value, onChange, placeholder = 'Select time', style }: {
  value: string;
  onChange: (time: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const open = () => {
    DateTimePickerAndroid.open({
      value: parseClockTime(value) ?? new Date(),
      mode: 'time',
      is24Hour: false,
      onChange: (e, d) => { if (e.type === 'set' && d) onChange(formatClockTime(d)); },
    });
  };
  return (
    <Pressable style={[st.field, style]} onPress={open} accessibilityRole="button" accessibilityLabel="Select visit time">
      <Text style={[st.text, !value && { color: colors.muted }]}>{value || placeholder}</Text>
      <Clock size={16} color={colors.brand} />
    </Pressable>
  );
}

const st = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.white },
  text: { fontSize: 13, color: colors.ink },
});
