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
import Svg, { Defs, Mask, Path, Pattern, Polygon, Rect, Text as SvgText } from 'react-native-svg';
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
import { panClearOfCard } from '../../lib/plotMapCard';
import { cropAspect, cropImageStyle, cropPlots, FULL_BOX, maskShapes, type Box } from '../../lib/plotMapViewport';
import type { PlotKind, PlotMapPlot } from '../../types/plotmap';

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
  /**
   * Visible crop of the image, normalised [x0,y0,x1,y1]; default the whole image.
   * Previous behaviour: the whole sheet was fitted, so the address block and area
   * table took the screen and shrank the plots.
   */
  viewport?: Box;
  /** Plot ids to outline in red (Check & fix problems). */
  flaggedIds?: ReadonlySet<string>;
  /** Kinds a tap can select; default plots only (roads/other were tappable before). */
  kindsTappable?: PlotKind[];
  /** Px of the map a floating card covers (bottom / right). The selected plot is panned clear of it. */
  cover?: { bottom: number; right: number } | null;
  /**
   * Show the whole sheet: no crop and no drawing mask (editor "Poori image dekho", so an
   * owner can find a plot the detector missed). Default false.
   */
  fullImage?: boolean;
};

export function fillFor(p: PlotMapPlot): { fill: string; stroke: string; opacity: number } {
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

// Paints the canvas background over every image pixel that is not near a shape.
// Previous behaviour: only the rectangle crop existed, and on a sheet whose plots and
// table overlap in y the top rows of the S.No table stayed visible inside it.
export const DrawingMask = memo(function DrawingMask({ plots, cw, ch, scale }: { plots: PlotMapPlot[]; cw: number; ch: number; scale: number }) {
  const shapes = useMemo(() => maskShapes(plots), [plots]);
  if (shapes.length === 0) return null;
  return (
    <Svg width={cw} height={ch} viewBox={`0 0 ${cw} ${ch}`} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Mask id="drawing" x="0" y="0" width={cw} height={ch} maskUnits="userSpaceOnUse">
          <Rect x={0} y={0} width={cw} height={ch} fill="white" />
          {shapes.map((sh, i) => (
            <Polygon
              key={i}
              points={sh.poly.map(([x, y]) => `${x * cw},${y * ch}`).join(' ')}
              fill="black"
              stroke="black"
              strokeWidth={2 * sh.dilate * scale}
              strokeLinejoin="round"
            />
          ))}
        </Mask>
      </Defs>
      <Rect x={0} y={0} width={cw} height={ch} fill={colors.cream} mask="url(#drawing)" />
    </Svg>
  );
});

type LayerProps = {
  plots: PlotMapPlot[];
  cw: number;
  ch: number;
  level: number;
  selectedId?: string | null;
  myPendingIds?: ReadonlySet<string>;
  ownerSide?: boolean;
  flaggedIds?: ReadonlySet<string>;
};

// Memoised so a gesture frame (which only touches the wrapper transform) and a
// parent re-render with unchanged props never rebuild up to 600 polygons.
const PlotLayer = memo(function PlotLayer(props: LayerProps) {
  const { plots, cw, ch, level, selectedId, myPendingIds, ownerSide, flaggedIds } = props;
  const lvlScale = levelScale(level);
  const fontPx = 11 / lvlScale;
  const strokeBase = 1.2 / lvlScale;
  return (
    <Svg width={cw} height={ch} viewBox={`0 0 ${cw} ${ch}`} style={StyleSheet.absoluteFill}>
      <Defs>
        {/* Booked / sold plots are hatched as well as coloured, so status is not colour-only. */}
        <Pattern id="hatch" patternUnits="userSpaceOnUse" width={8} height={8}>
          <Path d="M-2 10 L10 -2" stroke={colors.ink} strokeOpacity={0.35} strokeWidth={1.4} />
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
        if (flaggedIds?.has(p.id)) { stroke = colors.red; strokeW = strokeBase * 2.6; }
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
  plots: allPlots, imageUrl, imageW, imageH, selectedId, myPendingIds, ownerSide,
  onSelect, focus, interactive = true, height, viewport = FULL_BOX, flaggedIds, kindsTappable, cover, fullImage = false,
}: Props) {
  // Compared by value (the four numbers), so a caller that rebuilds an equal array
  // does not reset the user's zoom.
  const [vx0, vy0, vx1, vy1] = fullImage ? FULL_BOX : viewport;
  const box = useMemo<Box>(() => [vx0, vy0, vx1, vy1], [vx0, vy0, vx1, vy1]);
  // Polygons move into the crop's own 0..1 space, so hit-test, labels, focus and
  // the transform maths run unchanged. Ids stay the originals.
  const plots = useMemo(() => cropPlots(allPlots, box), [allPlots, box]);
  const kindsRef = useRef(kindsTappable); kindsRef.current = kindsTappable;
  const crop = useMemo(() => cropAspect(box, imageW, imageH), [box, imageW, imageH]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [level, setLevel] = useState(0);

  const sv = useRef({
    scale: new Animated.Value(1),
    tx: new Animated.Value(0),
    ty: new Animated.Value(0),
  }).current;
  const tf = useRef<Transform>(IDENTITY);
  const levelRef = useRef(0);

  const fit: Fit = useMemo(() => fitContent(size.w, size.h, crop.w, crop.h), [size, crop]);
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
  // BUG-26: previously only keyed on fit dimensions and viewport coords, so
  // switching to a sheet with the same aspect (same fit) kept the previous
  // sheet's zoom/pan. Adding imageUrl ensures every distinct image starts at
  // IDENTITY even when dimensions happen to match.
  useEffect(() => { apply(IDENTITY); }, [imageUrl, fit.cw, fit.ch, fit.ox, fit.oy, vx0, vy0, vx1, vy1, apply]);

  useEffect(() => {
    if (!focus || !(fit.cw > 0)) return;
    const p = plotsRef.current.find((x) => x.id === focus.plotId);
    if (!p) return;
    const [nx, ny] = centroid(p);
    apply(centerOn(nx, ny, 3, sizeRef.current.w, sizeRef.current.h, fitRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, fit.cw]);

  // Selected plot under the floating card: pan it into the free area above (or beside) it.
  // Previous behaviour: the card was a modal, so a plot behind it was simply hidden.
  useEffect(() => {
    if (!selectedId || !cover || (cover.bottom <= 0 && cover.right <= 0) || !(fit.cw > 0)) return;
    const p = plotsRef.current.find((x) => x.id === selectedId);
    if (!p || !p.poly || p.poly.length < 3) return;
    const c = tf.current; const f = fitRef.current; const sz = sizeRef.current;
    let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
    for (const [x, y] of p.poly) {
      const sx = f.ox + f.cw / 2 + c.tx + c.scale * (x * f.cw - f.cw / 2);
      const sy = f.oy + f.ch / 2 + c.ty + c.scale * (y * f.ch - f.ch / 2);
      if (sx < l) l = sx; if (sx > r) r = sx; if (sy < t) t = sy; if (sy > b) b = sy;
    }
    const d = panClearOfCard({ left: l, top: t, right: r, bottom: b }, { w: sz.w, h: sz.h }, cover);
    if (d.dx !== 0 || d.dy !== 0) apply({ scale: c.scale, tx: c.tx + d.dx, ty: c.ty + d.dy });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, cover?.bottom, cover?.right, fit.cw]);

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
          kinds: kindsRef.current,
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
            // Clips the oversized image to the crop. Without it the cropped-away table
            // and stamps painted into the letterbox bars; the clip moves with the
            // pan/zoom transform, so zooming out never reveals them.
            overflow: 'hidden',
            transform: [{ translateX: sv.tx }, { translateY: sv.ty }, { scale: sv.scale }],
          }}
        >
          {/* Dedicated clip: a plain, untransformed box exactly the crop's size. Previous
              behaviour: the clip sat on the same view that carries the pan/zoom transform. */}
          <View style={s.clip} pointerEvents="none">
          <Image source={{ uri: imageUrl }} style={cropImageStyle(box, fit.cw, fit.ch)} resizeMode="stretch" />
          {fullImage ? null : (
            <DrawingMask plots={plots} cw={fit.cw} ch={fit.ch} scale={crop.w > 0 ? (fit.cw / crop.w) * imageW : 1} />
          )}
          <PlotLayer
            plots={plots}
            cw={fit.cw}
            ch={fit.ch}
            level={level}
            selectedId={selectedId}
            myPendingIds={myPendingIds}
            ownerSide={ownerSide}
            flaggedIds={flaggedIds}
          />
          </View>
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
  clip: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  viewport: { backgroundColor: colors.cream, overflow: 'hidden', width: '100%' },
  zoomCol: { position: 'absolute', right: 10, top: 10, gap: 8 },
  zoomBtn: {
    width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
});
