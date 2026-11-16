// PlotMapCanvas: the layout image with tappable plot polygons, pan and pinch.
//
// WHY this design (plan 5.3, addendum E-5): react-native-reanimated and a
// WebView are not installed, and adding either is a native rebuild with a
// crash history (NativeWind). So the gestures come from react-native-gesture-
// handler and run on the JS thread. To keep that cheap, the pan/zoom transform
// is written with setValue() into a wrapper Animated.View, which updates the
// native view directly. The polygons live inside that wrapper and are NOT
// re-rendered per gesture frame; they re-render only when the data, the
// selection or the label level (see labelLevel) changes.
//
// Previous behaviour (legacy plot-layout.tsx): a react-native-maps ground
// overlay with lat/lng polygons. That cannot show an uploaded layout image
// whose plots are drawn in image space, which is what the booking map needs.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Defs, Path, Pattern, Polygon, Text as SvgText } from 'react-native-svg';
import { Maximize, Minus, Plus } from '../../icons';
import { colors, radius, unitColors } from '../../theme';
import { hitTest } from '../../lib/plotMap';
import {
  centerOn,
  clampTransform,
  fitContent,
  IDENTITY,
  labelLevel,
  levelScale,
  viewportToNormalized,
  zoomAt,
  type Fit,
  type Transform,
} from '../../lib/plotMapTransform';
import type { PlotMapPlot } from '../../types/plotmap';

const SLOP_PX = 12;
// A plot smaller than this on screen gets no label; the list and search still reach it.
const MIN_LABEL_PX = 20;

export type PlotMapFocus = { plotId: string; nonce: number };

type Props = {
  plots: PlotMapPlot[];
  imageUrl: string;
  imageW: number;
  imageH: number;
  selectedId?: string | null;
  /** Plot ids the signed-in broker has a pending request on (blue outline). */
  myPendingIds?: ReadonlySet<string>;
  /** Owner side: plots with pendingCount > 0 get an amber outline. */
  ownerSide?: boolean;
  onSelect?: (plotId: string | null) => void;
  focus?: PlotMapFocus | null;
  /** false = static preview (no gestures, no zoom buttons), used inside the project modal. */
  interactive?: boolean;
  height?: number;
};

function fillFor(p: PlotMapPlot): { fill: string; stroke: string; opacity: number } {
  if (p.kind !== 'plot') {
    return p.kind === 'road'
      ? { fill: colors.muted, stroke: colors.muted, opacity: 0.1 }
      : { fill: colors.slate, stroke: colors.slate, opacity: 0.18 };
  }
  switch (p.status) {
    case 'booked': return { fill: unitColors.booked, stroke: unitColors.booked, opacity: 0.5 };
    case 'sold': return { fill: unitColors.sold, stroke: unitColors.sold, opacity: 0.55 };
    case 'on-hold': return { fill: unitColors['on-hold'], stroke: unitColors['on-hold'], opacity: 0.5 };
    default: return { fill: unitColors.available, stroke: unitColors.available, opacity: 0.35 };
  }
}

function centroid(p: PlotMapPlot): [number, number] {
  if (p.labelAt && p.labelAt.length === 2) return [p.labelAt[0], p.labelAt[1]];
  let sx = 0; let sy = 0;
  for (const [x, y] of p.poly) { sx += x; sy += y; }
  return [sx / p.poly.length, sy / p.poly.length];
}

function bboxPx(p: PlotMapPlot, cw: number, ch: number): { w: number; h: number } {
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const [x, y] of p.poly) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { w: (maxX - minX) * cw, h: (maxY - minY) * ch };
}

type LayerProps = {
  plots: PlotMapPlot[];
  cw: number;
  ch: number;
  level: number;
  selectedId?: string | null;
  myPendingIds?: ReadonlySet<string>;
  ownerSide?: boolean;
};

// Memoised so a gesture frame (which only touches the wrapper transform) and a
// parent re-render with unchanged props never rebuild up to 600 polygons.
const PlotLayer = memo(function PlotLayer(props: LayerProps) {
  const { plots, cw, ch, level, selectedId, myPendingIds, ownerSide } = props;
  const lvlScale = levelScale(level);
  const fontPx = 11 / lvlScale;
  const strokeBase = 1.2 / lvlScale;
  return (
    <Svg width={cw} height={ch} viewBox={`0 0 ${cw} ${ch}`} style={StyleSheet.absoluteFill}>
      <Defs>
        {/* Booked / sold plots are hatched as well as coloured, so status is not colour-only. */}
        <Pattern id="hatch" patternUnits="userSpaceOnUse" width={8} height={8}>
          <Path d="M-2 10 L10 -2" stroke="#17233A" strokeOpacity={0.35} strokeWidth={1.4} />
        </Pattern>
      </Defs>
      {plots.map((p) => {
        if (!p.poly || p.poly.length < 3) return null;
        const pts = p.poly.map(([x, y]) => `${x * cw},${y * ch}`).join(' ');
        const f = fillFor(p);
        const selected = p.id === selectedId;
        let stroke = f.stroke;
        let strokeW = strokeBase;
        if (myPendingIds?.has(p.id)) { stroke = colors.blue; strokeW = strokeBase * 2.2; }
        else if (ownerSide && (p.pendingCount ?? 0) > 0) { stroke = colors.amber; strokeW = strokeBase * 2.2; }
        if (selected) { stroke = colors.brand; strokeW = strokeBase * 3.2; }
        const taken = p.kind === 'plot' && p.status && p.status !== 'available';
        return (
          <React.Fragment key={p.id}>
            <Polygon points={pts} fill={f.fill} fillOpacity={f.opacity} stroke={stroke} strokeWidth={strokeW} />
            {taken ? <Polygon points={pts} fill="url(#hatch)" /> : null}
          </React.Fragment>
        );
      })}
      {plots.map((p) => {
        if (!p.poly || p.poly.length < 3) return null;
        const text = p.kind === 'plot' ? p.number : p.label;
        if (!text) return null;
        // Non-plot labels ("C.P.", road names) only from level 1.
        if (p.kind !== 'plot' && level < 1) return null;
        const bb = bboxPx(p, cw, ch);
        if (Math.min(bb.w, bb.h) * lvlScale < MIN_LABEL_PX) return null;
        const [lx, ly] = centroid(p);
        const showArea = level >= 2 && p.kind === 'plot' && p.area;
        return (
          <React.Fragment key={`l-${p.id}`}>
            <SvgText
              x={lx * cw}
              y={ly * ch + (showArea ? -fontPx * 0.15 : fontPx * 0.35)}
              fontSize={fontPx}
              fontWeight="700"
              fill={colors.ink}
              textAnchor="middle"
            >
              {text}
            </SvgText>
            {showArea ? (
              <SvgText x={lx * cw} y={ly * ch + fontPx * 1.0} fontSize={fontPx * 0.75} fill={colors.muted2} textAnchor="middle">
                {`${p.area}${p.areaUnit === 'sqft' ? ' sqft' : p.areaUnit === 'sqyd' ? ' sqyd' : ' sqm'}`}
              </SvgText>
            ) : null}
          </React.Fragment>
        );
      })}
    </Svg>
  );
});

export default function PlotMapCanvas({
  plots, imageUrl, imageW, imageH, selectedId, myPendingIds, ownerSide,
  onSelect, focus, interactive = true, height,
}: Props) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [level, setLevel] = useState(0);

  const sv = useRef({
    scale: new Animated.Value(1),
    tx: new Animated.Value(0),
    ty: new Animated.Value(0),
  }).current;
  const tf = useRef<Transform>(IDENTITY);
  const levelRef = useRef(0);

  const fit: Fit = useMemo(() => fitContent(size.w, size.h, imageW, imageH), [size, imageW, imageH]);
  // Gesture callbacks are created once per layout; they read the latest data through refs.
  const fitRef = useRef(fit); fitRef.current = fit;
  const sizeRef = useRef(size); sizeRef.current = size;
  const plotsRef = useRef(plots); plotsRef.current = plots;
  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;

  const apply = useCallback((next: Transform) => {
    const c = clampTransform(next, sizeRef.current.w, sizeRef.current.h, fitRef.current);
    tf.current = c;
    sv.scale.setValue(c.scale);
    sv.tx.setValue(c.tx);
    sv.ty.setValue(c.ty);
    const l = labelLevel(c.scale);
    if (l !== levelRef.current) { levelRef.current = l; setLevel(l); }
  }, [sv]);

  // A new viewport or image size resets the view; the old translation would be meaningless.
  useEffect(() => { apply(IDENTITY); }, [fit.cw, fit.ch, fit.ox, fit.oy, apply]);

  useEffect(() => {
    if (!focus || !(fit.cw > 0)) return;
    const p = plotsRef.current.find((x) => x.id === focus.plotId);
    if (!p) return;
    const [nx, ny] = centroid(p);
    apply(centerOn(nx, ny, 3, sizeRef.current.w, sizeRef.current.h, fitRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, fit.cw]);

  const gesture = useMemo(() => {
    let lastX = 0; let lastY = 0; let pinchStart = 1;
    const pan = Gesture.Pan()
      .runOnJS(true)
      .minDistance(6)
      .onStart(() => { lastX = 0; lastY = 0; })
      .onUpdate((e) => {
        const dx = e.translationX - lastX;
        const dy = e.translationY - lastY;
        lastX = e.translationX; lastY = e.translationY;
        const c = tf.current;
        apply({ scale: c.scale, tx: c.tx + dx, ty: c.ty + dy });
      });
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(() => { pinchStart = tf.current.scale; })
      .onUpdate((e) => {
        apply(zoomAt(tf.current, e.focalX, e.focalY, pinchStart * e.scale, fitRef.current));
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (!success) return;
        const f = fitRef.current;
        const c = tf.current;
        const n = viewportToNormalized(c, e.x, e.y, f);
        if (n.x < 0 || n.x > 1 || n.y < 0 || n.y > 1) { onSelectRef.current?.(null); return; }
        const id = hitTest(plotsRef.current, n.x, n.y, {
          widthPx: f.cw * c.scale, heightPx: f.ch * c.scale, slopPx: SLOP_PX,
        });
        onSelectRef.current?.(id);
      });
    return Gesture.Race(tap, Gesture.Simultaneous(pan, pinch));
  }, [apply]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    setSize((prev) => (Math.abs(prev.w - width) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w: width, h }));
  };

  const zoomBy = (factor: number) => {
    const c = tf.current;
    apply(zoomAt(c, size.w / 2, size.h / 2, c.scale * factor, fit));
  };

  const ready = fit.cw > 0 && fit.ch > 0;
  const body = (
    <View style={[s.viewport, height ? { height } : s.flex]} onLayout={onLayout}>
      {ready ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute', left: fit.ox, top: fit.oy, width: fit.cw, height: fit.ch,
            transform: [{ translateX: sv.tx }, { translateY: sv.ty }, { scale: sv.scale }],
          }}
        >
          <Image source={{ uri: imageUrl }} style={StyleSheet.absoluteFill} resizeMode="stretch" />
          <PlotLayer
            plots={plots}
            cw={fit.cw}
            ch={fit.ch}
            level={level}
            selectedId={selectedId}
            myPendingIds={myPendingIds}
            ownerSide={ownerSide}
          />
        </Animated.View>
      ) : null}
    </View>
  );

  if (!interactive) return body;

  return (
    <View style={height ? { height } : s.flex}>
      <GestureDetector gesture={gesture}>{body}</GestureDetector>
      <View style={s.zoomCol} pointerEvents="box-none">
        <Pressable style={s.zoomBtn} onPress={() => zoomBy(1.6)} accessibilityRole="button" accessibilityLabel="Zoom in">
          <Plus size={18} color={colors.ink} />
        </Pressable>
        <Pressable style={s.zoomBtn} onPress={() => zoomBy(1 / 1.6)} accessibilityRole="button" accessibilityLabel="Zoom out">
          <Minus size={18} color={colors.ink} />
        </Pressable>
        <Pressable style={s.zoomBtn} onPress={() => apply(IDENTITY)} accessibilityRole="button" accessibilityLabel="Reset view">
          <Maximize size={16} color={colors.ink} />
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  viewport: { backgroundColor: colors.cream, overflow: 'hidden', width: '100%' },
  zoomCol: { position: 'absolute', right: 10, top: 10, gap: 8 },
  zoomBtn: {
    width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
});
