import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, Image, Linking } from 'react-native';
import {
  Building2, MapPin, BadgeCheck, CheckCircle2, ChevronDown, ChevronUp, FileText,
  ArrowRight, Home, Maximize, BedDouble, Calendar, XCircle,
} from '../../icons';
import { siteVisitCardView } from '../../lib/groupChat/siteVisitCard';
import { siteVisitRequestView } from '../../lib/groupChat/siteVisitRequestCard';
import SiteVisitRequestCard from './SiteVisitRequestCard';
import type { GroupMessage, InventoryCard } from '../../lib/api';
import { fetchPublicProjectsRaw } from '../../lib/api';
import { colors } from '../../theme';
import { useToast } from '../Toast';
import { messageClock, fmtPrice } from '../../lib/groupChat/formatting';
import { cleanAreaText } from '../../lib/displayText';
// Decision 2b: no fake stock photos. The friend's version imported photoFor()
// from lib/propertyPhotos to fill an empty cover with a random bundled photo;
// that is misleading in a real-estate app, so we never port propertyPhotos.ts
// and instead render this neutral peach/cream tile at the photo slot.
import PropertyCoverPlaceholder from '../PropertyCoverPlaceholder';
import { isProjectSummaryMessage } from '../../lib/groupChat/messages';
import { unitStatusMeta } from '../../lib/groupChat/unitSummaries';
import { isSafeHttpUrl } from '../../lib/safeUrl';
import type { UnitDayGroup } from '../../lib/groupChat/unitSummaries';
import Tag from './Tag';
import CardActions from './CardActions';
import PostedCardActions from './PostedCardActions';
import { cardChatMode } from '../../lib/groupChat/cardChats';
import GroupMatchCard from './GroupMatchCard';
import VisitingCardBubble from './VisitingCardBubble';
// Legacy text-format shared cards (older clients posted the card as plain text);
// new cards still go through our server-built visitingCard bubble above.
import SharedVisitingCard, { parseVisitingCardText } from './SharedVisitingCard';

import BubbleShell from './BubbleShell';
import { senderColor as brokerColor } from '../../lib/groupChat/senderStyle';
import { cardProjectIdOf, inventoryCardKind } from '../../lib/groupChat/inventoryCardKind';
// brokerColor (the stable per-user colour hash) moved to lib/groupChat/senderStyle
// so the chat avatar and sender name share it; same palette, same output.

// ── Message bubble ──
// Memoised: without this, every keystroke in the composer (whose state lives in
// GroupChatEmbedded) re-rendered every visible bubble in the thread.
const MessageBubble = React.memo(function MessageBubble({ 
  msg, meId, onInterested, onPropertyViewDetails, onPropertyCall, onJoinPropertyGroup, onPreviewMatch, onDeleteMessage, canModerate, projectId, highlighted, groupProjectIds, onOpenCard, onCardChat, canAcceptSiteVisit, onAcceptSiteVisit,
  unitDay, unitDayExpanded, setExpandedUnitDates, variant = 'classic', showHeader = true, isLastInRun = true
}: {
  msg: GroupMessage; 
  meId: string; 
  onInterested: (projectId: string, messageId: string) => void;
  onPropertyViewDetails: (projectId: string, fallback?: InventoryCard, sourceMessageId?: string) => void;
  onPropertyCall: (projectId: string, fallbackNumber?: string, posterPhone?: string) => void;
  onJoinPropertyGroup: (projectId: string) => void;
  onPreviewMatch: (match: any) => void;
  onDeleteMessage: (msg: GroupMessage) => void;
  /** True when this user may remove other people's media in this room. */
  canModerate: boolean;
  projectId: string;
  highlighted: boolean;
  /** projectIds that have their own group. Optional: when absent every linked card is treated as having one. */
  groupProjectIds?: Set<string>;
  /**
   * Card tap. When provided the host decides what a tap does (open the group if
   * joined, else the Join Group page). When absent the card keeps its previous
   * behaviour of joining/opening straight away via onJoinPropertyGroup.
   */
  onOpenCard?: (projectId: string, inv: InventoryCard, msgId: string) => void;
  /**
   * Chats action on Posted cards (universal room only). Absent = no Chats button,
   * which is the previous behaviour. Must be a stable callback so the memo holds.
   */
  onCardChat?: (messageId: string, own: boolean, title: string) => void;
  /** True when the viewer holds the Picker role in this room, so a pending site visit request shows Accept. */
  canAcceptSiteVisit?: boolean;
  /** Accepts a site visit request. Must be a stable callback so the memo holds. */
  onAcceptSiteVisit?: (requestId: string) => Promise<void> | void;
  /**
   * This message's day group, present ONLY on the first unit_update of a local
   * day; every later one gets undefined and renders nothing. Built once by the
   * parent (buildUnitDayGroups), never derived here — see the parent's memo.
   */
  unitDay?: UnitDayGroup;
  /** Whether this bubble's own day is expanded. A boolean, not the whole Set. */
  unitDayExpanded: boolean;
  /** Toggle a date's expanded state (a useState setter, so already stable). */
  setExpandedUnitDates: React.Dispatch<React.SetStateAction<Set<string>>>;
  /**
   * 'chat' = WhatsApp-style rows (universal room only). 'classic' (default) renders
   * exactly as before, so project / builder / area rooms are untouched.
   */
  variant?: 'classic' | 'chat';
  /** Chat variant: first message of a run from one sender (shows avatar + name). Primitive on purpose, so the memo holds. */
  showHeader?: boolean;
  /** Chat variant: last message of a run (gets the tail corner). */
  isLastInRun?: boolean;
}) {
  // Toast context moved inside MessageBubble to avoid breaking memo on every
  // parent render. The ToastProvider returns { show, success, error } where
  // each method is stable (useCallback), but the wrapper object is created
  // fresh each render, so passing it as a prop broke memoization.
  const toast = useToast();
  const isMe = msg.sender.id === meId;
  const chat = variant === 'chat';
  // Same expression the inventory branch used for its verified tick. Computed
  // without hooks, so it is safe above the early returns below.
  const senderVerified = msg.sender.isVerified === true || msg.sender.verificationStatus?.builder === 'verified';
  // Wraps a body in the chat row layout. A plain function, not a component, and
  // no hooks, so nothing is added above the hook-bearing inventory branch.
  const shell = (children: React.ReactNode, extra: { mode?: 'bubble' | 'card'; time?: string; tight?: boolean; onLongPress?: () => void; hint?: string } = {}) => (
    <BubbleShell
      isMe={isMe}
      showHeader={showHeader}
      isLastInRun={isLastInRun}
      senderId={msg.sender.id}
      senderName={msg.sender.name}
      avatarUrl={msg.sender.profilePictureUrl}
      verified={senderVerified}
      mode={extra.mode}
      time={extra.time}
      tight={extra.tight}
      onLongPress={extra.onLongPress}
      accessibilityHint={extra.hint}
    >
      {children}
    </BubbleShell>
  );

  if (msg.messageType === 'system') {
    // Was `msg.content?.startsWith('📋 Project:')`, which matched nothing — the
    // server's first line is `📋 <projectName>`. See isProjectSummaryMessage for
    // why BOTH the flag and the `^📋` fallback are needed, and for the list of
    // system messages that deliberately keep rendering.
    if (isProjectSummaryMessage(msg)) return null;
    return <Text style={mbs.system}>{msg.content}</Text>; // chat variant: same centred grey pill, spacing comes from the row wrapper
  }

  // Unit status auto-message (server posts it on every PATCH that changes a
  // status). Without this branch it fell through to a plain text bubble that
  // One compact summary pill per local day of unit updates, tap to expand.
  //
  // Previous behaviour, in two layers of wrong:
  //  1. Before the summaries, EVERY unit_update drew its own pill — 20 updates
  //     meant 20 pills ("A101 · Booked", "A102 · Vacant", …) flooding the thread.
  //  2. The first summary attempt then computed the grouping HERE: each bubble
  //     filtered the whole `messages` array to find its day-mates and to decide
  //     whether it was that day's first. That is O(n²) over the thread, redone on
  //     every render of every memoised bubble, so one composer keystroke re-ran
  //     the lot. It also keyed on UTC dates — see localDateKey.
  // The grouping now arrives as a prop from one memo in the parent.
  //
  // The `&& msg.unitUpdate` conjunct stays (design review #3): a malformed
  // unit_update with no payload must keep falling through to a plain text bubble
  // rather than being swallowed here.
  if (msg.messageType === 'unit_update' && msg.unitUpdate) {
    // No group means this is not the day's first update; it is already counted in
    // that day's pill. Same visible result as the old `isFirst` check, without
    // the scan.
    if (!unitDay) return null;

    return (
      <View style={mbs.unitDaySummary}>
        {/* Summary pill */}
        <Pressable
          onPress={() => {
            setExpandedUnitDates(prev => {
              const next = new Set(prev);
              if (next.has(unitDay.dateKey)) next.delete(unitDay.dateKey);
              else next.add(unitDay.dateKey);
              return next;
            });
          }}
          style={mbs.unitDayPill}
          accessibilityRole="button"
          accessibilityLabel={`Unit updates for ${unitDay.dateLabel}. Tap to ${unitDayExpanded ? 'collapse' : 'expand'}`}
        >
          <Text style={mbs.unitDayLabel}>{unitDay.dateLabel}:</Text>
          <View style={mbs.unitDayStats}>
            {unitDay.segments.map(p => (
              <View key={p.key} style={mbs.unitDaySeg}>
                <View style={[mbs.unitDot, { backgroundColor: p.color, marginRight: 4 }]} />
                <Text style={mbs.unitDayStatText}>
                  <Text style={{ fontWeight: '700' }}>{p.count}</Text> {p.label}
                </Text>
              </View>
            ))}
          </View>
          {/* marginLeft here, not a `gap` on the pill — see mbs.unitDayPill. */}
          {unitDayExpanded
            ? <ChevronUp size={16} color={colors.muted} style={{ marginLeft: 6 }} />
            : <ChevronDown size={16} color={colors.muted} style={{ marginLeft: 6 }} />}
        </Pressable>
        
        {/* Expanded list */}
        {unitDayExpanded && (
          <View style={mbs.unitDayExpanded}>
            {unitDay.items.map((m, i) => {
              const u = m.unitUpdate!;
              // unitStatusMeta, not statusMeta: an unknown status key must show
              // its own name, not be relabelled "Vacant" (design review #8).
              const meta = unitStatusMeta(u.toStatus);
              return (
                <Pressable
                  key={`${m.id}-${i}`}
                  onPress={() => u.project && onPropertyViewDetails(u.project)}
                  style={mbs.unitExpandedItem}
                  accessibilityRole="button"
                >
                  <View style={[mbs.unitDot, { backgroundColor: meta.color }]} />
                  <Text style={mbs.unitExpandedText} numberOfLines={1}>
                    <Text style={{ fontWeight: '700' }}>{u.label}</Text>
                    {' · '}
                    <Text style={{ fontWeight: '700', color: meta.color }}>{meta.label}</Text>
                    {u.updatedByName ? ` · by ${u.updatedByName}` : ''}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  // Site visit arrival / completion, posted BY THE SERVER when an agent's phone
  // crosses the project geofence and again once they have dwelled there.
  //
  // Previous behaviour: the collaborator's build had the CLIENT post this as
  // `messageType: 'text'` with an emoji blob in `content`. That could not be
  // styled, filtered or counted, and any client could forge it. The snapshot now
  // comes from the server (GroupMessage.siteVisit), so the card cannot be faked
  // and stays readable after the lead is renamed or the project edited.
  //
  // Same `&& msg.siteVisit` conjunct as unit_update above: a malformed payload
  // must keep falling through to a plain text bubble rather than vanishing here.
  //
  // Four kinds now: scheduled, arrived, completed, cancelled (the view-model is
  // lib/groupChat/siteVisitCard.ts). A kind this build does not know yields a null
  // view, so the message falls through to the plain text bubble (the server's
  // `content`) instead of drawing a wrong card. Client names are first-name only.
  const siteVisitView = msg.messageType === 'site_visit' ? siteVisitCardView(msg.siteVisit) : null;
  if (msg.messageType === 'site_visit' && msg.siteVisit && siteVisitView) {
    const sv = msg.siteVisit;
    const view = siteVisitView;
    // Palette per the established card spec: white card on colors.line with brand
    // accents. Completed keeps the green tick and cancelled the red cross because,
    // like the status pills, they carry meaning.
    const accent = view.tone === 'done' ? colors.greenText : view.tone === 'cancelled' ? colors.redText : colors.brand;
    const done = view.tone === 'done';
    const stamp = view.kind === 'completed' ? sv.completedAt : view.kind === 'arrived' ? sv.arrivedAt : undefined;
    const when = messageClock(stamp || msg.createdAt);

    return (
      <View style={[mbs.cardWrap, { alignSelf: 'center' }]}>
        <Pressable
          onPress={() => sv.project && onPropertyViewDetails(sv.project)}
          style={mbs.visitCard}
          accessibilityRole="button"
          accessibilityLabel={view.accessibility}
        >
          <View style={mbs.visitHeaderRow}>
            {done
              ? <CheckCircle2 size={15} color={accent} />
              : view.tone === 'cancelled'
                ? <XCircle size={15} color={accent} />
                : view.kind === 'scheduled'
                  ? <Calendar size={15} color={accent} />
                  : <MapPin size={15} color={accent} />}
            <Text style={[mbs.visitTag, { color: accent }]} numberOfLines={1}>{view.tag}</Text>
            {when ? <Text style={mbs.visitClock}>{when}</Text> : null}
          </View>

          <Text style={mbs.visitProject} numberOfLines={1}>{view.project}</Text>
          <Text style={mbs.visitSub} numberOfLines={2}>{view.sub}</Text>

          {view.when ? <Text style={[mbs.visitDwell, { color: accent }]}>{view.when}</Text> : null}
          {/* `dwellMinutes` is undefined when the server never measured a dwell,
              which is NOT the same as a 0-minute visit — so the line is omitted
              rather than printing "0 min on site". */}
          {view.dwell ? <Text style={[mbs.visitDwell, { color: accent }]}>{view.dwell}</Text> : null}
        </Pressable>
      </View>
    );
  }

  // Site visit request: a member booked a visit to a property. Server-built (GroupMessage.siteVisitRequest),
  // posted in the builder group and the property group; a Picker taps Accept and the card is updated in
  // place. Without a request id the view is null and the message falls through to the plain text bubble.
  if (msg.messageType === 'site_visit_request' && msg.siteVisitRequest) {
    const reqView = siteVisitRequestView(msg.siteVisitRequest, !!canAcceptSiteVisit, meId);
    if (reqView) {
      return (
        <SiteVisitRequestCard
          view={reqView}
          onAccept={canAcceptSiteVisit ? onAcceptSiteVisit : undefined}
          onOpenProperty={onPropertyViewDetails ? (pid) => onPropertyViewDetails(pid) : undefined}
        />
      );
    }
  }

  // Project announcement. GroupMessage has supported this type on the server for
  // a while, but MessageBubble had NO branch, so an announcement rendered as a
  // stray grey text bubble. site_visit is deliberately not being left in the same
  // state, so the gap is closed in the same change.
  //
  // Minimal and honest: the snapshot carries far more (cover image, price, BHK,
  // RERA, builder identity) but only the title, location and a tap-through are
  // drawn, rather than inventing a richer card than anyone asked for.
  if (msg.messageType === 'project_announcement' && msg.projectAnnouncement) {
    const pa = msg.projectAnnouncement;
    const where = [pa.location, pa.city].filter(Boolean).join(', ');

    return (
      <View style={[mbs.cardWrap, { alignSelf: 'center' }]}>
        <Pressable
          onPress={() => pa.project && onPropertyViewDetails(pa.project)}
          style={mbs.visitCard}
          accessibilityRole="button"
          accessibilityLabel={`Project ${pa.projectName || 'announcement'}. Tap to open the project.`}
        >
          <View style={mbs.visitHeaderRow}>
            <Building2 size={15} color={colors.brand} />
            <Text style={[mbs.visitTag, { color: colors.brand }]} numberOfLines={1}>New project</Text>
            <Text style={mbs.visitClock}>{messageClock(msg.createdAt)}</Text>
          </View>
          <Text style={mbs.visitProject} numberOfLines={1}>{pa.projectName || 'Project'}</Text>
          {where ? <Text style={mbs.visitSub} numberOfLines={1}>{where}</Text> : null}
        </Pressable>
      </View>
    );
  }

  // Visiting card shared by a member (builder/project rooms). Rendered by its own
  // memoised child, which keeps its sheet state, so this bubble gains no props
  // and no inline hooks. Same `&& payload` conjunct as the other typed branches:
  // a card message with no snapshot falls through to the text bubble, which
  // shows the server's "📇 Visiting card: <name>" content.
  if (msg.messageType === 'visiting_card' && msg.visitingCard) {
    return <VisitingCardBubble msg={msg} isMe={isMe} />;
  }

  if (msg.messageType === 'inventory_card' && msg.inventoryCard) {
    const inv = msg.inventoryCard;
    // AI Match Found card — posted from the private AI Assist for the whole group.
    // This is a matching RESULT, so it carries the same two actions as a match
    // row. It previously returned with no actions at all, which meant a shared
    // match could be seen but not opened or joined. No Call: these cards are
    // posted by the sharer, not the property owner, so there is no poster phone.
    if (inv.aiMatch) {
      const matchRef = inv.project;
      const matchProjectId = typeof matchRef === 'string'
        ? matchRef
        : String(matchRef?._id || matchRef?.id || projectId || '');

      return (
        <View style={[mbs.cardWrap, { alignSelf: chat && isMe ? 'flex-end' : 'flex-start' }]}>
          {/* Warm-port (decision 1a): was a solid brandTint card. The reference
              reskins match cards to a warm cream surface on a soft beige border;
              the brand-orange accent stays on the label, and the Join Group /
              View Details actions are unchanged. */}
          <View style={[mbs.card, { backgroundColor: '#FFFFFF', borderColor: colors.line }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={[mbs.cardTag, { color: colors.brand }]}>🎯 AI Match Found · {msg.sender.name}</Text>
              {inv.score ? <Text style={[mbs.cardTag, { color: colors.brand }]}>{Math.round(inv.score)}%</Text> : null}
            </View>
            <Text style={mbs.cardMain}>{inv.projectName || 'Project'}</Text>
            {(inv.area || inv.city) ? <Text style={mbs.cardSub}>📍 {[inv.area, inv.city].filter(Boolean).join(', ')}</Text> : null}

            <CardActions
              tone="brand"
              actions={[
                { key: 'details', label: 'View Details', icon: 'details', ghost: true, onPress: () => onPropertyViewDetails(matchProjectId, inv) },
                { key: 'join', label: 'Join Group', icon: 'join', onPress: () => onJoinPropertyGroup(matchProjectId) },
              ]}
            />
          </View>
        </View>
      );
    }

    
    // Compact universal-group inventory card. All values below come from the
    // stored card/project — no raw AI questionnaire and no role-based guesses.
    const senderName = msg.sender.name || 'Unknown';
    const isVerified = msg.sender.isVerified === true ||
      msg.sender.verificationStatus?.builder === 'verified';

    // Highlight animation for auto-scroll-to-message
    // Lazy initialization ensures Animated.Value is created only once, not on
    // every render. The previous pattern (useRef(new Animated.Value(0)).current)
    // ran the initializer every time the component rendered.
    const highlightAnimRef = useRef<Animated.Value | null>(null);
    if (!highlightAnimRef.current) {
      highlightAnimRef.current = new Animated.Value(0);
    }
    const highlightAnim = highlightAnimRef.current;

    useEffect(() => {
      // Only animate when highlighted becomes true. Without this guard, the
      // animation would restart whenever highlighted changed (even false→false),
      // or if a different message was highlighted mid-animation, causing a flash.
      if (highlighted) {
        Animated.sequence([
          Animated.timing(highlightAnim, { toValue: 1, duration: 300, useNativeDriver: false }),
          Animated.timing(highlightAnim, { toValue: 1, duration: 1900, useNativeDriver: false }),
          Animated.timing(highlightAnim, { toValue: 0, duration: 300, useNativeDriver: false }),
        ]).start();
      }
    }, [highlighted, highlightAnim]);

    const bgColor = highlightAnim.interpolate({
      inputRange: [0, 1],
      // Warm-port: resting colour is the card's own cream (opaque) instead of a
      // transparent amber, so the reskinned card always reads as a filled cream
      // surface; the amber highlight fades in on top for the scroll-to animation.
      outputRange: ['rgba(255, 255, 255, 0.78)', 'rgba(231, 240, 234, 0.95)'],
    });

    // Actions must use the card's stable project id. Falling back to the active
    // room project made every universal-room card use an empty id, and made every
    // project-room card act on the room project even when it represented
    // something else.
    const projectRef = inv.project;
    const cardProjectId = cardProjectIdOf(projectRef, projectId);

    // Populated project (present on cards that reference a real project) gives
    // the card a cover image and a reliable name.
    const projObj = typeof projectRef === 'object' && projectRef ? projectRef : undefined;
    const coverUrl = projObj?.media?.coverImage?.url || '';
    const title = inv.projectName || projObj?.projectName || 'Property';

    // Only look the project up when the card itself lacks data worth showing.
    const needsProjectData = !!cardProjectId && (
      !inv.priceRange?.min || !(inv.bhkOptions || []).filter(Boolean).length ||
      !inv.propertyType || !(inv.area || inv.city)
    );
    const [projectFallback, setProjectFallback] = useState<any>(null);
    useEffect(() => {
      if (!needsProjectData) return;
      let alive = true;
      (async () => {
        try {
          const list = await fetchPublicProjectsRaw();
          const hit = (list || []).find((p: any) => String(p?._id || p?.id) === cardProjectId);
          if (alive && hit) setProjectFallback(hit);
        } catch { /* leave the card as-is; the fallback is best-effort */ }
      })();
      return () => { alive = false; };
    }, [needsProjectData, cardProjectId]);

    const price = inv.priceRange?.min ? fmtPrice(inv.priceRange.min * 100000) : '';
    const priceMax = inv.priceRange?.max ? fmtPrice(inv.priceRange.max * 100000) : '';
    const priceText = price && priceMax && priceMax !== price ? `${price} – ${priceMax}` : price;

    // Older cards sometimes stored "1000 sqft" in `area` even though the schema
    // called that field a locality. Detect it so the UI puts it on the details
    // line instead of rendering "📍 1000 sqft, Nagpur".
    const areaLooksLikeSize = !!inv.area && /\d[\d,.]*\s*(?:sq\.?\s*ft|sqft|acre)/i.test(inv.area);
    const locality = areaLooksLikeSize ? '' : (inv.area || '');
    const location = [locality, inv.city].filter(Boolean).join(', ');
    // Previous behaviour: `inv.carpetAreaRange || ...` kept a literal "undefined"
    // string (it is non-empty, so `||` did not fall through), and the `!!areaText`
    // guards in the JSX below passed on it — so the peach info pill read
    // "undefined". cleanAreaText collapses those placeholders to '' so the pill is
    // omitted. The size-in-locality fallback (inv.area) is sanitised the same way.
    const areaText = cleanAreaText(inv.carpetAreaRange) || (areaLooksLikeSize ? cleanAreaText(inv.area) : '');
    const bhk = inv.bhkOptions?.filter(Boolean).join(' / ') || '';
    const propertyType = inv.propertyType || '';

    // Warm-port: the old single "💰 price | area | type" money line is gone. The
    // reference shows the price large on its own (propertyPrice) and the area in
    // the peach info pill, so priceText and areaText are consumed directly in the
    // JSX below. propertyType / bhk are no longer drawn on the compact card; they
    // stay computed above for the detail sheet / future use.

    const possessionLabel = inv.possessionStatus === 'ready' ? 'Ready' :
      inv.possessionStatus === '6months' ? '6 Months' :
      inv.possessionStatus === '1year' ? '1 Year' :
      inv.possessionStatus === '2year+' ? '2+ Years' :
      inv.possessionStatus ? String(inv.possessionStatus).replace(/[-_]/g, ' ') : '';

    const urgencyLabel = inv.urgency === 'urgent' ? 'Urgent' :
      inv.urgency === 'very_urgent' ? 'Very Urgent' : '';
    // Previously a "Normal Urgency" pill was always drawn; it carried no information,
    // so normal urgency now renders nothing.

    const extraTags = [
      inv.bankLoanAvailable ? '🏦 Loan' : '',
      inv.commissionPercent ? `💼 ${inv.commissionPercent}%` : '',
    ].filter(Boolean);

    // Photo-count badge ("1/N") shown on the thumbnail. N is the real gallery
    // size (+ cover) when the populated project carried its gallery. If the card
    // has no populated project or no gallery, no badge is drawn rather than
    // printing "1/1" for a project that actually has many photos. This never
    // invents a photo — the badge only appears when a real cover exists.
    // `galleryImages` is one of the optional wire fields the project type does
    // not always declare (inv.project is a union whose lighter arm only carries
    // media.coverImage), so it is read through a cast — the same pattern the rest
    // of the file uses for such fields. Never fabricates: no cover → no badge.
    const galleryArr = (projObj?.media as any)?.galleryImages;
    const galleryCount = Array.isArray(galleryArr) ? galleryArr.length : 0;
    const photoCount = coverUrl ? (galleryCount > 0 ? galleryCount + 1 : 1) : 0;

    // The whole card is the tap target and opens the property's own group.
    // It used to carry three buttons (View Details / Join Group / Call); the
    // product now wants one card, one action. Details (grid, gallery, brochure)
    // and the project's Call number are one tap away inside that group. A card
    // not linked to a real project has no group to open, so it falls back to
    // its own detail view instead of a dead tap.
    const openCard = () => {
      if (onOpenCard) onOpenCard(cardProjectId, inv, msg.id);
      else if (cardProjectId) onJoinPropertyGroup(cardProjectId);
      else onPropertyViewDetails('', inv, msg.id);
    };

    // Green photo card (shared with Projects / Marketplace). Previously a
    // thumbnail-beside-info peach card; the app now uses one card look
    // everywhere. Tap behaviour is unchanged: it still opens the property's
    // own group via openCard. Every field falls back from the posted card, to
    // the linked project, to the poster's description text, and is never invented.
    // Previous behaviour: `po` was only the populated project. The backend
    // populates inventoryCard.project with just `projectName slug media`, so for
    // project-type cards whose snapshot was thin (e.g. posted by the designer's
    // build) price, BHK, type and location all came out empty. `projectFallback`
    // is filled from the shared /public/projects cache (no new request) and sits
    // UNDER whatever the card or the populated project already carries.
    const po: any = { ...(projectFallback || {}), ...(projObj || {}) };
    const desc = (inv.description || '').replace(/\s+/g, ' ').trim();
    const firstLine = (inv.description || '').trim().split(/\n/)[0] || '';
    const rentHinted = /\b(rent|rental|lease|kiraya|किराया)\b/i.test(inv.description || '');

    const rawType = String(
      propertyType || po.propertyType || po.category ||
      (desc.match(/\b(flat|apartment|plot|land|villa|bungalow|row ?house|shop|office|commercial|penthouse|studio)\b/i)?.[1] || '')
    );
    const typeLabel = (() => {
      const t = rawType.toLowerCase();
      if (!t) return '';
      if (/flat/.test(t)) return 'Flat';
      if (/apart/.test(t)) return 'Apartment';
      if (/plot|land/.test(t)) return 'Plot';
      if (/villa|bungalow|row/.test(t)) return 'Villa';
      if (/shop|office|commercial/.test(t)) return 'Commercial';
      return rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase();
    })();
    // A card linked to a project opens that project's group, so it shows the
    // project name; an unlinked posted card shows its type. groupProjectIds is
    // optional so existing callers keep the linked-card behaviour.
    const hasGroup = inventoryCardKind(cardProjectId, groupProjectIds) === 'uploaded';
    const projectLabel = String(inv.projectName || po.projectName || '').trim();
    const heading = (hasGroup && projectLabel) ? projectLabel : (typeLabel || projectLabel || 'Property');

    const bhkText = (inv.bhkOptions || []).filter(Boolean).join(', ')
      || (po.configuration?.bhkOptions || []).filter(Boolean).join(', ')
      || (() => { const m = desc.match(/(\d(?:\.\d)?)\s*bhk/i); return m ? `${m[1]} BHK` : ''; })();
    const areaShown = areaText
      || cleanAreaText(po.configuration?.carpetAreaRange)
      || (() => { const m = desc.match(/(\d[\d,.]*)\s*(?:sq\.?\s*ft|sqft|sq\.?\s*feet)/i); return m ? `${m[1]} sq.ft` : ''; })();
    const locShown = location || [po.location, po.city].filter(Boolean).join(', ');

    const priceRupees = (() => {
      if (inv.priceRange?.min) return inv.priceRange.min * 100000;
      if (po.pricing?.startingPrice) return Number(po.pricing.startingPrice) || 0;
      const m = desc.match(/(\d+(?:\.\d+)?)\s*(cr|crore|crores|l|lac|lacs|lakh|lakhs)\b/i);
      if (!m) return 0;
      return parseFloat(m[1]) * (/^c/i.test(m[2]) ? 10000000 : 100000);
    })();
    const priceShown = priceText || (priceRupees ? fmtPrice(priceRupees) : '');
    const perSqft = (() => {
      if (!priceRupees || !areaShown) return '';
      const nums = areaShown.replace(/,/g, '').match(/\d+(?:\.\d+)?/g)?.map(Number).filter(n => n > 0) || [];
      if (!nums.length) return '';
      const avg = nums.reduce((sum, n) => sum + n, 0) / nums.length;
      if (avg < 50) return '';
      const psf = Math.round(priceRupees / avg);
      return psf >= 50 ? `₹${psf.toLocaleString('en-IN')}/sq.ft` : '';
    })();

    const statusShown = possessionLabel === 'Ready' ? 'Ready to Move'
      : possessionLabel ? `${possessionLabel} Possession`
      : (() => {
          const st = String(po.projectStatus || '').toLowerCase();
          if (/ready|move/.test(st)) return 'Ready to Move';
          if (/construct/.test(st)) return 'Under Construction';
          if (/launch/.test(st)) return 'Pre Launch';
          return '';
        })();

    // Loan / commission / urgency are meaning-bearing, so they stay on the card
    // as a footer line under the price.
    const extras = [
      inv.bankLoanAvailable ? 'Bank Loan' : '',
      inv.commissionPercent ? `${inv.commissionPercent}% Commission` : '',
      urgencyLabel,
    ].filter(Boolean).join(' · ');

    // Lead Match layout (item 1): the designer's code (7fa6f69) renders slim
    // cards, an "uploaded property" card for project-linked posts and a lighter
    // "posted" card otherwise, instead of the full-width photo card this used to
    // return. That matches the confirmed 2nd screenshot layout, so we follow her
    // card shapes. Her cards printed only inv.priceRange / bhkOptions, which is why
    // project-type posts came out as a bare name; every field here goes through
    // the chain above (card -> project -> description text), and the flat/plot
    // type is added to the BHK line so type, BHK, price and location all show
    // whenever the data exists.
    const bubbleName = (hasGroup && projectLabel) ? projectLabel : (projectLabel || heading);
    const specLine = [typeLabel, bhkText, areaShown].filter(Boolean).join('  |  ');
    const showTick = isVerified;
    const bubbleSender = senderName !== 'Unknown' ? senderName : '';

    if (hasGroup && !!cardProjectId) {
      // Previous behaviour: upWrap was hard-coded flex-end, so EVERY uploaded card
      // sat on the right, even other people's. The chat variant lets the shell
      // align by sender and drops the in-card broker row (the shell shows the
      // name + avatar above the card instead). No cover photo, by decision.
      const upNode = (
        <Animated.View style={[chat ? mbs.upWrapChat : mbs.upWrap, { backgroundColor: bgColor }]}>
          <Pressable onPress={openCard} accessibilityRole="button" accessibilityLabel={`${bubbleName}. Open property group`} style={mbs.upCard}>
            {!!bubbleSender && !chat && (
              <View style={mbs.upBrokerRow}>
                <Text style={mbs.upBroker} numberOfLines={1}>{bubbleSender}</Text>
                {showTick && <BadgeCheck size={14} color={colors.verifiedBlue} />}
              </View>
            )}
            <Home size={80} color="rgba(49,85,231,0.09)" style={mbs.upWatermark} />
            {!!bubbleName && <Text style={mbs.upName} numberOfLines={2}>{bubbleName}</Text>}
            {!!locShown && (
              <View style={mbs.upLocRow}>
                <MapPin size={14} color={colors.brand} />
                <Text style={mbs.upLoc} numberOfLines={1}>{locShown}</Text>
              </View>
            )}
            {!!specLine && (
              <View style={mbs.upLocRow}>
                <BedDouble size={14} color={colors.brand} />
                <Text style={mbs.upLoc} numberOfLines={1}>{specLine}</Text>
              </View>
            )}
            {!!statusShown && <Text style={mbs.upStatus} numberOfLines={1}>{statusShown}</Text>}
            <View style={mbs.upBottomRow}>
              {!!priceShown && <Text style={mbs.upPrice} numberOfLines={1}>{priceShown}</Text>}
            </View>
            {!!extras && <Text style={mbs.upExtras} numberOfLines={1}>{extras}</Text>}
            {/* Both actions on every linked card (matching GroupMatchCard): the
                card body opens the group, but the buttons spell the two intents
                out — View Property (ghost) opens the detail sheet, Join Group
                (solid) goes straight into the property's group. Previously this
                branch had only an inline "View Property" pill and no Join Group
                button, so the tap-the-card behaviour was undiscoverable. */}
            <CardActions
              tone="brand"
              actions={[
                { key: 'details', label: 'View Property', icon: 'details', ghost: true, onPress: () => onPropertyViewDetails(cardProjectId, inv, msg.id) },
                { key: 'join', label: 'Join Group', icon: 'join', onPress: () => onJoinPropertyGroup(cardProjectId) },
              ]}
            />
          </Pressable>
        </Animated.View>
      );
      return chat ? shell(upNode, { mode: 'card' }) : upNode;
    }

    // Posted card (no project, or a project with no group): View Details only.
    // Chat variant: width comes from the shell and the broker row is dropped for
    // the same reason as above.
    // Chats is offered only here (never on the Uploaded card above) and only in the
    // chat variant with a live sender; see cardChatMode. Plain function, no hooks.
    const chatMode = cardChatMode({ chatVariant: chat, kind: 'posted', senderId: msg.sender.id, meId, hasHandler: !!onCardChat });
    const postNode = (
      <Animated.View style={[chat ? mbs.propCardWrapChat : (isMe ? mbs.propCardWrapMe : mbs.propCardWrapThem), { backgroundColor: bgColor, borderRadius: 14 }]}>
        <Pressable onPress={openCard} accessibilityRole="button" accessibilityLabel={`${bubbleName}. View details`} style={mbs.propCard}>
          <View style={{ gap: 3, minWidth: 0 }}>
            {!!bubbleSender && !chat && (
              <View style={mbs.propBrokerRow}>
                <Text style={[mbs.propBroker, { color: brokerColor(msg.sender.id || bubbleSender) }]} numberOfLines={1}>{bubbleSender}</Text>
                {showTick && <BadgeCheck size={12} color={colors.verifiedBlue} />}
              </View>
            )}
            {!!bubbleName && <Text style={mbs.propName} numberOfLines={2}>{bubbleName}</Text>}
            {!!locShown && (
              <View style={mbs.propLocRow}>
                <MapPin size={11} color={colors.brand} />
                <Text style={mbs.propLoc} numberOfLines={1}>{locShown}</Text>
              </View>
            )}
            {!!specLine && (
              <View style={mbs.propLocRow}>
                <BedDouble size={11} color={colors.brand} />
                <Text style={mbs.propLoc} numberOfLines={1}>{specLine}</Text>
              </View>
            )}
            {!!priceShown && <Text style={mbs.propPrice} numberOfLines={1}>{priceShown}</Text>}
            {!!extras && <Text style={mbs.upExtras} numberOfLines={1}>{extras}</Text>}
            {!!firstLine && <Text style={mbs.upNote} numberOfLines={2}>{firstLine}</Text>}
          </View>
          {/* Plain posted-property card ("Aniket ✓ / Property"): it used to have
              NO action at all — only an undocumented whole-card tap. The card has
              no group of its own, so it gets the ghost View Details action wired
              to the same onPropertyViewDetails handler the rest of the thread
              uses (which opens the property detail sheet); no new state, no new
              handler. Same CardActions row as GroupMatchCard for consistency. */}
          {chatMode !== 'none' && onCardChat ? (
            <PostedCardActions
              messageId={msg.id}
              mode={chatMode}
              title={bubbleName}
              onViewDetails={() => onPropertyViewDetails(cardProjectId || '', inv, msg.id)}
              onCardChat={onCardChat}
            />
          ) : (
            <CardActions
              tone="brand"
              actions={[
                { key: 'details', label: 'View Details', icon: 'details', ghost: true, onPress: () => onPropertyViewDetails(cardProjectId || '', inv, msg.id) },
              ]}
            />
          )}
        </Pressable>
      </Animated.View>
    );
    return chat ? shell(postNode, { mode: 'card' }) : postNode;
  }

  if (msg.messageType === 'requirement_card' && msg.requirementCard) {
    const req = msg.requirementCard;
    const matches = msg.matchResults || [];
    return (
      <View style={[mbs.cardWrap, { alignSelf: chat && isMe ? 'flex-end' : 'flex-start', gap: 6 }]}>
        <View style={[mbs.card, { backgroundColor: colors.amberBg, borderColor: `${colors.brand}44` }]}>
          <Text style={[mbs.cardTag, { color: colors.brand }]}>🔍 Requirement · {msg.sender.name}
            {req.urgency === 'urgent' ? '  ⚡ URGENT' : req.urgency === 'very_urgent' ? '  🔥 VERY URGENT' : ''}
          </Text>
          <Text style={mbs.cardMain}>{req.bhkType} · ₹{req.budget}L · {req.area}</Text>
          <View style={mbs.tagRow}>
            {req.city ? <Tag text={req.city} /> : null}
            <Tag text={`🕐 ${req.possessionNeeded}`} />
            {req.loanRequired && <Tag text="🏦 Loan" />}
          </View>
          {req.clientNotes ? <Text style={mbs.cardNote}>📝 {req.clientNotes}</Text> : null}
        </View>

        {matches.length > 0 && (
          <View style={mbs.matchBox}>
            <Text style={mbs.matchTitle}>⚡ {matches.length} Matches Found</Text>
            {matches.map((m: any, i: number) => (
              <GroupMatchCard
                key={String(m?.project?._id || m?.project || i)}
                match={m}
                requirement={req}
                messageId={msg.id}
                onJoin={onJoinPropertyGroup}
                onPreview={onPreviewMatch}
                onInterested={onInterested}
              />
            ))}
          </View>
        )}
      </View>
    );
  }

  // Own media can always be removed; other people's only by a room owner or an
  // admin/captain. Matches the server, so a long-press never leads to a 403.
  const canDelete = isMe || canModerate;

  // Chat variant of the three bubble types below. Delete is unchanged (long-press
  // -> onDeleteMessage under the same isMe || canModerate rule); only the inline
  // "Hold to delete" text is gone here, the long-press menu comes later.
  const clock = messageClock(msg.createdAt);
  const longPressDelete = canDelete ? () => onDeleteMessage(msg) : undefined;

  // image attachment
  if (msg.messageType === 'image' && msg.content) {
    if (chat) {
      return shell(
        <Pressable
          onPress={() => { if (isSafeHttpUrl(msg.content)) Linking.openURL(msg.content.trim()).catch(() => {}); }}
          onLongPress={longPressDelete}
          delayLongPress={400}
          accessibilityHint={canDelete ? 'Long press to delete' : undefined}
        >
          <Image source={{ uri: msg.content }} style={mbs.attachImage} resizeMode="cover" />
        </Pressable>,
        { time: clock, tight: true },
      );
    }
    return (
      <View style={[{ flexDirection: 'row' }, isMe ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' }]}>
        <View style={[mbs.textBubble, isMe ? mbs.textMe : mbs.textThem, { padding: 4 }]}>
          {!isMe && <Text style={[mbs.textSender, { marginHorizontal: 6, marginTop: 4 }]}>{msg.sender.name} · {msg.sender.role}</Text>}
          <Pressable
            // P6-04: content is whatever the sender wrote (the socket path does
            // not validate it as a URL) and used to go straight to openURL, so a
            // tap could launch any app's custom scheme. Web links only; anything
            // else is a no-op, and a failed open no longer rejects unhandled.
            onPress={() => { if (isSafeHttpUrl(msg.content)) Linking.openURL(msg.content.trim()).catch(() => {}); }}
            onLongPress={canDelete ? () => onDeleteMessage(msg) : undefined}
            delayLongPress={400}
            accessibilityHint={canDelete ? 'Long press to delete' : undefined}
          >
            <Image source={{ uri: msg.content }} style={mbs.attachImage} resizeMode="cover" />
          </Pressable>
          {canDelete && <Text style={mbs.deleteHint}>Hold to delete</Text>}
        </View>
      </View>
    );
  }

  // file attachment
  if (msg.messageType === 'file' && msg.content) {
    const urlName = decodeURIComponent(String(msg.content).split('/').pop() || 'File').split('?')[0];
    const fileName = msg.attachment?.name || urlName;
    if (chat) {
      return shell(
        <Pressable
          onPress={() => { if (isSafeHttpUrl(msg.content)) Linking.openURL(msg.content.trim()).catch(() => {}); }}
          onLongPress={longPressDelete}
          delayLongPress={400}
          style={mbs.fileRow}
          accessibilityHint={canDelete ? 'Long press to delete' : undefined}
        >
          <FileText size={18} color={isMe ? '#fff' : colors.brand} />
          <Text style={[mbs.fileName, { color: isMe ? '#fff' : colors.ink }]} numberOfLines={1}>{fileName}</Text>
        </Pressable>,
        { time: clock },
      );
    }
    return (
      <View style={[{ flexDirection: 'row' }, isMe ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' }]}>
        <View style={[mbs.textBubble, isMe ? mbs.textMe : mbs.textThem]}>
          {!isMe && <Text style={mbs.textSender}>{msg.sender.name} · {msg.sender.role}</Text>}
          <Pressable
            // P6-04: same scheme allow-list as the image bubble above.
            onPress={() => { if (isSafeHttpUrl(msg.content)) Linking.openURL(msg.content.trim()).catch(() => {}); }}
            onLongPress={canDelete ? () => onDeleteMessage(msg) : undefined}
            delayLongPress={400}
            style={mbs.fileRow}
            accessibilityHint={canDelete ? 'Long press to delete' : undefined}
          >
            <FileText size={18} color={isMe ? '#fff' : colors.brand} />
            <Text style={[mbs.fileName, { color: isMe ? '#fff' : colors.ink }]} numberOfLines={1}>{fileName}</Text>
          </Pressable>
          {canDelete && (
            <Text style={[mbs.deleteHint, { color: isMe ? 'rgba(255,255,255,0.7)' : colors.muted }]}>
              Hold to delete
            </Text>
          )}
        </View>
      </View>
    );
  }

  // Legacy shared My Card posted as plain text: compact green card instead of a text bubble.
  if (msg.messageType === 'text') {
    const sharedCard = parseVisitingCardText(msg.content);
    if (sharedCard) {
      return (
        <SharedVisitingCard
          card={sharedCard}
          isMe={isMe}
          onLongPress={canDelete ? () => onDeleteMessage(msg) : undefined}
          hint={canDelete ? 'Long press to delete' : undefined}
        />
      );
    }
  }

  if (chat) {
    return shell(
      <Text style={[mbs.textContent, { color: isMe ? '#fff' : colors.ink }]}>{msg.content}</Text>,
      { time: clock, onLongPress: longPressDelete, hint: canDelete ? 'Long press to delete' : undefined },
    );
  }

  // text — long-press to delete, matching the image/file pattern already above.
  // Previously text messages had NO delete option, which meant only media could
  // be removed. This unifies the interaction: any message type can now be
  // long-pressed by its sender or a moderator.
  return (
    <View style={[{ flexDirection: 'row' }, isMe ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' }]}>
      <Pressable
        onLongPress={canDelete ? () => onDeleteMessage(msg) : undefined}
        delayLongPress={400}
        style={[mbs.textBubble, isMe ? mbs.textMe : mbs.textThem]}
        accessibilityHint={canDelete ? 'Long press to delete' : undefined}
      >
        {!isMe && <Text style={mbs.textSender}>{msg.sender.name} · {msg.sender.role}</Text>}
        <Text style={[mbs.textContent, { color: isMe ? '#fff' : colors.ink }]}>{msg.content}</Text>
        {canDelete && (
          <Text style={[mbs.deleteHint, { color: isMe ? 'rgba(255,255,255,0.7)' : colors.muted }]}>
            Hold to delete
          </Text>
        )}
      </Pressable>
    </View>
  );
});

// Kept the object name `mbs` so none of the 100+ style sites in the body
// above changed when this moved out of GroupChatEmbedded.tsx. Every key here
// has its only readers inside MessageBubble, so the block is module-local
// rather than shared.
const mbs = StyleSheet.create({
  system: { textAlign: 'center', fontSize: 10, color: colors.muted2, backgroundColor: colors.slateBg, alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 12, overflow: 'hidden' },
  // `unitPill` / `unitPillText` used to sit here. They styled the ONE pill per
  // unit_update message; those became one summary pill per day, which left both
  // keys unused. `unitDot` stays — it is shared by the summary segments AND the
  // expanded rows, so it must not be resized for one of them.
  unitDot: { width: 10, height: 10, borderRadius: 5 },
  // Lead Match slim cards (designer 7fa6f69 shapes, values from our theme).
  upWrap: { alignSelf: 'flex-end', maxWidth: '94%', width: '94%', borderRadius: 18 },
  upCard: {
    backgroundColor: colors.primaryLight, borderRadius: 18, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: 14, paddingVertical: 12, gap: 5, overflow: 'hidden',
  },
  // Chat variant: the shell owns alignment and width, so the card just fills it.
  upWrapChat: { width: '100%', borderRadius: 18 },
  propCardWrapChat: { width: '100%' },
  upWatermark: { position: 'absolute', bottom: 6, right: 10 },
  upBrokerRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  upBroker: { fontSize: 13, fontWeight: '800', color: colors.brand, flexShrink: 1 },
  upName: { fontSize: 14, fontWeight: '800', color: colors.brandDark, lineHeight: 19 },
  upLocRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  upLoc: { flexShrink: 1, fontSize: 13, color: colors.brand, lineHeight: 18 },
  upStatus: { fontSize: 11.5, fontWeight: '700', color: colors.brand },
  upBottomRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  upPrice: { fontSize: 16, fontWeight: '900', color: colors.brandDark, flexShrink: 1 },
  upExtras: { fontSize: 10.5, color: colors.brand, fontWeight: '600' },
  upNote: { fontSize: 10.5, color: '#6B7280', lineHeight: 14 },
  propCardWrapThem: { alignSelf: 'flex-start', maxWidth: '92%', width: '92%' },
  propCardWrapMe: { alignSelf: 'flex-end', maxWidth: '92%', width: '92%' },
  propCard: {
    backgroundColor: colors.bgSurface, borderRadius: 14, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  propBrokerRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  propBroker: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  propName: { fontSize: 14, fontWeight: '800', color: colors.brandDark, lineHeight: 19 },
  propLocRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  propLoc: { flexShrink: 1, fontSize: 11.5, color: colors.brandDark, lineHeight: 16 },
  propPrice: { fontSize: 14, fontWeight: '800', color: colors.brand, marginTop: 2 },
  cardWrap: { width: '92%', maxWidth: 380, minWidth: 0 },
  // Warm-port: inventory cards run the full list width in the reference.
  inventoryWrap: { width: '100%', maxWidth: '100%', alignSelf: 'stretch' },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 4 },
  cardTag: { fontSize: 10, fontWeight: '800' },
  cardMain: { fontSize: 13, fontWeight: '800', color: colors.ink },
  cardSub: { fontSize: 11, color: colors.muted2 },
  cardNote: { fontSize: 10.5, color: colors.muted, marginTop: 2 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 3 },
  // Compact universal-group inventory card styles
  // Same surface as the AI Assist match card: a white card on a neutral border,
  // with brand accents. The card used to be green end to end, which read as a
  // status colour on a card that carries no status.
  // Warm-port (decision 1a): was a plain white card on colors.line. The
  // reference reskins it to a light surface (set via the
  // Animated bgColor interpolation) on a soft neutral border, no shadow — the
  // soft halo in earlier drafts is deliberately removed.
  propertyCard: {
    width: '100%',
    minWidth: 0,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 6,
    elevation: 0,
    shadowOpacity: 0,
  },
  propertyHeaderRow: {
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  propertyLabelPill: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.brandTint,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  propertyLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.brand,
    letterSpacing: 0.2,
  },
  propertySenderWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
  },
  propertySender: {
    flexShrink: 1,
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.muted2,
  },
  // Warm-port row: a fixed-size photo on the left, the info column on the right.
  // Fixed sizes on purpose — sizing the photo and the card off each other (with
  // '100%' + alignSelf:'stretch') blew the card up to ~450dp tall on device.
  propertyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minWidth: 0 },
  propertyPhotoWrap: { width: 88, height: 104, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.brandTint, flexShrink: 0 },
  // The thumb (real cover Image OR the PropertyCoverPlaceholder tile) fills the
  // photo slot so the "1/N" badge can sit over its bottom-left corner.
  propertyThumb: {
    position: 'absolute', left: 0, top: 0, right: 0, bottom: 0,
    width: undefined, height: undefined,
    borderRadius: 12,
    backgroundColor: colors.brandTint,
  },
  // "1/N" photo-count pill, bottom-left of the photo.
  photoBadge: {
    position: 'absolute', left: 6, bottom: 6,
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: 'rgba(23,35,58,0.72)', borderRadius: 8,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  photoBadgeText: { color: '#fff', fontSize: 9.5, fontWeight: '700' },
  propertyInfo: {
    flex: 1,
    minWidth: 0,
    minHeight: 104,
    gap: 3,
  },
  // Bottom band of the info column: info pill + status tags (left), price +
  // arrow (right). `marginTop:'auto'` pins it to the bottom of the 104dp column.
  propertyBottomBlock: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6, minWidth: 0, marginTop: 'auto' },
  propertyLeftCol: { flex: 1, minWidth: 0, gap: 4 },
  propertyPriceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  propertyPrice: { fontSize: 15, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  propertyArrow: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: colors.brand,
    alignItems: 'center', justifyContent: 'center',
  },
  // Peach info pill (area | possession) under the location line.
  infoPill: {
    alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: colors.amberBg, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4,
  },
  infoPillText: { fontSize: 10, fontWeight: '600', color: colors.amberText, flexShrink: 1 },
  infoPillDivider: { width: 1, height: 12, backgroundColor: colors.amberBorder, marginHorizontal: 3 },
  propertyTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.2,
  },
  propertyLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minWidth: 0,
  },
  propertyLocation: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted2,
  },
  // Single "💰 price | area | type" line, per the agreed card spec.
  propertyMoney: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.greenText,
    marginTop: 2,
  },
  propertyDesc: {
    fontSize: 10.5,
    color: colors.muted2,
    lineHeight: 15,
  },
  propertyTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  propertyTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  // Status pills stay coloured — they carry meaning. Softened to a tinted pill
  // so they read as a badge on the white card instead of a solid block.
  propertyTagPossession: {
    backgroundColor: colors.greenBg,
    borderWidth: 1,
    borderColor: colors.greenBorder,
  },
  propertyTagUrgency: {
    backgroundColor: colors.amberBg,
  },
  propertyTagPlain: {
    backgroundColor: colors.slateBg,
  },
  propertyTagText: {
    fontSize: 8.5,
    fontWeight: '800',
    color: colors.white,
  },
  // `propertyActions` / `propertyActionBtn` lived here and styled the icon-only
  // second action row on the inventory card. That row is gone (see the comment in
  // the inventory_card branch), so the styles went with it rather than being left
  // behind for someone to re-render the duplicate row from.
  propertyTime: {
    alignSelf: 'flex-end',
    fontSize: 8.5,
    color: colors.muted,
    marginTop: -1,
  },
  matchBox: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}33`, borderRadius: 16, padding: 10, gap: 8 },
  matchTitle: { fontSize: 11, fontWeight: '800', color: colors.brand },
  textBubble: { maxWidth: '75%', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16 },
  textMe: { backgroundColor: colors.brand, borderBottomRightRadius: 4 },
  textThem: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  textSender: { fontSize: 9, fontWeight: '800', color: colors.brand, marginBottom: 2 },
  textContent: { fontSize: 13, lineHeight: 20 },
  attachImage: { width: 200, height: 200, borderRadius: 12 },
  // Long-press is invisible without a hint, so the affordance is spelled out.
  deleteHint: { fontSize: 8, color: colors.muted, textAlign: 'center', marginTop: 3, marginBottom: 1 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  fileName: { fontSize: 12.5, fontWeight: '600', maxWidth: 180 },
  // Unit update daily summary pills — one collapsible pill per local day
  // ("Aaj: 3 Booked · 2 Vacant"), replacing one pill per unit_update message.
  //
  // DEFECT FIX, and the reason the counts text was INVISIBLE: `unitDayStats` had
  // `flex: 1`. In Yoga `flex: 1` implies `flexBasis: 0%`, and this row sits
  // inside the auto-width `unitDayPill`, under the width-`auto` `unitDaySummary`
  // — a content-sized subtree with no free space to distribute. So the row was
  // laid out at WIDTH 0: the text collapsed to nothing (hence no "3 Booked ·
  // 2 Vacant" on screen) while the fixed-size `unitDot`s kept painting and spilled
  // outside the pill. It is now content-sized with `flexShrink: 1`.
  //
  // Every `gap` in this subtree is also gone, replaced by explicit margins: `gap`
  // has produced exactly this class of layout bug on this RN version, twice in
  // this file.
  //
  // Compacted per the user's "chhota karo": smaller padding and radius, one step
  // down in font size, and no elevation — a drop shadow on a wrapping row is part
  // of what made it read as a floating box rather than a chat pill. Palette is
  // unchanged: white pill on colors.line, with status colour carried only by the
  // dots.
  unitDaySummary: { 
    alignSelf: 'center', 
    maxWidth: '90%', 
    marginVertical: 6 
  },
  unitDayPill: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    paddingHorizontal: 10, 
    paddingVertical: 6, 
    backgroundColor: colors.white, 
    borderWidth: 1, 
    borderColor: colors.line, 
    borderRadius: 14,
  },
  unitDayLabel: { 
    fontSize: 11, 
    fontWeight: '800', 
    color: colors.ink,
    marginRight: 6,
  },
  unitDayStats: { 
    flexDirection: 'row', 
    flexWrap: 'wrap', 
    alignItems: 'center', 
    flexShrink: 1,
  },
  unitDaySeg: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
    marginVertical: 1,
  },
  unitDayStatText: { 
    // Lets a long segment wrap instead of pushing the chevron out of the pill.
    flexShrink: 1,
    fontSize: 10.5, 
    color: colors.muted2 
  },
  unitDayExpanded: { 
    marginTop: 6, 
    paddingLeft: 8 
  },
  unitExpandedItem: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    gap: 8, 
    paddingHorizontal: 12, 
    paddingVertical: 8, 
    backgroundColor: colors.cream, 
    borderRadius: 12,
    // Was `gap: 4` on the parent `unitDayExpanded`; moved here as a margin for
    // the same reason the pill dropped its gaps.
    marginBottom: 4,
  },
  unitExpandedText: { 
    flex: 1, 
    fontSize: 11, 
    color: colors.ink 
  },
  // Site visit + project announcement cards. One surface for both: a compact
  // white card on colors.line, centred like the unit-day pill because both are
  // SERVER events about the room, not something a member said. Colour comes only
  // from the leading icon and the accent text.
  //
  // Explicit margins, no `gap`: `gap` inside a centred content-sized subtree has
  // produced a layout bug twice in this file (see unitDayPill).
  visitCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  visitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  visitTag: {
    flexShrink: 1,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.2,
    marginLeft: 5,
  },
  visitClock: {
    // Pushed to the right edge without flex on the text itself, so a long tag
    // wraps/truncates instead of squeezing the clock to zero width.
    marginLeft: 'auto',
    paddingLeft: 8,
    fontSize: 9.5,
    color: colors.muted,
  },
  visitProject: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.ink,
    marginTop: 4,
  },
  visitSub: {
    fontSize: 11,
    color: colors.muted2,
    marginTop: 1,
  },
  visitDwell: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
  },
});

export default MessageBubble;
