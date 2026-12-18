import React from 'react';
import { View, Text, Pressable, Image, StyleSheet } from 'react-native';
import { Building2 } from '../../icons';
import { colors } from '../../theme';
import { propertyCardShared } from './sharedStyles';
import PhotoCard from '../PhotoCard';
import CardActions from './CardActions';

// ─── Compact posted-property card (with expand toggle) ──────────────────────
// Marketplace-style property card for the Post view.
// - Draft (not yet posted): shows "Post to Group" (green) + "View Property".
// - Posted: shows a "LISTED" badge; "Post to Group" is faded/disabled during the
//   8h cooldown (shows remaining time), then re-enables.
// - Uploaded property (backed by a real project, i.e. item.projectId set): also
//   gets a "Join Group" action, because a project-backed card has a group room
//   to join. Lead/local cards have no project, so no Join button is drawn for
//   them rather than rendering a dead one.
function PostCard({ item, posted, cooldownLeftMs, posting, onPost, onView, onJoinGroup }: {
  item: {
    title?: string; subtitle?: string; price?: string; tags?: string[]; image?: string; fields?: Array<{ label: string; value: string }>;
    // Present on cards built from a real project (projectToDisplay); drives the plot layout preview.
    projectId?: string; slug?: string; propertyType?: string; projectType?: string;
    owner?: { id?: string } | null; coCaptains?: string[]; assignedAgent?: { id?: string } | null;
  };
  posted: boolean;
  cooldownLeftMs: number;
  posting: boolean;
  onPost: () => void | Promise<unknown>;
  onView: () => void;
  /** Opens the property's own group room. Optional: passed only for uploaded (project-backed) cards. */
  onJoinGroup?: () => void;
}) {
  // The card body opens the property details. The "Post to Group" button was
  // removed earlier (the whole card became the tap target) and the designer asked
  // for it back, so it sits under the card and calls the existing onPost logic
  // (repostProject / repostFromEntry / publishDraft), keeping the 8h cooldown.
  const [busy, setBusy] = React.useState(false);
  const cooling = posted && cooldownLeftMs > 0;
  const disabled = busy || posting || cooling;
  const hrs = Math.floor(cooldownLeftMs / 3600000);
  const mins = Math.ceil((cooldownLeftMs % 3600000) / 60000);
  const label = busy || posting ? 'Posting…'
    : cooling ? `Post again in ${hrs > 0 ? `${hrs}h ` : ''}${mins}m`
    : 'Post to Group';
  const handlePost = async () => {
    if (disabled) return;
    setBusy(true);
    try { await (onPost as () => unknown)(); } finally { setBusy(false); }
  };
  // Same reference photo card as the rest of the app.
  const usePhotoCard = true;
  if (usePhotoCard) {
    return (
      <View style={{ gap: 8 }}>
        <PhotoCard
          image={item.image || null}
          seed={item.title || 'post'}
          tag={`HOME IN TOWN · ${posted ? 'LISTED' : 'READY TO POST'}`}
          price={item.price || undefined}
          chips={(item.tags || []).slice(0, 3)}
          title={item.title || 'Property'}
          location={item.subtitle || undefined}
          imageHeight={170}
          plotImage={item.slug ? {
            slug: item.slug, projectId: item.projectId, name: item.title,
            propertyType: item.propertyType, projectType: item.projectType,
            owner: item.owner, coCaptains: item.coCaptains, assignedAgent: item.assignedAgent,
          } : undefined}
          onPress={onView}
          accessibilityLabel={`View ${item.title || 'property'} details`}
        />
        {/* Action row above the Post button, using the shared CardActions look
            the group-chat match cards already use. "View Details" reuses the
            existing onView (the View Property detail sheet) — no new state or
            handler. "Join Group" appears only for uploaded properties
            (onJoinGroup provided by the parent for project-backed cards). */}
        <CardActions
          tone="brand"
          actions={[
            ...(onJoinGroup ? [{ key: 'join', label: 'Join Group', icon: 'join' as const, onPress: onJoinGroup }] : []),
            { key: 'details', label: 'View Details', icon: 'details' as const, ghost: true, onPress: onView },
          ]}
        />
        <Pressable
          onPress={handlePost}
          disabled={disabled}
          style={({ pressed }) => [pd.postBtn, disabled && pd.postBtnDim, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          accessibilityLabel={`Post ${item.title || 'property'} to group`}
        >
          <Text style={pd.postBtnText}>{label}</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable
      style={({ pressed }) => [pd.card, pressed && { opacity: 0.9 }]}
      onPress={onView}
      accessibilityRole="button"
      accessibilityLabel={`View ${item.title || 'property'} details`}
    >
      <View style={pd.cardTop}>
        {item.image ? (
          <Image source={{ uri: item.image }} style={pd.cardThumb} resizeMode="cover" />
        ) : (
          <View style={propertyCardShared.cardIcon}><Building2 size={22} color={colors.brand} /></View>
        )}
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={[pd.badge, { backgroundColor: posted ? `${colors.greenText}18` : `${colors.brand}18` }]}>
              <Text style={[pd.badgeText, { color: posted ? colors.greenText : colors.brand }]}>{posted ? 'LISTED' : 'READY'}</Text>
            </View>
            <Text style={pd.cardTitle} numberOfLines={1}>{item.title || 'Property'}</Text>
          </View>
          {item.subtitle ? <Text style={pd.cardLoc} numberOfLines={1}>📍 {item.subtitle}</Text> : null}
        </View>
        {item.price ? <Text style={propertyCardShared.cardPrice}>{item.price}</Text> : null}
      </View>

      {/* Tags row (BHK / area / type) */}
      {item.tags && item.tags.length > 0 && (
        <View style={pd.tagsRow}>
          {item.tags.slice(0, 3).map((t, i) => (
            <View key={i} style={pd.tag}><Text style={pd.tagText} numberOfLines={1}>{t}</Text></View>
          ))}
        </View>
      )}

    </Pressable>
  );
}

// Kept named `pd` so the JSX body above is byte-identical to what it was inside
// GroupChatEmbedded.tsx. Each of these 16 keys was measured at exactly one
// reference, all of them in this component. cardIcon and cardPrice are NOT here:
// the parent's View Property detail sheet reads them too, so they live in
// sharedStyles.ts and are read through propertyCardShared above.
const pd = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: 'rgba(31,77,58,0.12)', padding: 12, gap: 10,
    shadowColor: colors.brand, shadowOpacity: 0.02, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 0,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardThumb: { width: 46, height: 46, borderRadius: 12, backgroundColor: colors.line },
  cardTitle: { fontSize: 14, fontWeight: '800', color: colors.brand },
  cardLoc: { fontSize: 11, color: colors.muted2, marginTop: 2 },
  // tags row (BHK / area / type)
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  tagText: { fontSize: 10, fontWeight: '700', color: colors.muted2, maxWidth: 140 },
  // actions row (Post to Group + View Property) — Lead Match mini-pill style.
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 },
  ctaMini: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line, shadowColor: colors.ink, shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  ctaMiniDim: { opacity: 0.5 },
  ctaMiniText: { fontSize: 11, fontWeight: '700', color: colors.ink },
  postBtn: { alignItems: 'center', justifyContent: 'center', height: 40, borderRadius: 12, backgroundColor: colors.brand },
  postBtnDim: { opacity: 0.5 },
  postBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  badgeText: { fontSize: 8.5, fontWeight: '800', letterSpacing: 0.3 },
});

export default PostCard;
