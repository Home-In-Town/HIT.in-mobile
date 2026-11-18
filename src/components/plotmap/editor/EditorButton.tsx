// Small shared button for the Layout Editor panels. 48 dp minimum height (design
// 7.7), a spinner while busy, and no press while busy or disabled, so every write
// button gets its busy flag from one place.
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, ViewStyle } from 'react-native';
import { colors, radius } from '../../../theme';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

type Props = {
  label: string;
  onPress: () => void;
  variant?: Variant;
  busy?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
};

export default function EditorButton({ label, onPress, variant = 'primary', busy, disabled, style }: Props) {
  const off = !!busy || !!disabled;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!busy }}
      style={[s.base, s[variant], off && s.off, style]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={variant === 'primary' ? colors.white : colors.brand} />
      ) : (
        <Text style={[s.text, variant === 'primary' && s.textPrimary, variant === 'danger' && s.textDanger]}>{label}</Text>
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  base: {
    minHeight: 48, paddingHorizontal: 16, borderRadius: radius.md, alignItems: 'center',
    justifyContent: 'center', borderWidth: 1,
  },
  primary: { backgroundColor: colors.brand, borderColor: colors.brand },
  secondary: { backgroundColor: colors.white, borderColor: colors.brand },
  danger: { backgroundColor: colors.white, borderColor: colors.redBorder },
  ghost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  off: { opacity: 0.45 },
  text: { fontSize: 14, fontWeight: '700', color: colors.brand },
  textPrimary: { color: colors.white },
  textDanger: { color: colors.redText },
});
