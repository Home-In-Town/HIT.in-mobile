import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { keyboardOverlap } from './keyboardOverlap';

/**
 * Measures how much the soft keyboard actually covers the bottom of a container.
 *
 * Why: the group chat relied on windowSoftInputMode=adjustResize through a
 * KeyboardAvoidingView whose behavior was undefined on Android (a no-op). With
 * targetSdk 36, Android 15+ edge-to-edge enforcement stops the system from
 * shrinking the window for adjustResize, so the keyboard covered the composer
 * and the typed text. Measuring the real overlap and padding by exactly that
 * works whether or not the OS resized the window (overlap is 0 when it did).
 *
 * onLayout re-measures while the keyboard is up, because crm.tsx grows the
 * container by insets.bottom right after keyboardDidShow when it zeroes its
 * own bottom padding.
 */
export function useKeyboardOverlap() {
  const ref = useRef<View>(null);
  const keyboardTop = useRef<number | null>(null);
  const [overlap, setOverlap] = useState(0);

  const measure = useCallback(() => {
    const top = keyboardTop.current;
    if (top === null) return;
    ref.current?.measureInWindow((_x, y, _w, h) => {
      // y + h is the container's outer bottom; the padding we apply sits inside
      // it, so it does not feed back into this measurement.
      setOverlap(keyboardOverlap(y + h, top));
    });
  }, []);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      measure();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
      setOverlap(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measure]);

  return { ref, onLayout: measure, overlap };
}
