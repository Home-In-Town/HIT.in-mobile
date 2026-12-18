// App-wide font sizing that follows the phone's screen.
//
// 1. Every <Text> font size (and its line height) is multiplied by FONT_SCALE,
//    which is the screen width relative to the 392dp width the screens were
//    designed on, kept between 0.9x and 1.1x so a small phone never gets tiny text
//    and a big one never overflows the cards.
// 2. The phone's own "font size" setting is capped at 1.15x, so a very large
//    system font cannot break the layouts.
//
// Call applyFontScaling() once, before anything renders (see app/_layout.tsx).
// To make all text a little bigger / smaller, change BASE_WIDTH (smaller number =
// bigger text) or the clamp below.

import React from 'react';
import { Dimensions, StyleSheet, Text, TextInput } from 'react-native';
import { fonts } from '../theme';

const BASE_WIDTH = 392;
const MIN_SCALE = 0.9;
const MAX_SCALE = 1.1;

export const FONT_SCALE = Math.min(
  MAX_SCALE,
  Math.max(MIN_SCALE, Dimensions.get('window').width / BASE_WIDTH),
);

const MAX_OS_FONT_MULTIPLIER = 1.15;

let applied = false;
// True inside a <Text>, so a nested span without its own weight inherits the parent's
// Inter weight. Previously every span without fontWeight was forced to Inter regular,
// which un-bolded nested text inside bold/semibold parents.
const NestedTextContext = React.createContext(false);

export function applyFontScaling(): void {
  if (applied) return;
  applied = true;

  // Cap the OS font-size setting for text and inputs.
  const T: any = Text;
  const TI: any = TextInput;
  T.defaultProps = { ...(T.defaultProps || {}), maxFontSizeMultiplier: MAX_OS_FONT_MULTIPLIER };
  TI.defaultProps = { ...(TI.defaultProps || {}), maxFontSizeMultiplier: MAX_OS_FONT_MULTIPLIER };

  // Inter: Android picks a weight by family name (fontWeight is ignored for a
  // custom family and would be faked on top of the file), so map each style's
  // fontWeight to the matching Inter family and neutralise fontWeight. Text
  // with its own fontFamily (monospace phone/referral text) is left untouched.
  // Previously every <Text> used the platform default (Roboto).
  // TextInput was left on Roboto next to Inter labels; give it the same family
  // unless it sets its own (monospace phone/referral inputs).
  const inputRender = TI.render;
  if (typeof inputRender === 'function') {
    TI.render = function interInputRender(this: unknown, props: any, ref: any) {
      const flat: any = props?.style ? StyleSheet.flatten(props.style) : null;
      if (flat?.fontFamily) return inputRender.call(this, props, ref);
      const override = { fontFamily: interFamily(flat?.fontWeight), fontWeight: 'normal' };
      return inputRender.call(this, { ...props, style: [props.style, override] }, ref);
    };
  }
  const scaleSizes = Math.abs(FONT_SCALE - 1) >= 0.01;
  const originalRender = T.render;
  if (typeof originalRender !== 'function') return;
  T.render = function interTextRender(this: unknown, props: any, ref: any) {
    const flat: any = props?.style ? StyleSheet.flatten(props.style) : null;
    const override: any = {};
    if (flat && typeof flat.fontSize === 'number' && scaleSizes) {
      override.fontSize = Math.round(flat.fontSize * FONT_SCALE * 10) / 10;
      if (typeof flat.lineHeight === 'number') {
        override.lineHeight = Math.round(flat.lineHeight * FONT_SCALE * 10) / 10;
      }
    }
    const nested = React.useContext(NestedTextContext);
    const inherits = nested && flat?.fontWeight == null;
    if (!flat?.fontFamily && flat?.fontStyle !== 'italic' && !inherits) {
      override.fontFamily = interFamily(flat?.fontWeight);
      override.fontWeight = 'normal';
    }
    const el =
      Object.keys(override).length === 0
        ? originalRender.call(this, props, ref)
        : originalRender.call(this, { ...props, style: [props.style, override] }, ref);
    return React.createElement(NestedTextContext.Provider, { value: true }, el);
  };
}
function interFamily(weight: unknown): string {
  const w = weight === 'bold' ? 700 : weight === 'normal' || weight == null ? 400 : Number(weight);
  if (w >= 700) return fonts.bold;
  if (w >= 600) return fonts.semiBold;
  if (w >= 500) return fonts.medium;
  return fonts.regular;
}
