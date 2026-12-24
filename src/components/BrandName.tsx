// The "HomeInTown" wordmark as text. Only the "In" is teal (colors.brandIn); "Home" and "Town" keep
// whatever colour the caller's style gives them (brand blue in some places, ink in others), so each
// screen looks exactly as before except for the "In".
// PREVIOUS BEHAVIOUR: each screen wrote the plain string "HomeInTown" itself, so a colour change meant
// editing nine places. Use this component instead of typing the name in a title.
import React from 'react';
import { Text, TextProps } from 'react-native';
import { colors } from '../theme';

export default function BrandName({ prefix = '', ...rest }: TextProps & { prefix?: string }) {
  return (
    <Text {...rest}>
      {prefix}Home<Text style={{ color: colors.brandIn }}>In</Text>Town
    </Text>
  );
}
