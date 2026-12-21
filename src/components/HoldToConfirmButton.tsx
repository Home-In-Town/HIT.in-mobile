// Press-and-hold button for destructive actions. The fill grows while the
// finger stays down; releasing before it is full cancels and resets, so a stray
// tap can never trigger the action. Plain StyleSheet + theme tokens.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, ActivityIndicator } from 'react-native';
import { colors } from '../theme';

export default function HoldToConfirmButton({
  label, holdingLabel = 'Keep holding…', durationMs = 5000, busy = false, disabled = false, onConfirm,
}: {
  label: string;
  holdingLabel?: string;
  durationMs?: number;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const anim = useRef<Animated.CompositeAnimation | null>(null);
  const [holding, setHolding] = useState(false);
  const [secsLeft, setSecsLeft] = useState(Math.ceil(durationMs / 1000));
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTick = () => { if (tick.current) { clearInterval(tick.current); tick.current = null; } };
  useEffect(() => () => { anim.current?.stop(); clearTick(); }, []);

  const start = () => {
    if (busy || disabled) return;
    setHolding(true);
    const startedAt = Date.now();
    setSecsLeft(Math.ceil(durationMs / 1000));
    clearTick();
    tick.current = setInterval(() => {
      setSecsLeft(Math.max(0, Math.ceil((durationMs - (Date.now() - startedAt)) / 1000)));
    }, 200);
    progress.setValue(0);
    anim.current = Animated.timing(progress, {
      toValue: 1, duration: durationMs, easing: Easing.linear, useNativeDriver: false,
    });
    anim.current.start(({ finished }) => {
      clearTick();
      setHolding(false);
      if (finished) {
        progress.setValue(0);
        onConfirm();
      }
    });
  };

  const cancel = () => {
    if (!holding) return;
    anim.current?.stop(); // start() callback runs with finished=false
    clearTick();
    setHolding(false);
    Animated.timing(progress, { toValue: 0, duration: 200, useNativeDriver: false }).start();
  };

  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const off = busy || disabled;

  return (
    <Pressable
      onPressIn={start}
      onPressOut={cancel}
      disabled={off}
      style={[st.btn, off && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={`Press and hold for ${Math.round(durationMs / 1000)} seconds to confirm`}
    >
      <Animated.View style={[st.fill, { width }]} />
      <View style={st.content}>
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={st.text}>{holding ? `${holdingLabel} ${secsLeft}s` : label}</Text>
        )}
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  btn: {
    height: 52, borderRadius: 14, overflow: 'hidden', justifyContent: 'center',
    backgroundColor: colors.red,
  },
  // Darker red fill sweeping left to right while held.
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#7F1D1D' },
  content: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  text: { color: '#fff', fontSize: 15, fontWeight: '800', letterSpacing: 0.3 },
});
