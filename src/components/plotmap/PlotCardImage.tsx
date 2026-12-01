// PlotCardImage: the image box of a property card, shared by every card that shows
// one (group PROPERTIES strip, Home / Projects / Marketplace PhotoCard, Project map
// carousel, Post-to-Group, Lead Match). See lib/plotCardImage.ts for the rules.
//
// Plots with a published map get a LIGHT static preview: the cropped drawing, the
// drawing mask and flat coloured polygons, with no labels, hatch pattern, gestures or
// transform. PlotMapCanvas (zoom / pan / labels) is far too heavy to mount once per
// card in a list. The map is fetched lazily when the card mounts (list items mount
// only near the viewport), cached and de-duplicated per slug, and queued at 3
// requests at a time. Everything else renders `children` (the card's own cover)
// inside the same box, so flats look exactly as before.
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Image, LayoutChangeEvent, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Polygon } from 'react-native-svg';
import { colors } from '../../theme';
import { useAuth } from '../../lib/authContext';
import { DrawingMask, fillFor } from './PlotMapCanvas';
import { loadPlotLayoutPayload, buildPlotLayoutPreview, type PlotLayoutPreview } from '../../lib/plotLayoutCard';
import { fitContent } from '../../lib/plotMapTransform';
import { cropAspect, cropImageStyle, cropPlots } from '../../lib/plotMapViewport';
import {
  LAYOUT_COMING_SOON_LABEL,
  canEditLayoutOf,
  cardImageMode,
  cardImageTarget,
  isPlotCard,
  previewChipText,
  throttledFetchPlotMap,
  type CardImageMode,
} from '../../lib/plotCardImage';

// Below this width the full "Available 33 / 33" chip would not fit the image box.
const NARROW_PX = 130;

type LoadState = { loading: boolean; preview: PlotLayoutPreview | null };

function usePlotCardPreview(slug: string | null | undefined, propertyType?: string | null, projectType?: string | null): LoadState & { plotLike: boolean } {
  const plotLike = isPlotCard({ propertyType, projectType });
  const [state, setState] = useState<LoadState>({ loading: plotLike && !!slug, preview: null });
  useEffect(() => {
    if (!plotLike || !slug) { setState({ loading: false, preview: null }); return; }
    let alive = true;
    setState({ loading: true, preview: null });
    loadPlotLayoutPayload(slug, propertyType, projectType, throttledFetchPlotMap)
      .then((payload) => { if (alive) setState({ loading: false, preview: buildPlotLayoutPreview(payload) }); })
      .catch(() => { if (alive) setState({ loading: false, preview: null }); });
    return () => { alive = false; };
  }, [plotLike, slug, propertyType, projectType]);
  return { ...state, plotLike };
}

const StaticPreview = memo(function StaticPreview({ preview, w, h }: { preview: PlotLayoutPreview; w: number; h: number }) {
  const box = preview.viewport;
  const plots = useMemo(() => cropPlots(preview.plots, box), [preview.plots, box]);
  const crop = useMemo(() => cropAspect(box, preview.imageW, preview.imageH), [box, preview.imageW, preview.imageH]);
  const fit = useMemo(() => fitContent(w, h, crop.w, crop.h), [w, h, crop]);
  if (!(fit.cw > 0) || !(fit.ch > 0)) return null;
  return (
    <View style={{ position: 'absolute', left: fit.ox, top: fit.oy, width: fit.cw, height: fit.ch, overflow: 'hidden' }} pointerEvents="none">
      <Image source={{ uri: preview.imageUrl }} style={cropImageStyle(box, fit.cw, fit.ch)} resizeMode="stretch" />
      <DrawingMask plots={plots} cw={fit.cw} ch={fit.ch} scale={crop.w > 0 ? (fit.cw / crop.w) * preview.imageW : 1} />
      <Svg width={fit.cw} height={fit.ch} viewBox={`0 0 ${fit.cw} ${fit.ch}`} style={StyleSheet.absoluteFill}>
        {plots.map((p) => {
          if (!p.poly || p.poly.length < 3 || p.kind !== 'plot') return null;
          const f = fillFor(p);
          return (
            <Polygon
              key={p.id}
              points={p.poly.map(([x, y]) => `${x * fit.cw},${y * fit.ch}`).join(' ')}
              fill={f.fill}
              fillOpacity={f.opacity}
              stroke={f.stroke}
              strokeWidth={0.8}
            />
          );
        })}
      </Svg>
    </View>
  );
});

export default function PlotCardImage({
  slug, projectId, name, propertyType, projectType, owner, coCaptains, assignedAgent,
  boxStyle, children, overlay, compact,
}: {
  slug?: string | null;
  projectId?: string | null;
  name?: string | null;
  propertyType?: string | null;
  projectType?: string | null;
  /** Only used to decide whether the viewer may open the Layout Editor (admin always may). */
  owner?: { id?: string } | null;
  coCaptains?: string[] | null;
  assignedAgent?: { id?: string } | null;
  /** Size / radius of the image box, exactly what the card's cover style was. */
  boxStyle?: StyleProp<ViewStyle>;
  /** The card's own cover content, drawn absolute-fill. Shown for flats and as the no-layout fallback. */
  children?: React.ReactNode;
  /** Badges the card draws on its image (e.g. "For Sale"); kept in every mode, under the tap layer. */
  overlay?: React.ReactNode;
  /** Force the short chip / tag text. Boxes narrower than NARROW_PX use it automatically. */
  compact?: boolean;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const { plotLike, loading, preview } = usePlotCardPreview(slug, propertyType, projectType);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const narrow = !!compact || (size.w > 0 && size.w < NARROW_PX);
  const mode: CardImageMode = cardImageMode({ plotLike, loading, preview });

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1 ? prev : { w: width, h: height }));
  };

  if (mode === 'cover') {
    return <View style={[s.box, boxStyle]}>{children}{overlay}</View>;
  }

  const canEditLayout = canEditLayoutOf(user as any, { owner, coCaptains, assignedAgent });
  const target = cardImageTarget(mode, { slug, projectId, name, canEditLayout });
  const open = () => { if (target) router.push(target as any); };

  return (
    <View style={[s.box, boxStyle]} onLayout={onLayout}>
      {mode === 'preview' && preview ? (
        <>
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.cream }]} />
          <StaticPreview preview={preview} w={size.w} h={size.h} />
        </>
      ) : (
        children
      )}
      {overlay}
      {mode === 'loading' ? <View style={s.skeleton} pointerEvents="none" /> : null}
      {mode === 'preview' && preview ? (
        <View style={s.chip} pointerEvents="none">
          <Text style={s.chipTxt} numberOfLines={1}>
            {previewChipText(preview.counts, narrow)}
          </Text>
        </View>
      ) : null}
      {mode === 'cover-tag' ? (
        <View style={s.tag} pointerEvents="none">
          <Text style={s.tagTxt} numberOfLines={1}>{narrow ? 'Layout soon' : LAYOUT_COMING_SOON_LABEL}</Text>
        </View>
      ) : null}
      {target ? (
        // Its own target over the whole image: a nested pressable takes the touch, so the
        // rest of the card keeps its tap (details / group). stopPropagation is not needed.
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={mode === 'preview' ? `${name || 'Property'} plot layout. Open plot map` : `${name || 'Property'} layout`}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { overflow: 'hidden' },
  skeleton: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(255,255,255,0.55)' },
  chip: {
    position: 'absolute', left: 6, bottom: 6, maxWidth: '92%',
    backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 10,
    paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderColor: colors.line,
  },
  chipTxt: { fontSize: 10, fontWeight: '800', color: colors.greenText },
  tag: {
    position: 'absolute', left: 6, bottom: 6, maxWidth: '92%',
    backgroundColor: 'rgba(23,35,58,0.62)', borderRadius: 10,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  tagTxt: { fontSize: 9.5, fontWeight: '700', color: '#FFFFFF' },
});
