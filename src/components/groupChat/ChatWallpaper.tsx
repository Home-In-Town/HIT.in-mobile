import React from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Defs, Pattern, Rect, G, Path, Circle } from 'react-native-svg';
import { colors } from '../../theme';

// Universal-room chat wallpaper: stroke-only house / key / door / pin / building
// doodles tiled over colors.cream at very low opacity, like WhatsApp's pattern.
// ONE static <Svg> behind the list (never per row), memoised with no props so it
// never re-renders while scrolling. pointerEvents none so it cannot steal taps.
//
// Uses <Pattern>, which nothing else in the app imports yet. If it renders blank
// on a release APK, fall back to tiling the same <G> doodles in a computed grid
// inside this one Svg (a few dozen shapes, still one native view).
const TILE = 160;
const STROKE = colors.brand;

// Each doodle is drawn in a 24x24 box (lucide style) and placed with
// translate(x y) scale(s) rotate(r 12 12): rotate about the box centre first.
const place = (x: number, y: number, s: number, r: number) =>
  `translate(${x} ${y}) scale(${s}) rotate(${r} 12 12)`;

const ChatWallpaper = React.memo(function ChatWallpaper() {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.cream }]} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="hit-doodle" patternUnits="userSpaceOnUse" width={TILE} height={TILE}>
            <G stroke={STROKE} strokeOpacity={0.07} strokeWidth={1.1} fill="none" strokeLinecap="round" strokeLinejoin="round">
              {/* house */}
              <G transform={place(12, 10, 1.3, -8)}>
                <Path d="M3 11 L12 3 L21 11 M5 10 V21 H19 V10 M10 21 V14 H14 V21" />
              </G>
              {/* key */}
              <G transform={place(88, 8, 1.3, 18)}>
                <Circle cx={7} cy={15} r={4} />
                <Path d="M10.2 12.8 L20 3 M16 7 L19 10 M13 10 L15 12" />
              </G>
              {/* building */}
              <G transform={place(122, 54, 1.3, 6)}>
                <Path d="M5 21 V4 H15 V21 M15 9 H19 V21 M3 21 H21 M8 8 H12 M8 12 H12 M8 16 H12" />
              </G>
              {/* door */}
              <G transform={place(14, 88, 1.3, 8)}>
                <Path d="M6 21 V3 H18 V21 M3 21 H21" />
                <Circle cx={14.5} cy={12.5} r={0.8} />
              </G>
              {/* location pin */}
              <G transform={place(62, 52, 1.3, -10)}>
                <Path d="M12 22 C12 22 5 15 5 10 A7 7 0 0 1 19 10 C19 15 12 22 12 22 Z" />
                <Circle cx={12} cy={10} r={2.5} />
              </G>
              {/* small house, offset so the tile does not read as a grid */}
              <G transform={place(92, 108, 1.1, 14)}>
                <Path d="M3 11 L12 3 L21 11 M5 10 V21 H19 V10 M10 21 V14 H14 V21" />
              </G>
              {/* key, bottom-right */}
              <G transform={place(126, 112, 1.1, -16)}>
                <Circle cx={7} cy={15} r={4} />
                <Path d="M10.2 12.8 L20 3 M16 7 L19 10 M13 10 L15 12" />
              </G>
            </G>
          </Pattern>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#hit-doodle)" />
      </Svg>
    </View>
  );
});

export default ChatWallpaper;
