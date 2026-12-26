// AI Lead Matching — Group Chat (full port of the website group-chat).
// Room list → open a room → full-screen thread with:
//   • one 3-dot menu: Share link, Download PDF, Download QR, Download Gallery,
//     and Exit Group (Delete Group instead, for the owner)
//   • bottom composer: Text / Requirement / Inventory (role-gated)
//   • requirement cards render their auto-match results + "Interested" button
//
// When a room is open we call onRoomOpenChange(true) so the hub hides its top tabs.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, FlatList, SectionList, Pressable, StyleSheet, ActivityIndicator,
  TextInput, KeyboardAvoidingView, Platform, Modal, ScrollView, Switch, Alert, Share,
  BackHandler,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { registerHardwareBack } from '../lib/backGate';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image, Linking } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import {
  Users, Plus, Globe, ChevronLeft, Send, X, MoreVertical, Building2,
  Link as LinkIcon, FileText, QrCode, Image as ImageIcon, LogOut, Trash2,
  Search, MapPin, Check, Camera, Paperclip, Sparkles, Clock,
  Phone, Eye, BadgeCheck, Share2, MessageCircle, Download, Edit3, Pencil, ExternalLink,
  KeyRound, Tag as TagIcon, Home as HomeIcon, ChevronRight, IdCard, Landmark,
} from '../icons';
import { groupChatApi, siteVisitRequestsApi, shareApi, mediaApi, leadMatchingApi, invalidateLeadsCache, projectsApiExtended, fetchPublicProjectsRaw, groupInfoApi, GroupRoom, GroupMessage, InventoryCard, OwnerPortfolioProject, Project, GroupMedia, GroupLink } from '../lib/api';
import { ShareModal } from './ShareActions';
import AiAssistant, { AiAssistantApi, AiPostDraft, InventoryMatchCard, MatchCard, MatchResultCard, aiOwnsInput } from './AiAssistant';
import { postedListStorage, disappearStorage } from '../lib/storage';
import { waUrl } from '../lib/phone';
import { isSafeHttpUrl } from '../lib/safeUrl';
import { useAuth } from '../lib/authContext';
import { can } from '../lib/permissions';
import { useSocket } from '../hooks/useSocket';
import { useToast } from './Toast';
import { colors, FLOAT_NAV_SPACE, radius } from '../theme';
import { useFloatTop, useFloatBottom } from '../lib/floatChrome';
import { useKeyboardOverlap } from '../lib/useKeyboardOverlap';
import type { ProjectUnit, UnitStatus } from '../lib/api';
import { canEditUnits, statusMeta, setupFromUnits, previewUnitSetup, unitKindOf, unitModeFor } from '../lib/units';
import UnitGrid from './units/UnitGrid';
import PlotMapEntry from './plotmap/PlotMapEntry';
import PlotBookingStatusRow from './plotmap/PlotBookingStatusRow';
import { inventoryCardConfig, isPlotLike, unitsForDisplay } from '../lib/plotBookingStatus';
import UnitSetupForm, { UnitSetupDraft, draftFromSetup, draftToSetup, emptyUnitDraft } from './units/UnitSetupForm';
import PlotSetupForm, { PlotSetupDraft, emptyPlotDraft, plotDraftFromSetup, plotDraftToSetup } from './units/PlotSetupForm';
import PropertyGroupInfo from './groupChat/PropertyGroupInfo';
import JoinGroupPage from './groupChat/JoinGroupPage';
import RoomAvatar from './groupChat/RoomAvatar';
import RoomSeparator from './groupChat/RoomSeparator';
import GroupRow from './groupChat/GroupRow';
import PostCard from './groupChat/PostCard';
import BuilderPropertyCard from './groupChat/BuilderPropertyCard';
import Field from './groupChat/Field';
import MessageBubble from './groupChat/MessageBubble';
import CardChatsModal from './groupChat/CardChatsModal';
import ChatWallpaper from './groupChat/ChatWallpaper';
import { buildThreadRows, rowIndexOfMessage } from '../lib/groupChat/threadRows';
import type { ThreadRow } from '../lib/groupChat/threadRows';
// `Tag`, `CardActions` and `GroupMatchCard` are deliberately NOT imported here
// either: their only call sites in this file were inside MessageBubble, which
// moved out in phase 3, so `<Tag`, `<CardActions` and `<GroupMatchCard` now
// have ZERO call sites left in the parent. MessageBubble imports all three
// directly.
// `Chips` and `SelectRow` are deliberately NOT imported here. The phase-2 plan
// assumed the two sheets in this file rendered them, so the extraction added
// `import Chips` / `import SelectRow` back; in fact `<Chips` and `<SelectRow`
// had ZERO call sites in this file even before the extraction (they were dead
// code already), so those two imports pulled in a module nothing rendered.
// They now live in src/components/groupChat/ for whoever needs them next.
import { propertyCardShared } from './groupChat/sharedStyles';

// Green theme for the group LIST (matches the Home / Properties page). Previously
// the list used the cream page + brand-orange chips.
import { fmtPrice, noop } from '../lib/groupChat/formatting';
import { cleanAreaText } from '../lib/displayText';
import { isPlotData, plotRows, plotSizeLabel } from '../lib/plotSummary';
import { mediaUrls, oneUrl } from '../lib/groupChat/media';
import { buildShareOpenItems, mapUrlFor } from '../lib/groupChat/shareOpenItems';
import { CARD_GAP, BUILDER_STRIP_AUTOSCROLL_MS, cardStride } from '../lib/groupChat/stripGeometry';
import { normalizeMsg, isProjectSummaryMessage } from '../lib/groupChat/messages';
// buildUnitDayGroups stays: the day grouping is still computed HERE, once, in a
// useMemo, and handed to each bubble as a prop. unitStatusMeta went with
// MessageBubble, which is the only thing that renders a status label.
import { buildUnitDayGroups } from '../lib/groupChat/unitSummaries';
import { GROUP_FILTERS, GROUP_FILTER_LABELS, canScheduleSiteVisit, canShowGroupActionBar, canUseGroupCardActions, isOrphanedPropertyGroup, isPropertyRoomType, quotationParamsForRoom, roomDisplayName } from '../lib/groupChat/rooms';
import { visitingCardSendError } from '../lib/groupChat/visitingCard';
import VisitingCardSendSheet from './groupChat/VisitingCardSendSheet';
import ScheduleSiteVisitSheet from './groupChat/ScheduleSiteVisitSheet';
import BookSiteVisitSheet from './groupChat/BookSiteVisitSheet';
import { isRoomPicker } from '../lib/groupChat/siteVisitRequestCard';
import DateField from './groupChat/DateField';
import { GROUP_ROLE_OPTIONS, groupRoleLabel, membersWithRole } from '../lib/groupChat/roles';
import { Calendar as CalendarIcon } from '../icons';
// MatchGroupInfo moved to lib/groupChat/rooms because it has a reader on each
// side of the phase-3 split: handlePreviewMatch here and GroupMatchCard in
// src/components/groupChat/. A child module must never import from its parent,
// not even a type, so the shared declaration lives in lib rather than being
// duplicated in two files that would then drift apart.
import type { GroupFilterKey, MatchGroupInfo } from '../lib/groupChat/rooms';
import { PROPERTY_ICONS, PROFILE_STORAGE_KEY, AVATAR_DIR, roomProfileKey, discardReplacedAvatar, avatarErrorMessage, resolveRoomAvatar } from '../lib/groupChat/avatars';
import type { RoomProfile, CacheWriteResult } from '../lib/groupChat/avatars';
import { BHK_TYPES, POSSESSION_NEEDED, URGENCY, POSSESSION_STATUS, POST_COOLDOWN_MS, leadToDisplay, DISAPPEAR_OPTIONS, disappearLabel, projectToDisplay, buildProjectFromDraft, portfolioFallback } from '../lib/groupChat/postDraft';
import type { PostMode } from '../lib/groupChat/postDraft';
import { restoreDraftAfterFailedSend, sendFailureMessage } from '../lib/sendFailure';
import { mergeFetchedMessages } from '../lib/messageMerge';

/**
 * Caches one room's avatar locally and reports what it replaced, so the caller
 * can clean up a now-orphaned photo file. The previous entry is read back from
 * storage rather than from React state on purpose: storage is the single source
 * of truth for this map, and reading it avoids capturing `avatarCache` in a
 * closure — which is precisely how this feature broke in the first place.
 *
 * This is a cache write, not the save. The save is the server call the caller
 * has already awaited; if this fails the picture is still published to the
 * group, only the offline fallback is missing.
 */
async function cacheRoomAvatar(roomId: string, entry: RoomProfile): Promise<CacheWriteResult> {
  try {
    const stored = await AsyncStorage.getItem(PROFILE_STORAGE_KEY);
    const profiles: Record<string, RoomProfile> = stored ? JSON.parse(stored) : {};
    const previous = profiles[roomId] || null;
    profiles[roomId] = entry;
    await AsyncStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
    return { ok: true, previous };
  } catch (error) {
    console.error('Failed to cache group avatar:', error);
    return { ok: false };
  }
}

/**
 * Drops one room's cache entry — used after a successful server-side clear, so
 * the local copy cannot keep rendering a picture the group no longer has. Same
 * honest-failure contract as cacheRoomAvatar.
 */
async function removeCachedRoomAvatar(roomId: string): Promise<CacheWriteResult> {
  try {
    const stored = await AsyncStorage.getItem(PROFILE_STORAGE_KEY);
    const profiles: Record<string, RoomProfile> = stored ? JSON.parse(stored) : {};
    const previous = profiles[roomId] || null;
    delete profiles[roomId];
    await AsyncStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
    return { ok: true, previous };
  } catch {
    // Nothing is logged here on purpose: `ok: false` is the report, and the
    // caller is the only place that knows what the user should be told. A
    // console.error would be a second, silent channel for the same event.
    return { ok: false };
  }
}

/**
 * Persists an avatar learned from the server's `group_avatar_updated` push.
 *
 * The socket handler used to update the in-memory map only, which made a
 * live-learned picture session-only: an admin changed the photo, this user
 * watched it change, and at the next cold start it was absent from storage and
 * the avatar fell back to the room-type emoji until GET /rooms answered. That
 * cold-start window is the cache's one documented reason to exist, so the one
 * write path that skipped it was the one undermining it.
 *
 * `localUri` is carried over ONLY when the push describes the same picture the
 * stored entry already does — which is what this device's own upload echoing
 * back off the socket looks like. For anyone else's new picture there is no
 * local copy, and offering the replaced photo's file as its fallback would show
 * the wrong image offline. Fire-and-forget: it never throws, and a failed cache
 * write costs nothing the user can see right now.
 */
async function cacheServerPushedAvatar(roomId: string, entry: { type: 'icon' | 'image'; value: string }): Promise<void> {
  const written = await cacheRoomAvatar(roomId, entry);
  if (!written.ok) return;
  const previous = written.previous;
  if (previous?.type === 'image' && previous.value === entry.value && previous.localUri) {
    await cacheRoomAvatar(roomId, { ...entry, localUri: previous.localUri });
  }
}

async function loadRoomProfilePictures(): Promise<Record<string, RoomProfile>> {
  try {
    const stored = await AsyncStorage.getItem(PROFILE_STORAGE_KEY);
    const profiles: Record<string, RoomProfile> = stored ? JSON.parse(stored) : {};

    // Prune dead local files. Two distinct cases now, and they are NOT handled
    // the same way:
    let dropped = false;
    for (const [key, profile] of Object.entries(profiles)) {
      if (profile?.type !== 'image') continue;

      // Case 1 — the CURRENT shape. `value` is a remote R2 URL and `localUri` is
      // our durable copy. If the copy is gone the entry still has a perfectly
      // good remote URL, so only the dead fallback is cleared and the entry is
      // kept. Dropping the whole entry here would needlessly lose the cached
      // value and make the avatar blink to the default icon on a cold start.
      if (profile.localUri) {
        try {
          const info = await FileSystem.getInfoAsync(profile.localUri);
          if (!info.exists) { profiles[key] = { type: profile.type, value: profile.value }; dropped = true; }
        } catch {
          profiles[key] = { type: profile.type, value: profile.value };
          dropped = true;
        }
        continue;
      }

      // Case 2 — the LEGACY, pre-server shape, written by the local-only build:
      // `value` is itself a file:// path and there is no localUri. There is no
      // remote URL to fall back on, so a missing file makes the entry worthless
      // and it is dropped entirely. Without this an absent file renders as an
      // empty circle forever, with no way back to the default icon.
      if (!profile.value?.startsWith('file://')) continue;
      try {
        const info = await FileSystem.getInfoAsync(profile.value);
        if (!info.exists) { delete profiles[key]; dropped = true; }
      } catch {
        // A path we cannot even stat is no more usable than a missing one.
        delete profiles[key];
        dropped = true;
      }
    }
    // Only write back when something actually changed — this runs on every room
    // open and close.
    if (dropped) await AsyncStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));

    return profiles;
  } catch (error) {
    console.error('Failed to load profile pictures:', error);
    return {};
  }
}

// ─── Draggable "AI Lead Assist" FAB ──────────────────────────────────────────

export default function GroupChatEmbedded({ onRoomOpenChange, topInset = 0, autoOpenUniversal = false, hideThreadBack = false, headerless = false, onActionsReady, onMatchCountChange, onAiAvailableChange, autoOpenProjectId, onAutoJoinFailed, onBeforeNavigate, showSearch = false, onViewPropertyMap, readOnly = false, showComposer = false, feedQuery = '', feedHeader, composerTop, onInventoryCardChat, onChatsPress, externalCreateTrigger, externalGroupFilter, hideFilterRow = false, autoOpenRoomId, autoOpenRoomNonce }: {
  // Group-list search field. Hidden by default; the hub's search icon turns it
  // on. Previously the search box was always rendered in the list header (next
  // to a "New" button); the reskin moves that control up to the hub's sub-row,
  // so the field here only shows when the hub asks for it.
  showSearch?: boolean;
  /** My Group: the Chats button (takes Discover's place in the filter row). */
  onChatsPress?: () => void;
  // Lead Match: banner rendered as the feed's scrolling list header.
  feedHeader?: React.ReactNode;
  // Lead Match: Buy / Sell / Rent bar rendered directly above the message input.
  // It used to be the feed's list header (top of the screen, scrolling away); the
  // user wanted it pinned just above the chat box, so it is no longer scrolled.
  composerTop?: React.ReactNode;
  /** Lead Match feed: chat button on each inventory card calls this. */
  onInventoryCardChat?: () => void;
  // Lead Match search text: filters the property cards in the AI room feed.
  feedQuery?: string;
  // Feed-only room: hides the Buy/Sell/Rent starters and the message composer
  // (Lead Match shows the property feed only).
  readOnly?: boolean;
  /** Lead Match: keep the feed read-only but still show the chat box. */
  showComposer?: boolean;
  // "View Property" on a card asks the host (Overview) to switch to the Project
  // map tab for this project. The host owns the tab state, so this is a
  // bubble-up callback rather than any navigation done here.
  onViewPropertyMap?: (projectId: string) => void;
  // Extra controls at the end of the group-filter row were REMOVED (user
  // request): the hub used to append its My Post / Matching icon buttons here
  // via a filterRowExtra prop, crowding the row to five slots. The row is now
  // exactly My Groups · Chats · Property Groups; those two actions remain
  // reachable from the Lead Match tab's header icons in crm.tsx.
  onRoomOpenChange?: (open: boolean) => void;

  topInset?: number;
  // When true, the Universal ("AI Lead Matching") room opens automatically and
  // the thread's back button is hidden — used when this component IS the
  // AI Lead Matching section (no separate room-list step).
  autoOpenUniversal?: boolean;
  hideThreadBack?: boolean;
  // When true, the whole thread header (avatar, member count) is hidden — used
  // when the parent (AI Leads hub) provides its own single sub-row of
  // Groups · Chats · My Post · Matching above this component. In that mode only
  // the AI 3-dot remains here; the My Post / Matching buttons that used to sit in
  // this component's own row are rendered by the hub instead.
  headerless?: boolean;
  // Exposes the post/matching triggers to the parent so its sub-row can drive
  // them. In headerless mode this is the ONLY way those two actions are reachable
  // — nothing in this component renders them any more. Called once ready.
  onActionsReady?: (actions: {
    post: () => void;
    matching: () => void;
    resetToLanding: () => void;
    // Called by crm.tsx's gesture-nav beforeRemove handler when a group room
    // is open — closes the room or the group info modal instead of popping.
    back: () => void;
    // Opens the Create Group sheet from OUTSIDE this component: the My Group
    // tab's header "+" (navRight in crm.tsx) fires it. The pane's own scroll
    // header "+" only exists while the groups list is on screen, so without
    // this hand-off the header button would have to reach into pane state.
    createGroup: () => void;
  }) => void;
  // How many projects this user's own requirements currently match, reported
  // upward so the hub can put a number on its Matching pill. `null` means "not
  // known" (never loaded, or the request failed) — deliberately distinct from 0,
  // because a failed load must not render as "you have no matches".
  onMatchCountChange?: (n: number | null) => void;
  // Whether AI Assist is available in the room currently open, so the hub can
  // hide its My Post / Matching pills when it is not. The hub used to derive this
  // itself as `tab === 'assistant' && groupOpen`, which reproduced the old
  // prop-based `aiAllowed`; that rule stopped being true once this component
  // could open a PROPERTY room inside the AI pane, where My Post would set
  // aiMode only for the safety-net effect to clear it again — a visibly dead
  // button. Only this component knows which room is open, so it reports the fact.
  onAiAvailableChange?: (available: boolean) => void;
  // Open this property's group room immediately on mount, skipping the room
  // list. Used by the Project-map card's Join Group button, which knows a project
  // id and nothing else.
  autoOpenProjectId?: string;
  // A tapped push notification: open this existing room once it is in the member's list. The nonce
  // lets a second tap on the same room fire again.
  autoOpenRoomId?: string;
  autoOpenRoomNonce?: string;
  // Called when that autoOpenProjectId join FAILS. The host mounted this
  // component for one specific room, so with no room there is nothing worth
  // showing — the error toast has already been raised, and the host should get
  // out of the way rather than fall back to this component's room list.
  onAutoJoinFailed?: () => void;
  // Called right before this component pushes another route (Quotation banao).
  // A host that renders it inside its own full-screen Modal (PropertyMap) must
  // close that Modal here, or the pushed screen opens underneath it.
  onBeforeNavigate?: () => void;
  // When this counter increments, open the Create Group sheet — driven by the
  // Row 2 "+" pill in crm.tsx so the host can trigger it without a ref chain.
  // The initial 0 / undefined is intentionally ignored.
  externalCreateTrigger?: number;
  // When set, overrides the groupFilter state for the initial render and whenever
  // it changes — used by crm.tsx Row 2 "Property Groups" pill to pre-select the
  // property filter from outside this component.
  externalGroupFilter?: GroupFilterKey;
  /** When true, hide the internal My Groups·Chats·Property Groups filter row
   *  — used when crm.tsx Row 2 already renders it to avoid duplication. */
  hideFilterRow?: boolean;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const socket = useSocket();
  const router = useRouter();

  const [myRooms, setMyRooms] = useState<GroupRoom[]>([]);
  const [discoverRooms, setDiscoverRooms] = useState<GroupRoom[]>([]);
  // BUG-04: loadRooms' catch used to swallow the error, so a failed fetch looked
  // exactly like "no groups" — an empty list with no explanation and no way
  // forward. This message (Hinglish, like the rest of the app) is what the retry
  // button below clears.
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<GroupRoom | null>(null);
  // The room AI Assist belongs to, captured when the autoOpenUniversal effect
  // resolves it. This exists because `aiAllowed` used to be decided by the
  // `autoOpenUniversal` PROP, which is a fact about the pane and not about the
  // room currently open — so every room opened in that pane inherited "AI is
  // allowed here". Holding the resolved room lets the render path ask the only
  // question that matters: "is the open room the AI room?" It is also the room
  // the thread's back control returns to, which is why it is state and not a ref
  // (the header must re-render when it appears).
  const [aiRoom, setAiRoom] = useState<GroupRoom | null>(null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [roomForm, setRoomForm] = useState({ name: '', city: '', location: '' });
  const [search, setSearch] = useState('');
  // Closing the search field also clears its text, so a hidden query can never
  // keep filtering the list behind the user's back.
  useEffect(() => { if (!showSearch) setSearch(''); }, [showSearch]);
  // Active filter chip under the search bar. null = no chip, which is the
  // pre-chip behaviour (all three sections) — see GROUP_FILTERS above.
  const [groupFilter, setGroupFilter] = useState<GroupFilterKey>(null);
  // externalGroupFilter from crm.tsx Row 2 — syncs the chip when the host changes it.
  // Skip undefined (prop not set) but allow null (clear the filter).
  useEffect(() => {
    if (externalGroupFilter !== undefined) setGroupFilter(externalGroupFilter);
  }, [externalGroupFilter]);
  // externalCreateTrigger from crm.tsx Row 2 "+" pill — opens the Create Group
  // sheet without a ref chain. Skip 0 and undefined (mount / prop not set).
  useEffect(() => {
    if (externalCreateTrigger) setShowCreate(true);
  }, [externalCreateTrigger]);
  // Published-project count per owner id, needed only to judge project rooms for
  // the Property Groups chip. null means "never loaded"; {} means "we tried and
  // failed", which is a different thing and must not retrigger the fetch.
  const [publishedCountByOwner, setPublishedCountByOwner] = useState<Record<string, number> | null>(null);
  // Which discoverable room is mid-join (shows a spinner on its Join button).
  const [joiningId, setJoiningId] = useState<string | null>(null);
  // An `openingGroupId` state used to live here, to drive a spinner on the
  // viewProperty sheet's View Group row while openRoom() ran. It was deleted
  // because it could never be observed: that row dismisses the sheet FIRST
  // (handleClosePropertyDetail, the deliberate dismiss-first precedent from the
  // showMatching bug), so `viewProperty` is nulled in the same React batch and
  // the row unmounts before any busy state could paint. The toast plus the
  // thread appearing is the feedback there.

  // Thread UI state
  const [postMode, setPostMode] = useState<PostMode>('text');
  const [text, setText] = useState('');
  // `showRoomMenu` used to live here. It drove the project-room dropdown that
  // hung off the blue banner's ⋮; the banner is gone, nothing set it to true any
  // more, and its menu was deleted as dead code. The property drawer below
  // (propertyDrawerVisible) is its replacement.
  // QR export is rendered off-screen just long enough for react-native-qrcode-svg
  // to produce a PNG. This avoids opening the generic Share bottom sheet when
  // the user explicitly chose "Download QR" from the project menu.
  const [qrExport, setQrExport] = useState<{ url: string; fileName: string } | null>(null);
  const qrRef = useRef<any>(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [uploading, setUploading] = useState(false);
  // "Visiting Card bhejo" confirm sheet, its in-flight send, and the builder
  // room's ⋮ dropdown that carries the two group card actions (decision 1c).
  const [showCardSend, setShowCardSend] = useState(false);
  const [sendingCard, setSendingCard] = useState(false);
  const [showGroupMenu, setShowGroupMenu] = useState(false);
  // AI Assist mode — when on, the composer + a private inline panel drive the
  // existing AI Lead Matching assistant instead of posting to the group.
  const [aiMode, setAiMode] = useState(false);
  const [showAiMenu, setShowAiMenu] = useState(false);
  // Input type of the assistant's current question. When the assistant renders
  // its own rich control (chips / unit picker / place search) or is in a locked
  // state, this composer must hide — otherwise TWO input rows stack up.
  const [aiInputType, setAiInputType] = useState<string | undefined>(undefined);
  const handleAiTemplate = useCallback((t?: { inputType?: string }) => {
    setAiInputType(t?.inputType);
  }, []);
  // True once the embedded assistant has published its imperative API. Deferred
  // actions (My Post / Matching / a chosen intent) are drained off this, rather
  // than from inside onReady — see the drain effect below.
  const [aiReady, setAiReady] = useState(false);
  // Mirror of aiMode for stable callbacks. The action handlers below are exposed
  // to the parent hub through an effect that runs ONCE, so reading `aiMode`
  // directly would capture the first render's value (always false) forever.
  const aiModeRef = useRef(false);
  useEffect(() => { aiModeRef.current = aiMode; }, [aiMode]);
  // Disappearing messages setting for the AI Assist chat (ms; 0 = Never).
  const [disappearMs, setDisappearMs] = useState(0);
  const [showDisappear, setShowDisappear] = useState(false);

  // Post card built from the AI-collected property details (no manual form).
  const [postDraft, setPostDraft] = useState<AiPostDraft | null>(null);
  const [postingDraft, setPostingDraft] = useState(false);
  // "Post" view: all properties the user has posted so far + the current draft.
  const [showPost, setShowPost] = useState(false);
  // True while the two backend loads behind My Posts are in flight. They used to
  // be fired un-awaited with nothing on screen to say so, so the sheet opened
  // blank with "0 posted" and filled in a second later.
  const [postsLoading, setPostsLoading] = useState(false);
  const [postedList, setPostedList] = useState<any[]>([]); // AiPostDraft + { projectId, postedAt, id }
  const [postedLeads, setPostedLeads] = useState<any[]>([]); // backend ExtractedLeads (sell/rent)
  const [myProjects, setMyProjects] = useState<any[]>([]); // backend published projects (source of truth)
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [viewProperty, setViewProperty] = useState<any | null>(null); // View Property detail sheet
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  // Properties of the builder whose company group is open. Loaded per room, so
  // switching groups never shows the previous builder's inventory.
  const [builderProjects, setBuilderProjects] = useState<OwnerPortfolioProject[]>([]);
  const builderScrollRef = useRef<ScrollView>(null);
  const autoScrollTimer = useRef<NodeJS.Timeout | null>(null);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const currentCardIndex = useRef(0);
  // Measured geometry of the property strip. This is STATE, not a ref, on purpose:
  // the auto-scroll effect used to start only `if (builderScrollRef.current)`, and
  // reading a ref cannot schedule a re-run — see the effect's comment below. These
  // two numbers come from onLayout / onContentSizeChange, which can only fire
  // after the ScrollView exists, so writing them to state is the mount-proof
  // signal the effect needs.
  const [stripMetrics, setStripMetrics] = useState({ viewport: 0, content: 0 });
  // Handle for the "resume ~1s after the finger lifts" timer. The previous code
  // called a bare setTimeout in four inline handlers with no stored handle, so it
  // could neither be cleared on unmount nor coalesced between rapid touches.
  const resumeTimerRef = useRef<NodeJS.Timeout | null>(null);

  // BUG-23: unmount cleanup for both strip timers. The auto-scroll effect's own
  // return only runs when THAT effect re-runs or unmounts, which is not
  // guaranteed to cover every teardown path of this (huge) component; a
  // standalone mount/unmount effect makes the guarantee unconditional.
  useEffect(() => () => {
    if (autoScrollTimer.current) clearTimeout(autoScrollTimer.current);
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
  }, []);
  const [loadingBuilderProjects, setLoadingBuilderProjects] = useState(false);
  // Share sheet. ShareModal needs a real `Project` (it reads id / name / slug /
  // brochureUrl and mints a tracked token), but a builder card only carries the
  // thin OwnerPortfolioProject — hence the fetch in handleShareProject.
  const [shareProject, setShareProject] = useState<Project | null>(null);
  // Which builder card is waiting on its project fetch for Details. The card used
  // to open its sheet from portfolio data already in memory, so there was nothing
  // to indicate; now it fetches, and a tap with no feedback reads as a dead card.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  // Share & Open popup opened by a builder card's arrow. Separate from the
  // property-room header list because a builder room has no active project: the
  // popup works on the card's own property, fetched on demand.
  const [shareOpenFor, setShareOpenFor] = useState<{ id: string; name: string } | null>(null);
  const [shareOpenProject, setShareOpenProject] = useState<Project | null>(null);
  const [shareOpenLoading, setShareOpenLoading] = useState(false);
  const [shareOpenMode, setShareOpenMode] = useState<'list' | 'qr'>('list');
  // WhatsApp-style group info, opened by tapping the thread header. Exit / Delete
  // Group live in here now (they used to be in the 3-dot menu).
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [groupMedia, setGroupMedia] = useState<{ media: GroupMedia[]; links: GroupLink[] } | null>(null);
  const [loadingGroupMedia, setLoadingGroupMedia] = useState(false);

  // Group Info redesign state (Group Info UI, Oct 2026).
  // Active tab in the new Group Info full-screen sheet.
  const [groupInfoTab, setGroupInfoTab] = useState<'members' | 'media' | 'settings'>('members');
  // Member search text inside the Members tab.
  const [memberSearch, setMemberSearch] = useState('');
  // Which member's role-assignment bottom sheet is open (long-press).
  const [roleSheetMember, setRoleSheetMember] = useState<{ id: string; name: string; phone?: string } | null>(null);
  // Optimistic groupRole map: memberId → role string | null.
  const [memberRoles, setMemberRoles] = useState<Record<string, string | null>>({});
  // QR code modal (Part 5).
  const [showQrModal, setShowQrModal] = useState(false);
  const [groupInvite, setGroupInvite] = useState<{ inviteCode: string; inviteUrl: string } | null>(null);
  const [loadingInvite, setLoadingInvite] = useState(false);
  // Site Visit bottom sheet from the 4-action-button row (Part 3).
  const [showGroupInfoSiteVisit, setShowGroupInfoSiteVisit] = useState(false);
  const [siteVisitForm, setSiteVisitForm] = useState({ date: '', time: '', address: '', notes: '' });
  const [savingSiteVisit, setSavingSiteVisit] = useState(false);
  // Support Team bottom sheet (Part 4).
  const [showSupportTeam, setShowSupportTeam] = useState(false);
  // Which team's contact sheet is open (Legal Team or Banking Team); null = closed.
  const [teamSheetRole, setTeamSheetRole] = useState<'legal_team' | 'banking_team' | null>(null);
  // Builder rooms hold many properties, so Site Visit first asks which one. The pick
  // lives here (not in the sheet) so the same ScheduleSiteVisitSheet serves both room types.
  const [showVisitPicker, setShowVisitPicker] = useState(false);
  const [siteVisitTarget, setSiteVisitTarget] = useState<{ id: string; name: string } | null>(null);
  // Notification preference for the group (AsyncStorage key: notif_pref_{roomId}).
  const [notifPref, setNotifPref] = useState<'all' | 'mute8h' | 'mute1w' | 'alwaysMute'>('all');
  // Add to Favourites local toggle.
  const [isFavourite, setIsFavourite] = useState(false);
  
  // Property ACTIONS drawer (bottom sheet) for project rooms — replaces the blue
  // banner that was removed. Opened by the ⋮ button in the thread header.
  //
  // This used to be the ONE drawer and it carried identity + Details + the unit
  // grid + the share rows. The user objected to exactly that: the property's
  // details were buried inside a 3-dot menu, which reads as "a menu", not as
  // "the property". So the surface is split in two (see propertyDetailsVisible
  // below) and this one keeps only the action rows.
  const [propertyDrawerVisible, setPropertyDrawerVisible] = useState(false);
  // Property DETAILS drawer — the dedicated, first-class property surface:
  // identity + the full details table + the read-only unit grid. Opened by its
  // own building icon in the thread header, never from the ⋮ menu (one door).
  const [propertyDetailsVisible, setPropertyDetailsVisible] = useState(false);
  /**
   * The FULL project behind the open drawer, fetched on open.
   *
   * Why a fetch at all, when activeRoom.project exists: `units` is NOT in the
   * server's ROOM_PROJECT_FIELDS, so `activeRoom.project.units` is always
   * undefined — the old drawer's `…?.units && …length > 0` guard could never
   * pass even with its layout fixed, which is why it never showed a unit grid.
   * The Details fields are also shaped differently: nested under
   * `configuration` / `pricing` on the room projection, but FLAT on
   * transformProject's output.
   */
  const [drawerProject, setDrawerProject] = useState<Project | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  /**
   * Why an error state had to exist at all: the fetch below used to end in
   * `.catch(() => {})`, so a rejection (a 429 from the general rate limiter is
   * the documented, recurring one in this project) rendered EXACTLY the same
   * thing as "no project id" and as "loaded fine" — nothing. That is the whole
   * "the Details section vanishes" report: three states collapsed into one
   * silent empty render. A loaded project can never be empty here, because
   * transformProject defaults type='flat' and projectStatus='pre-launch', so
   * dDetails always has at least the Type and Possession rows once the fetch
   * succeeds.
   */
  const [drawerError, setDrawerError] = useState<string | null>(null);
  // QR modal shown from the property details drawer action buttons row.
  const [detailDrawerQrVisible, setDetailDrawerQrVisible] = useState(false);
  // QR modal shown from the viewProperty detail sheet's QR row. Previous
  // behaviour: that row downloaded a PNG via handleDownloadPropertyQR; the
  // sheet now shows the QR on screen like the details drawer does.
  const [viewPropertyQrVisible, setViewPropertyQrVisible] = useState(false);
  // Collapsed flag for the property info header at the TOP of a project room's
  // message list. Why this exists alongside the details drawer: the drawer (the
  // building icon) already carries the same information, but only on demand —
  // the user had to open a modal to learn which property they were chatting
  // about. The header makes identity, gallery and the five quick actions
  // immediately visible while chatting, and collapses to one compact strip so
  // the conversation keeps the vertical space.
  const [propertyHeaderCollapsed, setPropertyHeaderCollapsed] = useState(false);
  
  // Unit update daily summary state — tracks which dates are expanded to show
  // individual unit pills. Without this, unit_update messages flood the chat.
  const [expandedUnitDates, setExpandedUnitDates] = useState<Set<string>>(new Set());
  
  // Profile picture upload modal states
  const [showProfilePicModal, setShowProfilePicModal] = useState(false);
  const [updatingProfilePic, setUpdatingProfilePic] = useState(false);
  // Keyed by roomProfileKey(room) — the same key the write path uses. Renamed
  // from `allRoomProfiles`: it is the offline fallback cache, not the list of
  // group pictures, which now comes down on room.avatar.
  //
  // There used to be two more states here, `customProfileIcon` and
  // `customProfileImage`, holding the OPEN room's picture for the thread header
  // and the group-info sheet. They were a second source of truth for the same
  // pixel and the room list did not share them, which is how a freshly picked
  // picture showed in the header while the list row kept the default icon. Both
  // are gone; all three surfaces now read resolveRoomAvatar, so they cannot
  // disagree.
  const [avatarCache, setAvatarCache] = useState<Record<string, RoomProfile>>({});
  // Matching results state. Typed as MatchCard[] now — it used to be `any[]`
  // holding raw `{ project, score, matchedOn }` rows for a local lookalike card;
  // it holds the shape the one shared MatchResultCard renders.
  const [showMatching, setShowMatching] = useState(false);
  const [matchingResults, setMatchingResults] = useState<MatchCard[]>([]);
  const [matchingLoading, setMatchingLoading] = useState(false);
  const [matchingError, setMatchingError] = useState<string | null>(null);
  // Has a match load ever SUCCEEDED? This is what separates "you have no
  // matches" (0) from "we do not know" (null) for the hub's pill badge. An empty
  // `matchingResults` cannot answer it on its own — that is also the initial
  // state and the state after a failure.
  const [matchCountKnown, setMatchCountKnown] = useState(false);
  // Free-text lead detection (mirrors the website's extract → confirm → match).
  // When a typed message like "i need a flat in besa" is detected as a lead,
  // we show a confirm sheet; on confirm we run matching (leadMatchingApi.confirm).
  const [leadDetect, setLeadDetect] = useState<{ extraction: any; messageId?: string } | null>(null);
  const [confirmingLead, setConfirmingLead] = useState(false);
  const aiApiRef = useRef<AiAssistantApi | null>(null);
  // Action to run once AI mode is activated from a header button. Used to be
  // 'post' | 'match'; 'match' was never actually queued (the line that set it was
  // commented out) and Matching no longer enters AI mode at all, so only My Post
  // defers through here now.
  const pendingAiActionRef = useRef<'post' | null>(null);
  // Intent chosen from the Sell/Buy/Rent quick-start, applied once AI is ready.
  const pendingAiIntentRef = useRef<'sell' | 'buy' | 'rent' | null>(null);
  const flatRef = useRef<FlatList>(null);
  // True once the thread list has done its one scroll-to-end for the currently
  // open room. Previous behaviour: the base thread's onContentSizeChange fired
  // scrollToEnd on EVERY content-size change — including background `messages`
  // updates (socket delivery, reconnect merge) that arrive while the AI Assist
  // overlay sits on top, an off-screen scroll that added to the open-time
  // flicker. New/sent messages already scroll explicitly via appendMessage and
  // openRoom, so we now let onContentSizeChange scroll only on the first settle
  // after a room opens (reset to false in openRoom).
  const didInitialScrollRef = useRef(false);

  // AI Assist belongs to the AI Lead Matching room only — it is a private
  // slot-filling conversation, not a group feature. It must never run inside an
  // individual property or area group, where its greeting, intent chips and
  // My Post / Matching buttons make no sense.
  //
  // This is answered by ROOM IDENTITY: `isUniversal` for the universal room
  // however it was opened, plus an id match against `aiRoom` — the room the
  // autoOpenUniversal effect actually resolved, which covers the `/hit community/`
  // name fallback that effect uses when the server sends no isUniversal flag.
  //
  // Previous behaviour, and why it was wrong. This read
  // `activeRoom.isUniversal || autoOpenUniversal`. `autoOpenUniversal` is a prop
  // of the PANE, not a fact about the open room, so once the user opened any
  // other room inside the AI Leads pane — which is exactly what Join Group on a
  // match row does — `aiAllowed` stayed true for that property room. Three things
  // followed: the Sell/Buy/Rent starter chips kept rendering inside a property
  // group (the note above says that must never happen), the safety-net effect
  // below could never fire, and the room looked like it had not opened at all.
  // (The even earlier version read `hideThreadBack`, which was wrong for the same
  // reason one step removed — it is chrome, not identity.)
  //
  // Accepted consequence, deliberately: now that this is honest, joining a
  // property group from the AI pane ENDS an in-progress AI Assist conversation,
  // because the safety-net effect clears aiMode and unmounts AiAssistant. That is
  // precisely what the safety net was written for; a stale assistant painted over
  // someone else's property group is the worse outcome.
  const isAiRoom = !!activeRoom && (activeRoom.isUniversal || (!!aiRoom && activeRoom.id === aiRoom.id));
  const aiAllowed = isAiRoom;

  // Use this — never raw `aiMode` — for anything in the render path. It prevents
  // a frame where the assistant UI paints over a property group before the
  // safety-net effect below has run.
  const aiActive = aiMode && aiAllowed;

  // (The old Decision 5a inventory-card-only feed filter for the headerless AI
  // room was removed; see threadMessages below.)
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  // Feed-only = Lead Match's AI room. A property room opened from the feed is a
  // normal group chat again (full composer), so this is gated on isAiRoom.
  const feedOnly = readOnly && isAiRoom;
  const composerHidden = feedOnly && !showComposer;
  // Height of the host's floating header pill / footer nav (0 outside the
  // dashboard tabs). Previously screens added no clearance, so the first and
  // last rows slid under the floating chrome.
  const floatTop = useFloatTop();
  const floatBottom = useFloatBottom();
  const kbOverlap = useKeyboardOverlap();
  // Plain View on Android (see the root render for why); iOS keeps KAV.
  const KeyboardWrapper: any = Platform.OS === 'ios' ? KeyboardAvoidingView : View;
  // Previous behaviour (Decision 5a): for the headerless AI room this kept ONLY
  // inventory cards, newest first, plus my own text at the end, so the Lead Match
  // tab was a property feed and other people's chat, images, files and system
  // messages never showed. The universal room is now a chronological WhatsApp
  // chat, so every message type shows in order (oldest at top). A typed search
  // query is the only thing that still filters, and only while it is non-empty.
  const threadMessages = useMemo(
    () => {
      if (!(headerless && isAiRoom)) return messages;
      const q = feedQuery.trim().toLowerCase();
      if (!q) return messages;
      return messages.filter(m => {
        const c: any = m.inventoryCard || {};
        const proj: any = typeof c.project === 'object' && c.project ? c.project : {};
        const hay = [c.projectName, proj.projectName, c.propertyType, (c.bhkOptions || []).join(' '), c.area, c.city, c.description, m.messageType === 'inventory_card' ? '' : m.content, m.sender?.name]
          .filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });
    },
    [headerless, isAiRoom, messages, feedQuery],
  );

  // WhatsApp-style chat rows (date pills + run-grouping flags) for the universal
  // room ONLY; every other room keeps the plain message list and 'classic'
  // bubbles. unitDayGroups is declared here (it used to sit next to
  // renderMessage) because the rows below and the scroll-to-source effect both
  // need it before that point.
  const chatMode = !!activeRoom?.isUniversal;
  const unitDayGroups = useMemo(() => buildUnitDayGroups(messages, new Date()), [messages]);
  const threadRows = useMemo(() => {
    if (!chatMode) return null;
    return buildThreadRows(
      threadMessages,
      user?.id || '',
      new Date(),
      // Messages MessageBubble renders as nothing: drop them so they leave no
      // blank gap and do not split a run.
      m => isProjectSummaryMessage(m) || (m.messageType === 'unit_update' && !!m.unitUpdate && !unitDayGroups.has(m.id)),
    );
  }, [chatMode, threadMessages, user?.id, unitDayGroups]);
  // Safety net: if the active room changes to one where AI Assist doesn't belong,
  // shut it down rather than leaving a stale assistant mounted over the thread.
  useEffect(() => {
    if (!aiMode || aiAllowed) return;
    setAiMode(false);
    setAiInputType(undefined);
    setAiReady(false);
    aiApiRef.current = null;
    pendingAiActionRef.current = null;
    pendingAiIntentRef.current = null;
  }, [aiMode, aiAllowed]);

  const role = user?.role ?? '';
  // BUG-18: role checks used inline arrays that drifted from server truth; now
  // delegated to can() in permissions.ts, which is the single source of truth.
  // Previously: ['agent','admin','captain'].includes(role) / ['builder','admin','captain','agent'].includes(role).
  // captain→builder, employee→agent after DB migration.
  const canRequirement = can(user, 'groupChat.requirement');
  const canInventory = can(user, 'groupChat.inventory');
  /**
   * Who may publish (and remove) media in the room on screen.
   *
   * Admins and builders anywhere; beyond that a builder owns the media in THEIR
   * rooms — their company group and the groups of properties they own. Mirrors
   * the server's canPublishMedia exactly, so the paperclip is only hidden where
   * the request would have been refused anyway.
   * PREVIOUS BEHAVIOUR: checked ['admin', 'captain'] — captain→builder after DB migration.
   */
  const canUploadMedia = useMemo(() => {
    if (['admin', 'builder'].includes(role)) return true;
    if (!activeRoom || !user?.id) return false;
    if (activeRoom.builder?.id && activeRoom.builder.id === user.id) return true;
    const ownerId = activeRoom.project?.owner?.id;
    return !!ownerId && ownerId === user.id;
  }, [role, activeRoom, user?.id]);

  // "Visiting Card bhejo" / "Quotation banao" — builder and project groups only
  // (decision 4b); never area rooms, the universal room or the AI Assist room.
  // Any member may use them (every allowed role may share their own card), so
  // this is independent of canUploadMedia.
  const cardActionsAllowed = canUseGroupCardActions(activeRoom, isAiRoom);
  // "Post Property" (inventory card) in the 📎 menu: area and builder groups.
  // The InventorySheet form and postInventory() existed, but nothing ever set
  // postMode to 'inventory', so no group had a way to add a property. And an
  // area group gave a 'user' member no 📎 at all (both gates above are false
  // there). Project groups are excluded because the server refuses inventory
  // cards in them (isCardBlockedInRoom); the universal / AI room is excluded too.
  const inventoryPostAllowed = !!activeRoom && !isAiRoom && !activeRoom.isUniversal && activeRoom.roomType !== 'project';
  const attachMenuAllowed = canUploadMedia || cardActionsAllowed || inventoryPostAllowed;
  // "Schedule site visit": project rooms only (see canScheduleSiteVisit).
  const scheduleVisitAllowed = canScheduleSiteVisit(activeRoom, isAiRoom);
  // Site Visit / Documentation / Legal Team pills above the composer (builder + project rooms).
  const actionBarAllowed = canShowGroupActionBar(activeRoom, isAiRoom);
  const [showScheduleVisit, setShowScheduleVisit] = useState(false);
  // The member-booking sheet (Book site visit). showScheduleVisit above is the older CRM-lead form.
  const [showBookVisit, setShowBookVisit] = useState(false);
  // True when this user is a Picker in the open room, so request cards show Accept.
  const canAcceptSiteVisit = useMemo(
    () => isRoomPicker(activeRoom?.members, user?.id, memberRoles),
    [activeRoom?.members, user?.id, memberRoles],
  );

  /**
   * Who may change the group's profile picture on screen.
   *
   * THIS IS NOT THE SECURITY BOUNDARY. The server enforces the identical rule in
   * groupChatController and answers 403 to anyone else, and it would do so even
   * if this memo were deleted. The only reason it exists is so the UI does not
   * offer a tap target whose entire outcome is an error toast — hiding a button
   * is never a permission check.
   *
   * Mirrors the contract's rule in the contract's own order: a platform admin
   * (the same emergency override DELETE /rooms/:roomId already has, and exempt
   * from membership), or the room's creator, or a member whose own row says
   * role: 'admin'.
   *
   * The universal / community room is refused for EVERYONE including platform
   * admins — it has no owner and its picture is the app's own. That clause is
   * belt-and-braces: canOpenGroupInfo below is already `!activeRoom.isUniversal`
   * so the sheet holding the picker cannot be opened there at all. It is stated
   * anyway, because the next person to add a second entry point to the picker
   * should not have to rediscover the rule.
   */
  const canManageRoomAvatar = useMemo(() => {
    if (!activeRoom) return false;
    if (activeRoom.isUniversal || activeRoom.roomType === 'universal') return false;
    if (role === 'admin') return true;
    if (!user?.id) return false;
    if (activeRoom.createdBy?.id === user.id) return true;
    return (activeRoom.members || []).some(m => m.user.id === user.id && m.role === 'admin');
  }, [activeRoom, user?.id, role]);

  // Requirement / inventory composer state
  const [reqForm, setReqForm] = useState({ bhkType: '2BHK', budget: '', area: '', city: '', possessionNeeded: 'immediate', loanRequired: false, urgency: 'normal', clientNotes: '' });
  const [invForm, setInvForm] = useState({ bhkOptions: '', min: '', max: '', area: '', city: '', possessionStatus: 'ready', bankLoanAvailable: false, commissionPercent: '2', description: '' });

  useEffect(() => { onRoomOpenChange?.(!!activeRoom); }, [activeRoom, onRoomOpenChange]);
  // Publish AI availability upward (see the prop's comment). Derived from
  // aiAllowed so the hub's pills and this component's own AI chrome can never
  // disagree about whether the open room is the AI room.
  useEffect(() => { onAiAvailableChange?.(aiAllowed); }, [aiAllowed, onAiAvailableChange]);

  // Load the avatar fallback cache from storage. Re-runs whenever a room opens
  // or closes (activeRoom?.id goes to undefined on close), so returning to the
  // list always re-reads AsyncStorage and the rows reflect whatever was just
  // cached.
  //
  // This used to ALSO copy the open room's entry into customProfileIcon /
  // customProfileImage for the header and the group-info sheet. That second
  // mirror is gone — those surfaces resolve from room.avatar plus this cache
  // directly now, so there is nothing left to keep in sync here.
  useEffect(() => {
    const loadProfiles = async () => {
      setAvatarCache(await loadRoomProfilePictures());
    };
    loadProfiles();
  }, [activeRoom?.id]);

  // Sequence guard: a slow earlier response must not overwrite a newer one.
  const roomsSeqRef = useRef(0);

  const loadRooms = useCallback(async (query: string) => {
    const seq = ++roomsSeqRef.current;
    try {
      // A successful (re)load clears any earlier error, so the empty state
      // goes back to its honest "no groups" copy.
      setRoomsError(null);
      // BUG-09: previously `const q = query !== undefined ? query : search` —
      // the `search` state was captured in the closure, so a stale value from
      // an earlier render could win over the caller's explicit query. Now the
      // signature requires a query string; every call site already passes one.
      // The deps array drops `search` (now []) so the callback is stable and
      // the roomsSeqRef guard handles response ordering.
      const q = query ?? '';
      const data = await groupChatApi.getRooms(q ? { search: q } : undefined);
      if (seq !== roomsSeqRef.current) return; // a newer request already answered
      setMyRooms(data.myRooms);
      setDiscoverRooms(data.discoverRooms);
    } catch (e: any) {
      // BUG-04: previously `catch { /* silent */ }` — the user saw an empty list
      // indistinguishable from "no groups yet". Surface the failure instead.
      if (seq === roomsSeqRef.current) {
        setRoomsError(e?.message || 'Groups load nahi ho paye');
        setMyRooms([]);
        setDiscoverRooms([]);
      }
    }
    finally { if (seq === roomsSeqRef.current) setLoading(false); }
  }, []);

  // Debounced search. `search` is bound directly to the input, so this used to
  // fire one request per keystroke with no debounce and no ordering guarantee —
  // typing "besa" issued four requests and whichever landed last won.
  useEffect(() => {
    if (!search) { loadRooms(''); return; }
    const t = setTimeout(() => loadRooms(search), 350);
    return () => clearTimeout(t);
  }, [search, loadRooms]);

  // BUG-04's retry: the "Dobara try karein" button in the error state. Loading
  // goes true first so the spinner shows during the round-trip (loadRooms only
  // clears it in its finally).
  const retryLoadRooms = useCallback(() => {
    setRoomsError(null);
    setLoading(true);
    loadRooms(search);
  }, [search, loadRooms]);

  // Owner → published-project-count map, for the Property Groups chip only.
  //
  // Lazy on purpose: the Groups pane mounts every time the hub opens, and only
  // the Property Groups chip ever needs this number, so paying for the request
  // on mount would charge every user for a filter most of them never tap. It
  // runs once — the `=== null` guard stops a second run when the chip is tapped
  // again — and goes through fetchPublicProjectsRaw(), which already holds a
  // shared 60 s cache over /public/projects. Do NOT add another fetch of that
  // list; four screens used to request it independently and that is exactly the
  // duplication the shared cache exists to prevent.
  useEffect(() => {
    if (groupFilter !== 'property' || publishedCountByOwner !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const projects = await fetchPublicProjectsRaw();
        const counts: Record<string, number> = {};
        for (const p of projects || []) {
          // owner arrives populated (an object with _id) from getPublished(), but
          // a bare id string is still possible, so both shapes are normalised to
          // the same string the room transform produces for project.owner.id.
          const ownerId = String((p as any)?.owner?._id || (p as any)?.owner?.id || (p as any)?.owner || '');
          if (!ownerId) continue;
          counts[ownerId] = (counts[ownerId] || 0) + 1;
        }
        if (!cancelled) setPublishedCountByOwner(counts);
      } catch {
        // An empty map, not null: the chip then judges rooms on the profile half
        // of the rule alone, which still surfaces something. Leaving it null
        // would both show nothing and retry the failed request on every render.
        if (!cancelled) setPublishedCountByOwner({});
      }
    })();
    return () => { cancelled = true; };
  }, [groupFilter, publishedCountByOwner]);

  // Load the saved disappearing-messages setting once.
  // P6-03b: keyed on the user id (was `[]`), so it only reads for a resolved
  // user and a late read cannot land after the user changed.
  useEffect(() => {
    if (!user?.id) return;
    let live = true;
    disappearStorage.get().then(ms => { if (live) setDisappearMs(ms); });
    return () => { live = false; };
  }, [user?.id]);

  // Append a message only if it isn't already present (dedup by id). Prevents
  // duplicates from optimistic append + socket echo, and stray double-renders.
  const appendMessage = useCallback((msg: GroupMessage) => {
    setMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
    setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 100);
  }, []);

  // Real-time incoming messages
  // `socket.ready` is in the deps on purpose: on a cold start this effect can run
  // before getSocket() resolves, in which case the subscription was a silent
  // no-op and the room received no live messages until it was reopened.
  useEffect(() => {
    const unsub = socket.onGroupMessage((msg: any) => {
      const incomingRoom = String(msg.room || msg.roomId || '');
      if (!incomingRoom) return;

      // A message for the room on screen is appended; one for any OTHER room
      // bumps that room's unread badge instead of being dropped. Without this the
      // badge only refreshed on a full room-list reload.
      if (activeRoom?.id && incomingRoom === activeRoom.id) {
        // appendMessage dedups by id, so an echo of our own optimistic message
        // won't create a duplicate.
        appendMessage(normalizeMsg(msg, activeRoom.id));
        return;
      }

      // Mirrors the server-side count: own messages and system notices never
      // contribute to unread.
      const senderId = String(msg.sender?._id || msg.sender?.id || '');
      if (senderId && user?.id && senderId === user.id) return;
      if (msg.messageType === 'system') return;

      setMyRooms(prev => prev.map(r => (
        r.id === incomingRoom
          ? { ...r, unreadCount: (r.unreadCount || 0) + 1, lastActivity: msg.createdAt || r.lastActivity }
          : r
      )));
    });
    return unsub;
  }, [activeRoom?.id, socket.onGroupMessage, socket.ready, appendMessage, user?.id]);

  // A card changed in place (a Picker accepted a site visit request): swap it in the open thread so every
  // member sees "Accepted by ..." without reloading.
  useEffect(() => {
    const unsub = socket.onGroupMessageUpdated((msg: any) => {
      const incomingRoom = String(msg.room || msg.roomId || '');
      if (!activeRoom?.id || incomingRoom !== activeRoom.id) return;
      const next = normalizeMsg(msg, activeRoom.id);
      setMessages(prev => prev.map(m => (m.id === next.id ? next : m)));
    });
    return unsub;
  }, [activeRoom?.id, socket.onGroupMessageUpdated, socket.ready]);

  // Someone removed a message (e.g. a builder taking their photo down). Drop it
  // from the open thread so every member's view converges without a reload.
  useEffect(() => {
    const unsub = socket.onGroupMessageDeleted(({ roomId, messageId }) => {
      if (!activeRoom?.id || String(roomId) !== activeRoom.id) return;
      setMessages(prev => prev.filter(m => m.id !== String(messageId)));
    });
    return unsub;
  }, [activeRoom?.id, socket.onGroupMessageDeleted, socket.ready]);

  // Admin "Restart Universal Group" cleared every message server-side; empty the
  // open thread so members see the fresh group without reopening it.
  useEffect(() => {
    const unsub = socket.onGroupMessagesCleared(({ roomId }) => {
      if (!activeRoom?.id || String(roomId) !== activeRoom.id) return;
      setMessages([]);
    });
    return unsub;
  }, [activeRoom?.id, socket.onGroupMessagesCleared, socket.ready]);

  /**
   * Writes a server-authoritative avatar onto the open room and both cached room
   * lists at once, so the thread header and every list row converge in the same
   * commit without a refetch. The server returns the full room on all three
   * avatar endpoints precisely so this is possible.
   *
   * `avatar: undefined` is the cleared state, matching the contract: the field is
   * absent rather than set to a default, because what the default LOOKS like is
   * a rendering decision and resolveRoomAvatar owns it.
   *
   * Declared HERE, above the socket effect that depends on it, rather than down
   * with the three write handlers that also use it: a `const` in a component
   * body is in its temporal dead zone until the line that initialises it runs,
   * and an effect's dependency array is evaluated during render — so listing it
   * from an effect placed earlier in the body would throw on first render.
   */
  const applyRoomAvatar = useCallback((roomId: string, avatar: GroupRoom['avatar']) => {
    const patch = (r: GroupRoom): GroupRoom => (r.id === roomId ? { ...r, avatar } : r);
    setActiveRoom(prev => (prev ? patch(prev) : prev));
    setMyRooms(prev => prev.map(patch));
    setDiscoverRooms(prev => prev.map(patch));
  }, []);

  // An admin changed the group's photo. Patch it in place so the thread header
  // and the list row both follow without a refetch.
  //
  // `socket.ready` is in the deps for the same cold-start reason the neighbouring
  // effects document: the subscription silently no-ops if the socket did not
  // exist on the first run. activeRoom?.id deliberately is NOT — this handler
  // patches the cached room lists as well as the open room, so re-registering it
  // every time a room opens would be pure churn for no extra coverage.
  //
  // The server emits on channel `group_<roomId>`, which trackJoinGroup already
  // joins for the open room, so this only ever fires for the room the user is
  // in. It is NOT a substitute for the `avatar` field on the GET /rooms payload,
  // which is how every other row in the list learns its picture.
  //
  // No toast: another member changing a picture is not worth interrupting
  // whatever this user is doing.
  //
  // AsyncStorage is written as well as the in-memory map. Updating memory alone
  // made a live-learned picture last only for the session — see
  // cacheServerPushedAvatar for why that defeated the cache's only purpose.
  useEffect(() => {
    const unsub = socket.onGroupAvatarUpdated(({ roomId, avatar }) => {
      const id = String(roomId || '');
      if (!id) return;
      const next = avatar && (avatar.type === 'icon' || avatar.type === 'image') && avatar.value
        ? { type: avatar.type, value: avatar.value, key: avatar.key ?? null }
        : undefined;
      applyRoomAvatar(id, next);
      // Deliberately outside the setAvatarCache updater below: a state updater
      // must stay pure, and React may call it more than once for one dispatch.
      void (next
        ? cacheServerPushedAvatar(id, { type: next.type, value: next.value })
        : removeCachedRoomAvatar(id));
      setAvatarCache(prev => {
        if (!next) {
          if (!prev[id]) return prev;
          const cleared = { ...prev };
          delete cleared[id];
          return cleared;
        }
        // A localUri from this device's own previous upload must not be carried
        // onto someone else's new picture, so it is dropped unless the value is
        // unchanged.
        const keepLocal = prev[id]?.type === 'image' && prev[id]?.value === next.value ? prev[id].localUri : undefined;
        return { ...prev, [id]: { type: next.type, value: next.value, localUri: keepLocal } };
      });
    });
    return unsub;
  }, [socket.onGroupAvatarUpdated, socket.ready, applyRoomAvatar]);

  // activeProjectId() is a plain function and cannot go in a dep array, hence
  // this memo — it is the id the drawer fetches and the key both effects watch.
  const drawerProjectId = useMemo(
    () => String((activeRoom?.project as any)?.id || (activeRoom?.project as any)?._id || ''),
    [activeRoom?.project]
  );

  // True while the open thread is a property group room (roomType 'project').
  // This is the same gate the thread header's building icon and ⋮ use, so the
  // collapsible property header and those controls can never disagree about
  // which rooms count as property rooms. Builder rooms and area rooms stay
  // excluded on purpose: the builder strip owns the builder-room layout, and
  // area rooms have no project to show.
  const propertyHeaderActive = activeRoom?.roomType === 'project';

  // Mirror of drawerProjectId for the Retry handler below. Retry lives OUTSIDE
  // the fetch effect, so it has no `alive` closure to check; without this ref a
  // slow retry for room A could resolve after the user moved to room B and
  // write A's project into B's drawer.
  const drawerProjectIdRef = useRef('');
  useEffect(() => { drawerProjectIdRef.current = drawerProjectId; }, [drawerProjectId]);

  // Clearing on a room switch is NOT cosmetic: without it the drawer's first
  // frame for room B renders room A's units, videos and brochure, because the
  // header comes from activeRoom.project instantly while the assets come from
  // the previously fetched project. drawerError is cleared for the same reason —
  // room A's failure must not be reported as room B's.
  // The collapse flag is reset here too: room A's "collapsed" choice must not
  // decide how room B's header first appears — every property room opens
  // expanded so the info is visible before the user has done anything.
  useEffect(() => { setDrawerProject(null); setDrawerError(null); setPropertyHeaderCollapsed(false); }, [drawerProjectId]);

  // Fetch the full project when EITHER drawer opens, or while a property room's
  // collapsible header is mounted. getById is REUSED on purpose: it already has a
  // short-TTL cache plus in-flight dedupe, so repeated opens cost nothing and no
  // second fetch path is introduced.
  //
  // Previous behaviour: this ran only for propertyDrawerVisible, which was fine
  // while that was the only drawer. The Actions drawer still needs the fetch
  // (dBrochure / dGallery / dVideos come from drawerProject, and the room
  // projection is only the first-frame fallback), the Details drawer needs it
  // for everything, and the property header reads the same state for its
  // gallery / brochure / map pills — so all three open it.
  //
  // The catch used to be `.catch(() => {})` with a comment choosing silence.
  // That was wrong for a user-initiated open: the sheet went short with no
  // spinner, no message and no way to try again, which is indistinguishable
  // from "this property has no data". The error is surfaced inline in the
  // Details section instead of a toast, because that is where the missing
  // content is.
  useEffect(() => {
    if ((!propertyDrawerVisible && !propertyDetailsVisible && !propertyHeaderActive) || !drawerProjectId) return;
    let alive = true;
    setDrawerError(null);
    setDrawerLoading(true);
    projectsApiExtended.getById(drawerProjectId)
      .then(p => { if (alive) setDrawerProject(p); })
      .catch((e: any) => { if (alive) setDrawerError(e?.message || 'Could not load property details'); })
      .finally(() => { if (alive) setDrawerLoading(false); });
    return () => { alive = false; };
  }, [propertyDrawerVisible, propertyDetailsVisible, propertyHeaderActive, drawerProjectId]);

  // Retry for the Details section's error state. `force: true` skips getById's
  // short-TTL cache — a plain call could serve the same failure window back
  // instantly, so the button would do nothing visible. Re-running the effect is
  // not an option here: nothing in its dep array changes when the user taps.
  const retryDrawerFetch = useCallback(() => {
    const forId = drawerProjectIdRef.current;
    if (!forId) return;
    setDrawerError(null);
    setDrawerLoading(true);
    projectsApiExtended.getById(forId, { force: true })
      .then(p => { if (drawerProjectIdRef.current === forId) setDrawerProject(p); })
      .catch((e: any) => {
        if (drawerProjectIdRef.current === forId) setDrawerError(e?.message || 'Could not load property details');
      })
      .finally(() => { if (drawerProjectIdRef.current === forId) setDrawerLoading(false); });
  }, []);

  // Live unit-grid updates. Someone else marked a unit (or regenerated the
  // grid) in a room this user has open: patch the open detail sheet if it shows
  // that project, patch the open property drawer too, refresh the builder card's
  // counts, and drop the project cache so the next sheet open does not serve the
  // old grid for up to 60 s.
  useEffect(() => {
    const unsub = socket.onProjectUnitsUpdated(({ projectId, unit, units, counts }) => {
      const pid = String(projectId || '');
      if (!pid) return;
      projectsApiExtended.invalidateProjectCache(pid);
      setViewProperty((vp: any) => {
        if (!vp || vp.shareProjectId !== pid) return vp;
        if (Array.isArray(units)) return { ...vp, units: units.map((u: any) => ({ ...u, _id: String(u._id) })) };
        if (unit?._id) {
          const id = String(unit._id);
          return { ...vp, units: (vp.units || []).map((u: ProjectUnit) => (u._id === id ? { ...u, ...unit, _id: id } : u)) };
        }
        return vp;
      });
      // Same patch for the property drawer's read-only grid. This is the ONLY
      // write path the drawer has: without it a member with the drawer open
      // while someone else marks a flat keeps seeing a stale grid until they
      // close and reopen. transformUnit stringifies `_id`, so comparing ids this
      // way is consistent on both the fetched and the socket path.
      setDrawerProject((dp) => {
        if (!dp || String(dp.id || (dp as any)._id) !== pid) return dp;
        if (Array.isArray(units)) return { ...dp, units: units.map((u: any) => ({ ...u, _id: String(u._id) })) };
        if (unit?._id) {
          const id = String(unit._id);
          return { ...dp, units: (dp.units || []).map((u: ProjectUnit) => (u._id === id ? { ...u, ...unit, _id: id } : u)) };
        }
        return dp;
      });
      if (counts) {
        setBuilderProjects(prev => prev.map(p => (p.id === pid ? { ...p, unitCounts: counts } : p)));
      }
    });
    return unsub;
  }, [socket.onProjectUnitsUpdated, socket.ready]);

  // Another member may delete the group while this screen is open. Close the
  // thread immediately instead of leaving a dead composer that only fails on
  // the next send.
  useEffect(() => {
    const unsub = socket.onGroupDeleted((data) => {
      if (!activeRoom?.id || String(data.roomId) !== activeRoom.id) return;
      socket.leaveGroup(activeRoom.id);
      setMyRooms(prev => prev.filter(r => r.id !== activeRoom.id));
      setActiveRoom(null);
      setMessages([]);
      // Group info has to close explicitly. This path used to close only the
      // (now deleted) room dropdown, so the sheet unmounted with the thread
      // while its visible flag stayed true — and then re-mounted already open
      // over the next room the user entered.
      setShowGroupInfo(false);
      // Both property drawers need the same treatment, and neither used to get
      // it. Their `visible={… && !!activeRoom}` gate only HID them once the room
      // went away; the flag stayed true, so the drawer re-appeared unasked over
      // the next project room the user opened.
      setPropertyDrawerVisible(false);
      setPropertyDetailsVisible(false);
      // Same for the card sheet and the builder ⋮ menu: both act on this room.
      setShowCardSend(false);
      setShowGroupMenu(false);
      toast.show(data.message || 'This group was deleted', 'info');
    });
    return unsub;
  }, [activeRoom?.id, socket.onGroupDeleted, socket.ready, socket.leaveGroup, toast]);

  // Re-assert room membership once the socket becomes available, for the case
  // where openRoom ran before it existed.
  useEffect(() => {
    if (socket.ready && activeRoom?.id) socket.joinGroup(activeRoom.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket.ready, activeRoom?.id]);

  // Stable identity: this is the onPress passed to every memoised room row, so a
  // fresh function each render would change the rows' props and defeat the memo.
  // The previously-open room is read from a ref instead of the `activeRoom` state
  // so the callback does not need to change when a room opens.
  const activeRoomIdRef = useRef<string | null>(null);
  useEffect(() => { activeRoomIdRef.current = activeRoom?.id ?? null; }, [activeRoom?.id]);
  // Same mirror trick as aiModeRef: aiResetToLanding is handed to the parent hub
  // ONCE through onActionsReady and called much later, so reading `aiRoom` from
  // the closure would capture the first render's null forever. Keeping the
  // callback identity stable also matters — the hub's publish effect depends on
  // it, so a fresh identity per room change would re-fire that effect.
  const aiRoomRef = useRef<GroupRoom | null>(null);
  useEffect(() => { aiRoomRef.current = aiRoom; }, [aiRoom]);

  // Room most recently requested by openRoom, set synchronously (activeRoomIdRef
  // only follows after a render). Used to drop stale responses.
  const openingRoomIdRef = useRef<string | null>(null);

  const openRoom = useCallback(async (room: GroupRoom) => {
    const previousId = activeRoomIdRef.current;
    if (previousId) socket.leaveGroup(previousId);
    // Switching rooms directly (Open Group from a card) skips closeRoom, so
    // stamp the room being left as read here too — same reason as closeRoom.
    if (previousId && previousId !== room.id) groupChatApi.markRoomRead(previousId).catch(() => {});
    setActiveRoom(room);
    setMessages([]);
    setLoadingMsgs(true);
    setPostMode('text');
    // Allow the thread list one scroll-to-end for this freshly opened room; see
    // didInitialScrollRef. Later background message updates no longer scroll.
    didInitialScrollRef.current = false;
    socket.joinGroup(room.id);

    // Clear the unread badge locally straight away so the list is already
    // correct when the user comes back, then persist it. A failed mark-read is
    // deliberately silent — a stale badge is not worth an error toast.
    setMyRooms(prev => prev.map(r => (r.id === room.id ? { ...r, unreadCount: 0 } : r)));
    groupChatApi.markRoomRead(room.id).catch(() => {});

    // A company group shows that builder's properties as cards. Reset first so
    // the previous builder's inventory is never visible while this one loads.
    setBuilderProjects([]);
    // A property picked in the previous builder room must not leak into this one.
    setSiteVisitTarget(null);
    setShowVisitPicker(false);
    // Reset the carousel too. `currentCardIndex` was never cleared here, so
    // switching from a builder with 8 properties to one with 2 resumed the
    // auto-scroll at index 5 and the strip sat parked past its own content. The
    // measurements belong to the strip that is going away, so they go with it.
    currentCardIndex.current = 0;
    setStripMetrics({ viewport: 0, content: 0 });
    // …and un-pause it. The pause flag was NOT reset here, and that made the
    // pause permanent: tapping a property card's Open Group fires the strip's
    // onTouchStart (the touch is a descendant of the ScrollView), so
    // pauseAutoScroll sets autoScrollPaused = true and onTouchEnd arms the 1 s
    // resume. The join lands inside that second and this reset changes the
    // auto-scroll effect's deps — and an effect cleanup runs before every
    // re-run, not only on unmount, so it cancelled the armed resume while the
    // flag stayed true. canScroll was then false in every builder strip for the
    // life of the component, since only another touch-release clears it.
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    setAutoScrollPaused(false);
    const builderId = room.roomType === 'builder' ? room.builder?.id : '';
    // Both loads below are guarded against a newer openRoom. Without this, a
    // slow response for the room the user just LEFT landed last: its messages
    // replaced the new room's thread, and its builder's property cards showed
    // under the new builder's header.
    const isCurrent = () => openingRoomIdRef.current === room.id;
    openingRoomIdRef.current = room.id;
    if (builderId) {
      setLoadingBuilderProjects(true);
      projectsApiExtended.getOwnerPortfolio(builderId)
        .then(res => { if (isCurrent()) setBuilderProjects(res.projects); })
        .catch(() => { if (isCurrent()) setBuilderProjects([]); })
        .finally(() => { if (isCurrent()) setLoadingBuilderProjects(false); });
    }

    try {
      const msgs = await groupChatApi.getMessages(room.id);
      if (!isCurrent()) return;
      setMessages(msgs);
      // Property rooms open showing the collapsible property header at the TOP
      // of the list; pinning to the bottom here (previous behaviour, kept for
      // every other room) would scroll that header out of view on open and
      // defeat the feature. Later sent/appended messages still scroll via
      // appendMessage, so the thread keeps its live-follow behaviour.
      if (room.roomType !== 'project') {
        setTimeout(() => flatRef.current?.scrollToEnd({ animated: false }), 150);
      }
    } catch { /* silent */ }
    finally { if (isCurrent()) setLoadingMsgs(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket.joinGroup, socket.leaveGroup]);

  // D12: after a socket reconnect (network blip, AppState resume) refetch the
  // open room and merge. PREVIOUS BEHAVIOUR: rejoinAll restored live delivery
  // but anything sent while offline never appeared until the room was reopened.
  // Same stale guard as openRoom (openingRoomIdRef) plus activeRoomIdRef, since
  // closeRoom does not clear openingRoomIdRef. The merge never clears, reorders
  // or duplicates what is on screen (appendMessage semantics).
  useEffect(() => socket.onReconnect(() => {
    const roomId = openingRoomIdRef.current;
    if (!roomId || activeRoomIdRef.current !== roomId) return;
    groupChatApi.getMessages(roomId)
      .then(fetched => {
        if (openingRoomIdRef.current !== roomId || activeRoomIdRef.current !== roomId) return;
        setMessages(prev => mergeFetchedMessages(prev, fetched));
      })
      .catch(() => { /* next reconnect or reopen tries again */ });
  }), [socket.onReconnect]);

  // Pause / resume helpers for the property strip. Declared above the effect so
  // the ScrollView's four touch handlers share ONE resume timer. Previously each
  // of onTouchEnd / onScrollEndDrag called its own anonymous setTimeout with no
  // stored handle, so two of them could race and neither could be cleared — a
  // resume could fire after the thread had unmounted and call setState on a dead
  // component.
  const pauseAutoScroll = useCallback(() => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    setAutoScrollPaused(true);
  }, []);
  const scheduleResume = useCallback(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
      setAutoScrollPaused(false);
    }, 1000);
  }, []);

  /**
   * Auto-scroll for the builder property-card carousel: advance one card every
   * BUILDER_STRIP_AUTOSCROLL_MS, pause while the user has a finger down, resume
   * ~1 s after release, and loop back to the start at the end.
   *
   * The dwell used to be spelled "3.5 s" here in prose AND as a bare `3500` in
   * the setInterval below, so the comment could go stale the moment the literal
   * was tuned. Both now point at the one module-level constant.
   *
   * WHY THIS WAS REWRITTEN — two previous attempts never scrolled at all.
   * The old effect's start condition was
   * `builderProjects.length > 1 && !autoScrollPaused && builderScrollRef.current`.
   * That last term is a REF, and reading a ref cannot schedule a re-run, so the
   * effect only ever got the one pass its state deps gave it. And on that pass
   * the ref was always null: `openRoom` resolves the portfolio with
   * `.then(setBuilderProjects)` and `.finally(() => setLoadingBuilderProjects(false))`,
   * which are two separate microtasks and therefore two separate React renders.
   * On the first render `builderProjects.length` is already N (the dep changed, so
   * the effect ran) but `loadingBuilderProjects` is still true, so the JSX below
   * was still rendering the ActivityIndicator and the ScrollView did not exist.
   * On the second render the ScrollView mounted and attached the ref — but no dep
   * had changed, so the effect never ran again. No interval was ever created.
   *
   * The fix is to gate on STATE that can only be written after the ScrollView has
   * laid out (`stripMetrics`, fed by onLayout / onContentSizeChange) and to read
   * the ref inside the interval instead of gating on it. The per-tick distance
   * also comes from that measurement now (cardStride) instead of the old
   * hardcoded 196.
   */
  useEffect(() => {
    if (autoScrollTimer.current) {
      clearInterval(autoScrollTimer.current);
      autoScrollTimer.current = null;
    }

    // `content > viewport` is both the "ScrollView has laid out" proof and the
    // "there is actually somewhere to scroll" check — a strip whose cards all fit
    // on screen must not twitch.
    const canScroll =
      builderProjects.length > 1 &&
      !autoScrollPaused &&
      stripMetrics.content > stripMetrics.viewport;

    if (canScroll) {
      autoScrollTimer.current = setInterval(() => {
        const sv = builderScrollRef.current;
        if (!sv) return;
        const stride = cardStride(stripMetrics.content, builderProjects.length);
        const maxOffset = Math.max(0, stripMetrics.content - stripMetrics.viewport);
        // Wrap on real content width rather than on card count: `index % length`
        // produced a final tick that asked for an offset the ScrollView clamped
        // away, so the strip looked stuck for one beat before jumping back to 0.
        //
        // But wrapping the moment `next * stride` merely EXCEEDS maxOffset threw
        // away the last bit of travel: 3×186dp cards in a 360dp viewport give
        // content 606, maxOffset 246, stride 196 — the tick for the third card
        // wants 392, overshoots, and used to jump straight home, so the offset
        // that finally brings the last card fully into view was never reached.
        // Now the target is CLAMPED to maxOffset (that end position gets its own
        // beat) and we only loop once we are already sitting there.
        const currentX = Math.min(currentCardIndex.current * stride, maxOffset);
        const atEnd = currentX >= maxOffset - 1; // -1 absorbs sub-pixel layout
        const next = atEnd ? 0 : currentCardIndex.current + 1;
        const x = atEnd ? 0 : Math.min(next * stride, maxOffset);
        currentCardIndex.current = next;
        sv.scrollTo({ x, animated: true });
      }, BUILDER_STRIP_AUTOSCROLL_MS);
    }

    return () => {
      if (autoScrollTimer.current) {
        clearInterval(autoScrollTimer.current);
        autoScrollTimer.current = null;
      }
      if (resumeTimerRef.current) {
        clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
    };
  }, [builderProjects.length, autoScrollPaused, stripMetrics.viewport, stripMetrics.content]);

  const closeRoom = () => {
    if (activeRoom) {
      socket.leaveGroup(activeRoom.id);
      // Mark read again on the way out. The server counts unread as messages
      // after lastReadAt, which was only stamped on OPEN — so everything that
      // arrived while the user sat in the room came back as an unread badge
      // on the next room-list refresh. Silent, like the open-time call.
      groupChatApi.markRoomRead(activeRoom.id).catch(() => {});
      setMyRooms(prev => prev.map(r => (r.id === activeRoom.id ? { ...r, unreadCount: 0 } : r)));
    }
    setActiveRoom(null);
    // Group info describes the room being left — leaving it open over the room
    // list would show a sheet whose Exit/Delete actions no longer have a target.
    setShowGroupInfo(false);
    // Same for both property drawers, which previously were cleared NOWHERE.
    // The `visible={… && !!activeRoom}` gate only hid them while no room was
    // open, so the flag survived and the drawer popped straight back up over the
    // next project room.
    setPropertyDrawerVisible(false);
    setPropertyDetailsVisible(false);
    setShowCardSend(false);
    setShowGroupMenu(false);
  };

  /**
   * The thread header's back control.
   *
   * In the AI Leads pane the user can now land in a PROPERTY room (Join Group on
   * a match row), and that room is not somewhere this pane can simply close out
   * of: `closeRoom()` would strand the pane on this component's own room list —
   * search bar, Discover rows, Create Group — which is not a view the AI Leads
   * pane is supposed to have at all. So from a non-AI room we go back to the AI
   * room instead, which is the view the user came from. Everywhere else (the
   * Groups pane) the behaviour is unchanged: close the thread, return to the list.
   */
  const handleThreadBack = () => {
    const ai = aiRoomRef.current;
    if (showGroupInfo) {
      // Back press inside the Group Info modal should close the modal,
      // not the room. Without this, Android back skipped the modal and
      // called closeRoom() while the info sheet was still visible.
      setShowGroupInfo(false);
      setShowGroupMenu(false);
      return;
    }
    if (ai && activeRoom && activeRoom.id !== ai.id) {
      openRoom(ai);
      return;
    }
    closeRoom();
  };

  // Android hardware back = the header back control. Previously there was no
  // BackHandler at all, so back with a room open popped/exited the whole screen
  // instead of returning to the list (or to the AI room). Enabled exactly when
  // the header back is shown (same expression as `showThreadBack` below, which
  // can't be used here because it is computed after this hook). PropertyMap's
  // Join Group modal passes hideThreadBack with no aiRoom → nothing registered,
  // and that modal's own onRequestClose keeps owning back. Focus-gated because
  // Sidebar's router.push leaves this screen mounted underneath.
  const threadBackRef = useRef(handleThreadBack);
  threadBackRef.current = handleThreadBack;
  const hardwareBackEnabled = !!activeRoom && (!hideThreadBack || (!isAiRoom && !!aiRoom));
  useFocusEffect(useCallback(
    () => registerHardwareBack(BackHandler, hardwareBackEnabled, threadBackRef),
    [activeRoom?.id, hardwareBackEnabled],
  ));

  /**
   * Media & Links for the group-info sheet, loaded only when that sheet is
   * actually opened. Deliberately NOT loaded on room open: the Groups list and
   * thread must not get slower for a section most taps never reach.
   *
   * The endpoint lands in the backend phase of this feature, so a failure here is
   * expected on the current server and is treated as "no media yet" — an empty
   * section, never an error toast. TODO(backend phase): once
   * GET /group-chat/rooms/:roomId/media ships, this starts returning real data
   * with no client change.
   */
  useEffect(() => {
    if (!showGroupInfo || !activeRoom?.id) return;
    let cancelled = false;
    setLoadingGroupMedia(true);
    groupChatApi.getRoomMedia(activeRoom.id)
      .then(res => { if (!cancelled) setGroupMedia({ media: res.media, links: res.links }); })
      .catch(() => { if (!cancelled) setGroupMedia({ media: [], links: [] }); })
      .finally(() => { if (!cancelled) setLoadingGroupMedia(false); });
    return () => { cancelled = true; };
  }, [showGroupInfo, activeRoom?.id]);

  // A different room's media must never show under this room's name.
  useEffect(() => { setGroupMedia(null); }, [activeRoom?.id]);

  // When used as the AI Lead Matching section, auto-open the Universal room so
  // the group chat shows directly (no room-list step). Runs once after rooms load.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenUniversal || autoOpenedRef.current || activeRoom || loading) return;
    const universal = myRooms.find(r => r.isUniversal) || myRooms.find(r => /hit community/i.test(r.name));
    if (universal) {
      autoOpenedRef.current = true;
      // Remember WHICH room this was before opening it. `aiAllowed` used to be
      // derived from the autoOpenUniversal prop, which stayed true for every
      // room this pane later opened; capturing the resolved room here is what
      // lets isAiRoom above be an identity test and still honour the
      // `/hit community/` name fallback on the line before.
      setAiRoom(universal);
      openRoom(universal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenUniversal, myRooms, loading, activeRoom]);

  // (The match-count prefetch effect that used to sit here now lives directly
  // below the loadMyMatches declaration — it calls that callback, and up here it
  // referenced it ~400 lines before it was declared.)

  // Single composer handler: routes to AI when AI mode is on, else to the group.
  const handleComposerSend = () => {
    const t = text.trim();
    if (!t) return;
    // aiActive, not aiMode: routing on raw aiMode meant that if the assistant was
    // still mounted from another pane, a message typed in a PROPERTY group would
    // be swallowed as an AI answer instead of being posted to the group.
    if (aiActive) {
      // Private AI answer — never posted to the group.
      setText('');
      aiApiRef.current?.submitFreeText(t);
      return;
    }
    sendText();
  };

  // Visiting card: the body is ONLY the type. The server builds the card from
  // the sender's own User document (backend contract), so nothing the client
  // holds can change what the group sees. Same REST + appendMessage path as the
  // other structured sends: the socket echo dedups by id and the reconnect
  // refetch merges by id. Not optimistic, matching D4 (no local_ bubble).
  const sendVisitingCard = async () => {
    if (!activeRoom || sendingCard) return;
    const roomId = activeRoom.id;
    setSendingCard(true);
    try {
      const res = await groupChatApi.postMessage(roomId, { messageType: 'visiting_card' });
      if (res?.message && activeRoomIdRef.current === roomId) appendMessage(normalizeMsg(res.message, roomId));
      setShowCardSend(false);
      toast.show('Visiting card bhej diya 📇', 'success');
    } catch (e) {
      // The sheet stays open so the user can retry; the toast says why. A
      // backend without the new type answers 500 (enum validation), which
      // visitingCardSendError turns into "Server pe abhi live nahi hai".
      toast.show(visitingCardSendError(e), 'error');
    } finally {
      setSendingCard(false);
    }
  };

  const openScheduleVisit = () => {
    setShowAttachMenu(false);
    setShowGroupMenu(false);
    setPropertyDrawerVisible(false);
    setShowScheduleVisit(true);
  };

  // Action-bar Site Visit pill. Project room: the room's own project, as the attach entry
  // does. Builder room: previously no site-visit entry existed (no single project), so the
  // user picks one of the group's properties first.
  // The pill now BOOKS a visit for the member (a Picker then accepts it). It used to open the CRM-lead
  // form, which a plain member could not use; that form is still reachable from the booking sheet.
  const openSiteVisitPill = () => {
    if (activeRoom?.roomType === 'builder') {
      if (builderProjects.length === 0) { toast.show('No properties in this group yet', 'info'); return; }
      setShowVisitPicker(true);
      return;
    }
    if (scheduleVisitAllowed) setShowBookVisit(true);
  };

  // Picker taps Accept on a request card. The server enforces the role and "first Picker wins"; the card
  // is also updated for everyone through the group_message_updated socket event.
  const handleAcceptSiteVisit = useCallback(async (requestId: string) => {
    try {
      await siteVisitRequestsApi.accept(requestId);
      toast.show('You accepted this site visit. The user has been told.', 'success');
      setMessages(prev => prev.map(m => (m.siteVisitRequest?.request === requestId
        ? { ...m, siteVisitRequest: { ...m.siteVisitRequest, status: 'accepted' as const, acceptedByName: user?.name } }
        : m)));
    } catch (e: any) {
      toast.show(e?.message || 'Could not accept the site visit', 'error');
    }
  }, [toast, user?.name]);

  const openCardSend = () => {
    setShowAttachMenu(false);
    setShowGroupMenu(false);
    setPropertyDrawerVisible(false);
    setShowCardSend(true);
  };

  // Decision 3b: open the existing wizard; nothing is posted to the group. A
  // project room preselects its project, a builder room passes no params.
  const openQuotationForRoom = () => {
    setShowAttachMenu(false);
    setShowGroupMenu(false);
    setPropertyDrawerVisible(false);
    onBeforeNavigate?.();
    const params = quotationParamsForRoom(activeRoom);
    router.push((params
      ? { pathname: '/(dashboard)/quotation-new', params }
      : { pathname: '/(dashboard)/quotation-new' }) as any);
  };

  const openMyCardFromSheet = () => {
    setShowCardSend(false);
    onBeforeNavigate?.();
    router.push('/(dashboard)/my-card' as any);
  };

  const sendText = async () => {
    if (!text.trim() || !activeRoom) return;
    const content = text.trim();
    const roomId = activeRoom.id;
    setText('');
    let postedMessageId: string | undefined;
    try {
      // Persist via REST and append the created message immediately, so the
      // sender always sees their own message (independent of socket echo).
      // appendMessage dedups if the socket also echoes it back.
      const res = await groupChatApi.postMessage(roomId, { messageType: 'text', content });
      postedMessageId = res?.message?._id || res?.message?.id;
      if (res?.message) appendMessage(normalizeMsg(res.message, roomId));
    } catch (e) {
      // D4: PREVIOUS BEHAVIOUR: re-sent over the socket and appended a
      // `local_<timestamp>` bubble. That id never matched the server echo, so a
      // socket delivery showed the message twice, and a send that reached
      // neither path still looked sent. Now the text goes back into the box
      // (only if the user is still in this room) and the failure is said out
      // loud. Lead extraction is skipped: nothing was sent.
      if (activeRoomIdRef.current === roomId) setText(prev => restoreDraftAfterFailedSend(prev, content));
      toast.show(sendFailureMessage(e), 'error');
      return;
    }

    // Free-text lead detection (same as the website): after sending, run NLP
    // extraction. If a buy/sell/rent requirement is detected, offer to find
    // matches. Non-blocking — the message is already sent.
    try {
      const extraction = await leadMatchingApi.extract(content);
      if (extraction?.detected) {
        setLeadDetect({ extraction, messageId: postedMessageId });
      }
    } catch {
      // Extraction is non-blocking — ignore failures.
    }
  };

  // Confirm a detected free-text lead → run matching + persist (mirrors website).
  const confirmDetectedLead = async () => {
    if (!leadDetect || !activeRoom) return;
    setConfirmingLead(true);
    try {
      const ex = leadDetect.extraction;
      const res = await leadMatchingApi.confirm({
        originalText: ex.extractedFrom || '',
        messageId: leadDetect.messageId,
        roomId: activeRoom.id,
        source: 'group_chat',
        intent: ex.intent || 'requirement',
        params: ex.params,
      });
      const n = res?.matchCount ?? (res?.matches?.length || 0);
      toast.show(
        n > 0
          ? `✓ Lead saved — ${n} match${n > 1 ? 'es' : ''} found 🎯`
          : '✓ Lead saved — naya inventory aane par match batayenge',
        'success',
      );
      setLeadDetect(null);
      // Confirming wrote a new lead. leadMatchingApi.confirm already dropped the
      // api-level leads cache; this drops My Posts' own freshness window too, so
      // a sell/rent lead confirmed from chat shows up on the next sheet open
      // instead of waiting out the minute.
      postsFetchedAtRef.current = 0;
    } catch (e: any) {
      toast.show(e?.message || 'Could not find matches', 'error');
    } finally {
      setConfirmingLead(false);
    }
  };

  // ── Attachments: Camera / Gallery / PDF ──
  // Uploads to a GROUP-scoped R2 key, then posts the returned URL + metadata.
  // This works in universal/area rooms (no projectId required) and does not
  // mutate the linked project's gallery or brochure.
  const uploadAndSendAttachment = async (
    file: { uri: string; name: string; mimeType: string },
    kind: 'image' | 'file',
  ) => {
    if (!activeRoom) return;
    setUploading(true);
    setShowAttachMenu(false);
    try {
      const uploaded = await mediaApi.uploadGroupAttachment({
        roomId: activeRoom.id,
        uri: file.uri,
        name: file.name,
        mimeType: file.mimeType,
        kind,
      });
      if (!uploaded.url) throw new Error('Upload failed');

      const response = await groupChatApi.postMessage(activeRoom.id, {
        messageType: kind,
        content: uploaded.url,
        attachment: uploaded.attachment,
      });
      if (response?.message) appendMessage(normalizeMsg(response.message, activeRoom.id));

      toast.show(kind === 'image' ? 'Photo sent 📷' : 'PDF sent 📎', 'success');
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) {
      toast.show(e?.message || 'Could not send attachment', 'error');
    } finally {
      setUploading(false);
    }
  };

  const pickFromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { toast.show('Camera permission needed', 'error'); return; }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
    });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    await uploadAndSendAttachment(
      { uri: a.uri, name: a.fileName || `photo_${Date.now()}.jpg`, mimeType: a.mimeType || 'image/jpeg' },
      'image',
    );
  };

  const pickFromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast.show('Photos permission needed', 'error'); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    await uploadAndSendAttachment(
      { uri: a.uri, name: a.fileName || `image_${Date.now()}.jpg`, mimeType: a.mimeType || 'image/jpeg' },
      'image',
    );
  };

  const pickFile = async () => {
    // Backend intentionally accepts PDF here. Advertising */* caused Word/ZIP
    // files to be selectable and then fail after upload.
    const res = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      type: 'application/pdf',
    });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    await uploadAndSendAttachment(
      { uri: a.uri, name: a.name || `document_${Date.now()}.pdf`, mimeType: a.mimeType || 'application/pdf' },
      'file',
    );
  };

  const postRequirement = async () => {
    if (!activeRoom) return;
    if (!reqForm.budget || !reqForm.area) { toast.show('Budget and Area are required', 'error'); return; }
    const card = {
      bhkType: reqForm.bhkType,
      budget: Number(reqForm.budget),
      area: reqForm.area.trim(),
      city: reqForm.city.trim(),
      possessionNeeded: reqForm.possessionNeeded,
      loanRequired: reqForm.loanRequired,
      urgency: reqForm.urgency,
      clientNotes: reqForm.clientNotes.trim(),
    };
    try {
      const res = await groupChatApi.postMessage(activeRoom.id, { messageType: 'requirement_card', requirementCard: card });
      if (res?.message) appendMessage(normalizeMsg(res.message, activeRoom.id));
      const n = res?.message?.matchResults?.length || 0;
      toast.show(n > 0 ? `Posted — ${n} match${n > 1 ? 'es' : ''} found 🚀` : 'Posted — no matches yet', 'success');
      setReqForm({ bhkType: '2BHK', budget: '', area: '', city: '', possessionNeeded: 'immediate', loanRequired: false, urgency: 'normal', clientNotes: '' });
      setPostMode('text');
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) { toast.show(e?.message || 'Failed to post', 'error'); }
  };

  const postInventory = async () => {
    if (!activeRoom) return;
    if (!invForm.area || !invForm.min) { toast.show('Area and Min Price are required', 'error'); return; }
    const card = {
      bhkOptions: invForm.bhkOptions.split(',').map(s => s.trim()).filter(Boolean),
      priceRange: { min: Number(invForm.min), max: Number(invForm.max) || 0 },
      area: invForm.area.trim(),
      city: invForm.city.trim(),
      possessionStatus: invForm.possessionStatus,
      urgency: 'normal' as const,
      bankLoanAvailable: invForm.bankLoanAvailable,
      commissionPercent: Number(invForm.commissionPercent) || 0,
      description: invForm.description.trim(),
    };
    try {
      const res = await groupChatApi.postMessage(activeRoom.id, { messageType: 'inventory_card', inventoryCard: card });
      if (res?.message) appendMessage(normalizeMsg(res.message, activeRoom.id));
      toast.show('Inventory posted 📢', 'success');
      setInvForm({ bhkOptions: '', min: '', max: '', area: '', city: '', possessionStatus: 'ready', bankLoanAvailable: false, commissionPercent: '2', description: '' });
      setPostMode('text');
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) { toast.show(e?.message || 'Failed to post', 'error'); }
  };

  // Publish the AI-collected property draft as a REAL published project (so it
  // shows in Projects + becomes a match candidate) AND posts a group card.
  // Details come from the AI conversation — no manual form.
  const publishDraft = async () => {
    if (!activeRoom || !postDraft) return;
    setPostingDraft(true);
    try {
      const built = buildProjectFromDraft(postDraft);

      // 1) Create the project and publish it (real, matchable inventory).
      let projectId: string | undefined;
      try {
        const created = await projectsApiExtended.create(built.payload);
        projectId = created?.id;
        if (projectId) {
          try { await projectsApiExtended.publish(projectId); } catch { /* publish is best-effort */ }
        }
      } catch (e: any) {
        // Non-fatal: still post the group card so the user isn't blocked.
        console.warn('project create failed, posting card only:', e?.message);
      }

      // 2) Post the inventory card into the group (visible to members).
      // Attach the stable project ObjectId created above. Without this, cards in
      // the universal room had no way to open details, start a deal chat or call
      // the project's contact — all three buttons acted on an empty id.
      const inventoryCard: InventoryCard = {
        ...built.card,
        project: projectId || undefined,
      };
      const res = await groupChatApi.postMessage(activeRoom.id, { messageType: 'inventory_card', inventoryCard });
      if (res?.message) appendMessage(normalizeMsg(res.message, activeRoom.id));

      // 3) Save to the local posted list with a cooldown timestamp (per-property).
      const updated = await postedListStorage.add({ ...postDraft, projectId, postedAt: Date.now() });
      // Refresh the durable backend list so the new post shows even after a reinstall.
      // Both caches have to be dropped first or the refresh is a no-op: the leads
      // list is cached for 60 s in api.ts, and My Posts skips its loads entirely
      // while postsFetchedAtRef is fresh — either one on its own would hide the
      // user's brand-new post until the minute was up.
      invalidateLeadsCache();
      postsFetchedAtRef.current = 0;
      loadPostedLeads();
      setPostedList(updated);

      // 4) Clear the AI draft so it stops re-appearing as "Ready to post".
      aiApiRef.current?.clearDraft();
      toast.show(projectId ? 'Property posted & published 📢' : 'Property posted 📢', 'success');
      setPostDraft(null);
      // Refresh backend-sourced posted projects.
      loadMyProjects();
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) {
      toast.show(e?.message || 'Failed to post', 'error');
    } finally {
      setPostingDraft(false);
    }
  };

  // Re-post an already-published project's card into the group (after cooldown).
  // "Post to Group" in My Post uses these. Destination is the open room; with no
  // open room (My Post sheet opened from the Lead Match pane) it falls back to the
  // universal room instead of silently doing nothing, which is what the button did
  // before it was wired.
  const postTargetRoom = () =>
    activeRoom || aiRoom || myRooms.find(r => r.isUniversal) || myRooms.find(r => /hit community/i.test(r.name)) || null;

  const repostProject = async (project: any, disp: any) => {
    const room = postTargetRoom();
    if (!room) { toast.show('Group nahi mila, pehle group kholein', 'error'); return; }
    try {
      const card: InventoryCard = {
        project: project.id,
        projectName: project.name || project.projectName || disp.title,
        propertyType: project.propertyType || project.type || '',
        ...inventoryCardConfig(project),
        priceRange: { min: Math.round((project.startingPrice || 0) / 100000), max: 0 },
        area: project.location || '',
        city: project.city || '',
        possessionStatus: /ready/i.test(project.projectStatus || '') ? 'ready' : (project.projectStatus || 'ready'),
        urgency: 'normal',
        bankLoanAvailable: !!project.bankLoanAvailable,
        commissionPercent: 0,
        callNumber: project.cta?.callNumber || project.cta?.whatsappNumber || '',
        description: disp.fields.map((f: any) => `${f.label}: ${f.value}`).join(' • '),
      };
      const res = await groupChatApi.postMessage(room.id, { messageType: 'inventory_card', inventoryCard: card });
      if (res?.message && activeRoom && activeRoom.id === room.id) appendMessage(normalizeMsg(res.message, room.id));
      // Record a fresh cooldown timestamp for this project.
      const updated = await postedListStorage.add({
        title: disp.title, subtitle: disp.subtitle, price: disp.price,
        fields: disp.fields, isSellable: true, intent: 'sell',
        projectId: project.id, postedAt: Date.now(),
      } as any);
      setPostedList(updated);
      // A re-post rewrites this property's cooldown, which My Posts reads, so the
      // sheet's freshness marker is dropped — otherwise a re-open within the
      // minute could show the card with a stale cooldown.
      postsFetchedAtRef.current = 0;
      toast.show('Property re-posted to group 📢', 'success');
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) {
      toast.show(e?.message || 'Failed to post', 'error');
    }
  };

  // Re-post a posted-list entry that has no backend project (create had failed),
  // rebuilding the inventory card from its saved AI fields, and refresh cooldown.
  const repostFromEntry = async (entry: any, disp: any) => {
    const room = postTargetRoom();
    if (!room) { toast.show('Group nahi mila, pehle group kholein', 'error'); return; }
    try {
      const built = buildProjectFromDraft(entry);
      const inventoryCard: InventoryCard = {
        ...built.card,
        project: entry.projectId || undefined,
      };
      const res = await groupChatApi.postMessage(room.id, { messageType: 'inventory_card', inventoryCard });
      if (res?.message && activeRoom && activeRoom.id === room.id) appendMessage(normalizeMsg(res.message, room.id));
      const updated = await postedListStorage.add({ ...entry, postedAt: Date.now() } as any);
      setPostedList(updated);
      // Same reason as repostProject: the cooldown changed, so My Posts must
      // re-read rather than reuse its freshness window.
      postsFetchedAtRef.current = 0;
      toast.show('Property re-posted to group 📢', 'success');
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 150);
    } catch (e: any) {
      toast.show(e?.message || 'Failed to post', 'error');
    }
  };

  // Load the user's own published properties from the backend (source of truth,
  // survives reinstall). Server filters projects to the requesting user for agents.
  const loadMyProjects = useCallback(async () => {
    try {
      const all = await projectsApiExtended.getAll();
      setMyProjects(Array.isArray(all) ? all : []);
    } catch {
      setMyProjects([]);
    }
  }, []);

  // Load the user's AI-posted properties from the BACKEND.
  //
  // Every sell/rent conversation persists an ExtractedLead server-side, so this
  // is the durable record of "what I told the AI to sell" — it survives app
  // reinstall, unlike the local posted list (AsyncStorage gets wiped). Normal
  // add-project projects are not ExtractedLeads, so Post stays separate from
  // the Project section.
  //
  // `page: 1` is not cosmetic. loadMyMatches below asks for
  // `{ mineOnly: true, limit: 50, page: 1 }`, and leadMatchingApi.getLeads now
  // caches on the built query string — so stating page 1 explicitly makes this
  // request byte-identical to that one and the two collapse onto a single
  // response. Without it the only difference was a missing `page=1`, and the
  // component fetched the same page of the same list twice.
  const loadPostedLeads = useCallback(async () => {
    try {
      const res = await leadMatchingApi.getLeads({ mineOnly: true, limit: 50, page: 1 });
      const leads = Array.isArray(res?.leads) ? res.leads : [];
      // Only sellable inventory (sell / rent) — buyer requirements aren't "posts".
      const sellable = leads.filter((l: any) => {
        const dir = String(l?.direction || '').toLowerCase();
        return dir === 'sell' || dir === 'rent' || l?.intent === 'inventory';
      });
      setPostedLeads(sellable);
    } catch {
      setPostedLeads([]);
    }
  }, []);

  // ── AI action handlers ──
  // Reached only from the AI Leads hub's tab row, through the triggers this
  // component publishes via onActionsReady. They used to also be wired to My Post
  // / Matching pills rendered by this component; those moved into the hub's single
  // tab row, but the handlers themselves are unchanged. (The AI 3-dot menu is NOT
  // another entry point — it only offers Disappearing messages / End / Exit Chat.)
  // Post = show ALL properties the user has posted so far, plus (if present) the
  // current AI-collected draft as a postable card.
  /**
   * Freshness marker for the two backend lists behind My Posts. 0 = "never
   * loaded, or a write invalidated them".
   *
   * Every open of this sheet used to re-issue both requests, so closing and
   * re-opening it paid the full network cost again for data that had not changed.
   * A component-local marker is deliberate rather than a TTL cache on
   * projectsApiExtended.getAll(): that call is shared with projects.tsx and
   * marketplace.tsx and would need invalidating on every create / update /
   * publish / delete path in the app, which is a much larger blast radius than
   * this one sheet is worth. Each of the three post/re-post paths clears this
   * marker instead, so a property the user just posted is never hidden by it.
   */
  const postsFetchedAtRef = useRef(0);
  const POSTS_FRESH_MS = 60_000;

  const doPost = async () => {
    const list = await postedListStorage.getAll();
    setPostedList(list);
    // Awaited now, with a spinner in the sheet. Both were fire-and-forget before,
    // which is why the sheet opened empty and the count jumped from 0 to 32 a
    // moment later. allSettled is enough and no error branch is needed because
    // both loaders already swallow their own failures into empty arrays.
    const fresh = Date.now() - postsFetchedAtRef.current < POSTS_FRESH_MS;
    if (!fresh) {
      setPostsLoading(true);
      // Not awaited before the sheet opens below: the open must not wait on the
      // network, so this promise is handled on its own and only toggles the body.
      Promise.allSettled([loadMyProjects(), loadPostedLeads()])
        .then(() => { postsFetchedAtRef.current = Date.now(); })
        .finally(() => setPostsLoading(false));
    }
    const draft = aiApiRef.current?.getPostDraft();
    // Only treat the draft as postable if it's a new sellable draft not already
    // in the posted list (avoid showing a just-posted item twice as "draft").
    if (draft && draft.isSellable && draft.fields.length > 0) {
      setPostDraft(draft);
    } else {
      setPostDraft(null);
    }
    setExpandedId(null);
    setShowPost(true);
  };
  /**
   * Every project the current user's own requirements have matched, flattened
   * into the one real match card (MatchResultCard) and counted.
   *
   * WHY THIS REPLACED `doMatching`. The Matching pill used to call a `doMatching`
   * that read `aiApiRef.current.getCurrentParams()` and bailed with
   * "Please complete your requirement first" whenever no AI conversation was in
   * progress — which is the state the pill is normally tapped in, so the pill
   * showed a toast and no sheet. Its other branch fabricated rows from
   * `builderProjects`, a list only ever populated for `roomType: 'builder'` rooms,
   * while the pill only exists in the universal room — so that array was always
   * empty and the sheet reliably ended on "No matching properties available"
   * after a 1.5 s fake delay. Both branches are gone.
   *
   * `mineOnly: true` makes the server force `extractedBy = me`, so this is
   * strictly the signed-in user's own leads, even for admin/captain. The endpoint
   * populates each match's project, which is what the card needs. No backend
   * change was required.
   *
   * `silent` skips opening the sheet and the spinner — that is the mount-time
   * prefetch whose only job is to put a number on the pill.
   */
  const loadMyMatches = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent;
    if (!silent) {
      setShowMatching(true);
      setMatchingLoading(true);
      setMatchingError(null);
    }
    try {
      // PAGE THROUGH, do not read one number off the envelope.
      //
      // This used to be a single `getLeads({ limit: 50 })` whose `pagination` was
      // thrown away, so a user with 51+ leads silently had everything past the
      // first page dropped and the pill under-reported — the bug only hid because
      // small accounts never cross the page boundary.
      //
      // And `pagination.total` is NOT the pill's number: the endpoint counts
      // LEADS (requirements the user recorded), while the pill counts the
      // de-duplicated PROJECTS those leads matched. One lead can match twelve
      // projects and twelve leads can match one, so the two figures are unrelated.
      // That is why the fix is to fetch every page and feed the existing
      // de-duplication the full list, rather than to read a field.
      const LIMIT = 50;
      // Hard stop at 20 pages / 1000 leads. A server that reports a bad `pages`
      // (or starts ignoring `page`) would otherwise spin this loop forever on a
      // screen the user is waiting on; truncating a 1000-lead account is the far
      // less harmful failure.
      const MAX_PAGES = 20;

      const first = await leadMatchingApi.getLeads({ mineOnly: true, limit: LIMIT, page: 1 });
      const leads = Array.isArray(first?.leads) ? [...first.leads] : [];

      // Trust `pages` when the server sends it; derive it from total/limit only as
      // a fallback, because an older deploy may send one and not the other.
      const reportedPages = Number(first?.pagination?.pages);
      const reportedTotal = Number(first?.pagination?.total);
      const pageCount = Number.isFinite(reportedPages) && reportedPages > 0
        ? reportedPages
        : (Number.isFinite(reportedTotal) && reportedTotal > 0 ? Math.ceil(reportedTotal / LIMIT) : 1);

      // Sequential, not Promise.all: this is a background prefetch competing with
      // the room list and the thread for the same connection, and a user with
      // hundreds of leads would otherwise fire a burst big enough to matter to the
      // rate limiter.
      for (let page = 2; page <= Math.min(pageCount, MAX_PAGES); page++) {
        const next = await leadMatchingApi.getLeads({ mineOnly: true, limit: LIMIT, page });
        const batch = Array.isArray(next?.leads) ? next.leads : [];
        // An empty page means the list ran out earlier than `pages` claimed —
        // stop rather than keep asking for pages that cannot exist.
        if (batch.length === 0) break;
        leads.push(...batch);
      }

      // One project can match several of this user's requirements (a 2BHK Besa
      // lead and a 2BHK Nagpur lead both hit the same tower), so the flat list
      // has duplicates. Counting them twice would inflate the pill's number and
      // repeat the same card, so de-duplicate by projectId and keep the highest
      // score — the strongest reason the project matched at all.
      const byProject = new Map<string, MatchCard>();
      for (const lead of leads) {
        for (const m of (Array.isArray(lead?.matches) ? lead.matches : [])) {
          const p = m?.project;
          const projectId = String(p?._id || p?.id || '');
          // A dangling populate (the project was deleted after the match was
          // written) gives a row with no id and nothing to open. Drop it rather
          // than rendering a card whose Join Group cannot work.
          if (!projectId) continue;
          const card: MatchCard = {
            projectId,
            projectName: p?.projectName || 'Property',
            city: p?.city,
            location: p?.location,
            score: Number(m?.score || 0),
            slug: p?.slug,
            startingPrice: p?.pricing?.startingPrice,
            bhkOptions: p?.configuration?.bhkOptions,
            projectType: p?.projectType,
            propertyType: p?.propertyType,
            plotSizeRange: p?.configuration?.plotSizeRange,
            projectStatus: p?.projectStatus,
          };
          const existing = byProject.get(projectId);
          if (!existing || card.score > existing.score) byProject.set(projectId, card);
        }
      }
      const cards = Array.from(byProject.values()).sort((a, b) => b.score - a.score);

      setMatchingResults(cards);
      setMatchingError(null);
      setMatchCountKnown(true);
    } catch (e: any) {
      // Only a THROWN request is an error. An empty list is a legitimate answer
      // and gets the honest empty state in the sheet instead — showing an error
      // for it would read as "something broke" when nothing did.
      setMatchingResults([]);
      if (!silent) setMatchingError(e?.message || 'Could not load your matches');
      // Mark the count UNKNOWN regardless of `silent`. A silent failure must
      // still publish null, never 0 — the pill's badge treats 0 and null
      // differently on purpose, and `matchingError` cannot carry this because it
      // is deliberately only set when !silent (the prefetch has no sheet to
      // explain itself in).
      setMatchCountKnown(false);
    } finally {
      if (!silent) setMatchingLoading(false);
    }
    // onMatchCountChange is no longer called from in here: the count is published
    // by the effect below, derived from the SAME array the sheet renders. It used
    // to be pushed from these two branches using `cards.length`, which is the
    // pre-filter total — so once a joined match stopped being rendered the badge
    // still counted it and the pill said 9 over a list of 8.
    //
    // WHY the dep array was changed from [] to explicit state setters:
    // The empty array captured stale closures of setState functions from the first
    // render. When the Matching button was tapped, setShowMatching(true) targeted
    // a stale reference that no longer updated the live state, so the modal never
    // opened. React setState functions ARE stable, but explicitly listing them
    // documents the closure's actual dependencies and prevents future refactors
    // from breaking this assumption.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setShowMatching, setMatchingLoading, setMatchingError, setMatchingResults, setMatchCountKnown]);

  // Prefetch the match count once, so the hub's Matching pill can carry a number
  // before anyone taps it and the sheet then opens straight from state instead of
  // showing a spinner. Only in headerless mode — that is the AI Leads hub pane,
  // the one surface that renders the pill; the Groups pane has no pill and must
  // not pay for this request. The ref guard keeps it to ONE request per mount:
  // without it a failure would retry on every render.
  //
  // Declared HERE, immediately after loadMyMatches, deliberately: this effect
  // used to sit ~400 lines above that declaration. It worked only because an
  // effect body is a closure that runs after render, while the dep array is
  // evaluated DURING render — so adding loadMyMatches to the deps, which is
  // exactly what the suppressed exhaustive-deps rule asks for, would have thrown
  // a temporal-dead-zone ReferenceError before the component could mount. With
  // the declaration above it, the dep list below is now a safe thing to touch.
  const matchCountLoadedRef = useRef(false);
  useEffect(() => {
    if (!headerless || !activeRoom || matchCountLoadedRef.current) return;
    matchCountLoadedRef.current = true;
    loadMyMatches({ silent: true });
    // Intentionally not depending on loadMyMatches: the ref guard already makes
    // this once-per-mount, so a new callback identity must not re-trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headerless, activeRoom]);

  /**
   * Which of this user's matches are still worth showing, and how many.
   *
   * Once the user has joined a property's group there is nothing left for the
   * match row to offer — its only action is Join Group — so the row used to sit
   * there forever advertising a group the user is already inside. It now drops
   * out of the list the moment the join lands.
   *
   * "Already joined" comes from SERVER truth, not a local joined-set:
   * `myRooms` is GET /group-chat/rooms, which the backend answers with every room
   * where this user is a member (`getRooms` filters on `members.user`, with no
   * roomType filter), so a project room the user joined on another device or
   * before a reinstall is still counted. It also costs zero extra requests — the
   * list is already loaded on mount — and `handleJoinPropertyGroup` prepends the
   * freshly joined room to it, which is what makes the row vanish instantly
   * rather than on the next refresh.
   */
  // Every project that has an individual group (joined or still to discover).
  const groupProjectIds = useMemo(
    () => new Set([...myRooms, ...discoverRooms].map(r => String(r.project?.id || '')).filter(Boolean)),
    [myRooms, discoverRooms],
  );
  const joinedProjectIds = useMemo(
    () => new Set(myRooms.map(r => String(r.project?.id || '')).filter(Boolean)),
    [myRooms],
  );

  /**
   * The same membership truth as `joinedProjectIds` above, and deliberately the
   * same `myRooms` source, so there is exactly one answer to "is this user in
   * that property's group" and still zero extra requests: myRooms is
   * GET /group-chat/rooms, every room where this user is a member (no roomType
   * filter), so a room joined on another device or before a reinstall still
   * counts.
   *
   * This keeps the ROOM and not just its id, because the detail sheet's
   * "View Group" must open it with openRoom() and make NO join request — a
   * second join on a room you are already in is a pointless write, and
   * handleJoinPropertyGroup would also toast as if something had changed.
   */
  const roomByProjectId = useMemo(
    () => new Map(myRooms.filter(r => r.project?.id).map(r => [String(r.project!.id), r])),
    [myRooms],
  );
  // WHY: Previously filtered out joined properties, showing empty state even when matches existed.
  // User requirement: "jo join he use view group kr skte he" — show ALL matches, change button
  // to "View Group" for already-joined properties instead of hiding them.
  const visibleMatches = useMemo(
    () => matchingResults, // Show all matches, don't filter joined ones
    [matchingResults],
  );

  // ONE number feeds the pill badge, the sheet's "N matches…" subtitle and the
  // rendered rows, so they cannot disagree. This used to be pushed from inside
  // loadMyMatches as `cards.length` — the unfiltered total — which is how a badge
  // of 9 could sit above a list of 8 once a joined match stopped rendering.
  // `null` (not 0) while the count is unknown: the hub renders the badge only for
  // count > 0, so an emptied list drops the badge instead of showing a zero.
  useEffect(() => {
    onMatchCountChange?.(matchCountKnown ? visibleMatches.length : null);
  }, [matchCountKnown, visibleMatches.length, onMatchCountChange]);

  // Expose post/matching to the parent hub (headerless mode) so its sub-row can
  // trigger them. aiPost/aiMatching are defined below; a stable wrapper is fine
  // because they read refs/state at call time.
  // (The onActionsReady publish effect lives further down, after aiPost /
  // aiMatching / aiResetToLanding are declared — it depends on their identities.)

  // Members who joined in the last 7 days — shown in the room header next to the
  // total. Members without a joinedAt (older records) simply aren't counted.
  const newJoinCount = React.useMemo(() => {
    if (!activeRoom) return 0;
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return activeRoom.members.reduce((n, m) => {
      const t = m.joinedAt ? new Date(m.joinedAt).getTime() : NaN;
      return !isNaN(t) && t >= cutoff ? n + 1 : n;
    }, 0);
  }, [activeRoom]);

  // My Posts = every real Project owned by the current user + their own
  // backend inventory leads + any local draft/cooldown entry not yet represented
  // on the server. De-duplicate by stable ids first, then title/location only as
  // a compatibility fallback for old records that have no relationship id.
  const postedCards = React.useMemo(() => {
    const cards: any[] = [];
    const seenIds = new Set<string>();
    const seenFallback = new Set<string>();

    const add = (card: any) => {
      const ids = [card.projectId, card.leadId, card.id].filter(Boolean).map(String);
      if (ids.some(id => seenIds.has(id))) return;
      const fallback = `${card.title || ''}|${card.subtitle || ''}`.toLowerCase();
      if (fallback !== '|' && seenFallback.has(fallback)) return;
      ids.forEach(id => seenIds.add(id));
      if (fallback !== '|') seenFallback.add(fallback);
      cards.push(card);
    };

    // `/projects` is broader for admins/co-captains. "My" means primary owner,
    // so never show another user's property in this modal.
    myProjects
      .filter((p: any) => String(p.owner?.id || '') === String(user?.id || ''))
      .map(projectToDisplay)
      .forEach(add);

    postedLeads.map(leadToDisplay).forEach(add);

    for (const entry of postedList) {
      add({
        id: entry.id || entry.projectId || String(entry.postedAt || Date.now()),
        projectId: entry.projectId,
        leadId: entry.leadId,
        title: entry.title,
        subtitle: entry.subtitle,
        price: entry.price,
        image: entry.image,
        tags: (entry.fields || []).filter((f: any) => /bhk|area|type/i.test(f.label)).map((f: any) => f.value),
        fields: entry.fields || [],
        direction: entry.intent || 'sell',
        source: 'local',
        createdAt: entry.postedAt ? new Date(entry.postedAt).toISOString() : undefined,
      });
    }

    return cards;
  }, [postedLeads, postedList, myProjects, user?.id]);

  // When Post/Matching is tapped while AI mode is OFF, we turn AI on and defer
  // the action until the assistant API is ready (fired from onReady below).
  // These read aiModeRef, not aiMode: they are handed to the parent hub once and
  // then called much later, so a captured `aiMode` would be permanently stale.
  // When AI mode is already on they act immediately; otherwise the action is
  // queued and the drain effect below runs it as soon as the assistant is ready.
  const aiPost = useCallback(() => {
    if (aiModeRef.current && aiApiRef.current) { doPost(); return; }
    // Feed-only room (Lead Match): open My Posts straight away without switching
    // the room into AI chat mode (there is no composer there).
    if (readOnlyRef.current) { doPost(); return; }
    pendingAiActionRef.current = 'post';
    setAiMode(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Matching = show this user's real matches, always. It no longer gates on AI
  // mode: the old version only worked mid-conversation (it needed params the
  // assistant had collected) and otherwise fell through to fabricated rows built
  // from `builderProjects`, which is permanently empty in the universal room
  // where this pill lives — so the pill either toasted or showed an error sheet.
  // The pill also no longer enters AI mode as a side effect; it is a read of
  // existing data, not the start of a conversation. (The dep array was
  // `[builderProjects]`, which changed identity on every portfolio load and
  // needlessly re-fired the onActionsReady publish effect below.)
  const aiMatching = useCallback(() => {
    loadMyMatches();
  }, [loadMyMatches]);
  // Quick-start: user picked Sell / Buy / Rent. Enter AI mode and let the
  // assistant answer the intent question itself, so the chat continues from the
  // next question instead of asking "what would you like to do?" again.
  const aiStartWithIntent = useCallback((intent: 'sell' | 'buy' | 'rent') => {
    if (aiModeRef.current && aiApiRef.current) { aiApiRef.current.startWithIntent(intent); return; }
    pendingAiIntentRef.current = intent;
    setAiMode(true);
  }, []);

  // Stable onReady. It used to be an inline arrow, which gave the prop a new
  // identity on every render of this component — and because the composer's
  // `text` state lives here, that meant every keystroke re-ran the assistant's
  // publish effect and re-allocated its whole API object. Mirrors the pattern
  // already used for onTemplateChange.
  const handleAiReady = useCallback((api: AiAssistantApi) => {
    aiApiRef.current = api;
    setAiReady(true);
  }, []);

  // Drain deferred actions once the assistant is genuinely mounted and ready.
  // Previously this lived inside onReady and fired on a blind setTimeout(300),
  // which raced the assistant's own session open() — and only worked at all
  // because the unstable onReady kept re-firing the effect.
  useEffect(() => {
    if (!aiMode || !aiReady) return;
    const api = aiApiRef.current;
    if (!api) return;

    if (pendingAiIntentRef.current) {
      const intent = pendingAiIntentRef.current;
      pendingAiIntentRef.current = null;
      api.startWithIntent(intent);
      return;
    }
    if (pendingAiActionRef.current) {
      const action = pendingAiActionRef.current;
      pendingAiActionRef.current = null;
      // 'post' is the only action that still defers through here. The 'match'
      // branch called doMatching, which is gone: Matching no longer enters AI
      // mode, so nothing ever queues 'match' and the branch was dead code.
      if (action === 'post') doPost();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiMode, aiReady]);

  const aiEndChat = () => { aiApiRef.current?.endChat(); };
  // Exit Chat: reset the conversation (so re-entering starts fresh at step 1),
  // then leave AI mode and return to the group thread.
  const aiExitChat = () => {
    const api = aiApiRef.current;
    Promise.resolve(api?.exitChat?.()).finally(() => {
      setAiMode(false);
      setAiInputType(undefined);
      setAiReady(false);
      aiApiRef.current = null;
    });
  };

  // Return to the default landing view — the same state the section shows when
  // the app is first opened: group thread visible, Sell/Buy/Rent starters above
  // the composer, no AI conversation in progress. Used when the user taps the
  // "AI Leads" section button. Resets the backend flow too, so re-entering starts
  // at step 1 instead of resuming a half-finished question.
  const aiResetToLanding = useCallback(() => {
    const api = aiApiRef.current;
    setShowPost(false);
    setShowMatching(false);
    setShowAiMenu(false);
    setShowDisappear(false);
    setText('');
    pendingAiActionRef.current = null;
    pendingAiIntentRef.current = null;
    // The landing view is the AI room's thread. Since Join Group on a match row
    // can leave this pane sitting in a PROPERTY room, "reset" has to put the AI
    // room back on screen as well — previously it only cleared the conversation
    // state, so tapping "AI Leads" while inside a property group reset the
    // assistant but left the user looking at the property thread.
    const ai = aiRoomRef.current;
    if (ai && activeRoomIdRef.current && activeRoomIdRef.current !== ai.id) openRoom(ai);
    Promise.resolve(api?.exitChat?.()).finally(() => {
      setAiMode(false);
      setAiInputType(undefined);
      setAiReady(false);
      aiApiRef.current = null;
    });
    // openRoom is the only dependency: it is useCallback-stable (its own deps are
    // socket.joinGroup / socket.leaveGroup, both useCallback([]) in useSocket), so
    // naming it keeps this callback's identity stable and the hub's publish effect
    // below does not re-fire. Room identity is read through refs for the same
    // reason.
  }, [openRoom]);

  // Latest-closure refs: closeRoom reads live state (activeRoom) directly, so a
  // useCallback([]) wrapper must not capture the first render's copy of it.
  const closeRoomRef = useRef(closeRoom);
  closeRoomRef.current = closeRoom;
  // Opens the Create Group sheet on demand from the host header. The pane's own
  // "+" only renders in the groups-list view, but the My Group tab header is
  // always visible — including while a room thread is open — so this first
  // returns to the list (the Create Modal also only renders there); previously
  // the sheet would have silently failed to appear. Stable via refs like the
  // triggers above, so the publish effect below does not re-fire per render.
  const aiCreateGroup = useCallback(() => {
    if (activeRoomIdRef.current) closeRoomRef.current?.();
    setShowCreate(true);
  }, []);

  // Expose post / matching / reset to the parent hub. All three are
  // useCallback-stable and read live state through refs, so publishing them is
  // safe — the previous version captured the first render's `aiMode` (always
  // false), which is why "My Post" and "Matching" sometimes did nothing.
  useEffect(() => {
    onActionsReady?.({ post: aiPost, matching: aiMatching, resetToLanding: aiResetToLanding, back: handleThreadBack, createGroup: aiCreateGroup });
  }, [onActionsReady, aiPost, aiMatching, aiResetToLanding, handleThreadBack, aiCreateGroup]);

  const handleInterested = useCallback(async (projectId: string, messageId: string) => {
    if (!projectId) {
      toast.show('This older card is not linked to a project', 'error');
      return;
    }
    try {
      const res = await groupChatApi.showInterest({ projectId, messageId, roomId: activeRoom?.id });
      toast.show(res?.message || 'Builder notified! Deal room created.', 'success');
    } catch (e: any) {
      toast.show(e?.message?.includes('exists') ? 'Deal already exists' : (e?.message || 'Failed'), 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.id, toast]);

  /**
   * View Details must ALWAYS open something. Cards posted from the manual
   * inventory form carry no project id, and older cards can point at a deleted
   * project — both used to only raise "not linked to a project", which read as a
   * dead button. The card's own data is a valid fallback detail view.
   */
  const handlePropertyViewDetails = useCallback(async (projectId: string, fallback?: InventoryCard, sourceMessageId?: string) => {
    const sheetFromCard = (inv?: InventoryCard) => {
      const price = inv?.priceRange?.min ? fmtPrice(inv.priceRange.min * 100000) : '';
      const bhk = inv?.bhkOptions?.filter(Boolean).join(' / ') || '';
      return {
        title: inv?.projectName || 'Property',
        subtitle: [inv?.area, inv?.city].filter(Boolean).join(', '),
        price,
        image: '',
        fields: [
          ...(inv?.propertyType ? [{ label: 'Property Type', value: inv.propertyType }] : []),
          ...(bhk ? [{ label: 'Configuration', value: bhk }] : []),
          // Previous behaviour: the guard was `inv?.carpetAreaRange ? ...`, which
          // passed for a literal "undefined" string and rendered it as the Area
          // value. cleanAreaText collapses those placeholder strings to '' so the
          // whole Area row is omitted instead of showing "undefined".
          ...(cleanAreaText(inv?.carpetAreaRange) ? [{ label: 'Area', value: cleanAreaText(inv?.carpetAreaRange) }] : []),
          ...(inv?.possessionStatus ? [{ label: 'Possession', value: String(inv.possessionStatus).replace(/[-_]/g, ' ') }] : []),
          { label: 'Bank Loan', value: inv?.bankLoanAvailable ? 'Available' : 'Not specified' },
          ...(inv?.commissionPercent ? [{ label: 'Commission', value: `${inv.commissionPercent}%` }] : []),
          ...(inv?.description ? [{ label: 'Details', value: inv.description }] : []),
        ],
      };
    };

    if (!projectId) {
      if (!fallback) { toast.show('No details available for this card', 'error'); return; }
      setViewProperty({ ...sheetFromCard(fallback), sourceMessageId });
      return;
    }

    // Media is included so the detail sheet shows gallery / layout / brochure
    // instead of just a list of text fields. `mediaUrls` / `oneUrl` used to be
    // declared right here, inside this callback, which put them out of reach of
    // the property drawer; they now live at module scope (see above) and the four
    // call sites below are unchanged.
    try {
      const p = await projectsApiExtended.getById(projectId);
      const cover = typeof p.coverImage === 'string' ? p.coverImage : p.coverImage?.url;

      // The sheet used to show ONE flat list of ~6 fields, two of which printed
      // '—' when empty (Property Type, Status) — so a detail view of a fully
      // filled property hid almost everything the builder had entered, and a
      // sparse one was full of dashes. Now the full project is grouped into
      // labelled sections and every field is dropped when empty, so what shows
      // is exactly what exists. Only this path sets `sections`; the other
      // viewProperty callers keep their flat `fields` and are untouched.
      const rows = () => {
        const out: { label: string; value: string }[] = [];
        return {
          out,
          push(label: string, value: any) {
            if (value === null || value === undefined || value === '') return;
            out.push({ label, value: String(value) });
          },
        };
      };
      const money = (v: any) => (v ? `₹${Number(v).toLocaleString('en-IN')}` : '');
      // These three are stored as enum slugs ('ready-to-move', 'under-construction',
      // 'construction_linked'), and printing them verbatim put storage values in
      // front of the user. Same normalisation sheetFromCard already applies to
      // possessionStatus, so the two paths read alike.
      const label = (v: any) => (v ? String(v).replace(/[-_]/g, ' ') : '');

      const overview = rows();
      overview.push('Property Type', p.propertyType || p.type);
      overview.push('Status', label(p.projectStatus));
      overview.push('Category', label(p.category));
      overview.push('RERA', p.reraApproved ? 'Approved' : '');
      overview.push('RERA Number', p.reraNumber);
      overview.push('Gated Community', p.gatedCommunity ? 'Yes' : '');
      overview.push('Builder', p.owner?.companyName || p.owner?.name);

      const pricing = rows();
      pricing.push('Starting Price', p.startingPrice ? fmtPrice(p.startingPrice) : '');
      pricing.push('Total Price Range', p.totalPriceRange);
      pricing.push('Price per sq.ft', p.pricePerSqFt ? money(p.pricePerSqFt) : '');
      pricing.push('Payment Plan', label(p.paymentPlan));
      pricing.push('GST', p.gstPercentage != null ? `${p.gstPercentage}%` : '');
      pricing.push('Stamp Duty', p.stampDutyPercentage != null ? `${p.stampDutyPercentage}%` : '');
      pricing.push('Registration', money(p.registrationCharges));
      pricing.push('Maintenance', p.maintenanceCharges);
      pricing.push('Other Charges', p.otherCharges);
      pricing.push('Bank Loan', p.bankLoanAvailable ? 'Available' : '');

      const config = rows();
      // Plot projects: plot facts instead of BHK / carpet / floors (stale values can linger).
      const plotProject = isPlotData(p);
      if (plotProject) for (const [l, v] of plotRows(p)) config.push(l, v);
      if (!plotProject) config.push('Configuration', p.bhkOptions?.length ? p.bhkOptions.join(' / ') : '');
      // Previous behaviour: push() dropped null/''/undefined but NOT the literal
      // string "undefined", so a stringified-undefined carpetAreaRange printed as
      // the Carpet Area value. cleanAreaText returns '' for it so push() skips it.
      if (!plotProject) {
        config.push('Carpet Area', cleanAreaText(p.carpetAreaRange));
        config.push('Floor Range', p.floorRange);
      }
      // A plot with plotDetails already got its Plot Size row above.
      if (!plotProject || !plotRows(p).some(([l]) => l === 'Plot Size')) config.push('Plot Size', plotProject ? plotSizeLabel(p) : p.plotSizeRange);
      config.push('Facing', p.facingOptions?.length ? p.facingOptions.join(', ') : '');

      const amenities = rows();
      amenities.push('Amenities', p.amenities?.length ? p.amenities.join(', ') : '');

      const contact = rows();
      contact.push('Call', p.cta?.callNumber);
      contact.push('WhatsApp', p.cta?.whatsappNumber);
      contact.push('Enquiry', p.cta?.buttonText);

      const sections = [
        { title: 'Overview', fields: overview.out },
        { title: 'Pricing & Charges', fields: pricing.out },
        { title: 'Configuration', fields: config.out },
        { title: 'Amenities', fields: amenities.out },
        { title: 'Contact', fields: contact.out },
      ].filter(sec => sec.fields.length > 0);

      setViewProperty({
        title: p.name || fallback?.projectName || 'Property',
        subtitle: [p.location, p.city].filter(Boolean).join(', '),
        price: fmtPrice(p.startingPrice),
        image: cover || '',
        sections,
        // Lets the sheet offer Share for a real project. Absent on every other
        // caller's sheet, so no Share button appears where there is nothing to share.
        shareProjectId: p.id,
        slug: p.slug,
        galleryImages: mediaUrls((p as any).galleryImages),
        videos: mediaUrls((p as any).videos),
        layoutImage: oneUrl((p as any).layoutImage),
        brochureUrl: oneUrl((p as any).brochureUrl),
        googleMapLink: p.googleMapLink || '',
        latitude: p.latitude,
        longitude: p.longitude,
        sourceMessageId,
        // Unit grid + who may edit it (mirrors authorizeProjectAccess; see canEditUnits).
        units: p.units || [],
        projectType: p.type,
        // propertyType / category are carried for unitModeFor, which decides
        // whether the sheet offers the flat form or the plot one. `p.type` alone
        // could not answer that: transformProject sets it to
        // `projectStatus`-independent `projectType ?? type ?? 'flat'`, so it
        // never sees propertyType — and propertyType is the field the server's
        // PropertyTypeNormalizer checks FIRST.
        //
        // The card-backed fallback sheet in the catch below carries none of
        // these three, so unitModeFor falls back to 'flat' there. That is
        // today's behaviour on an already-degraded sheet; guessing a mode from
        // a card's title would be worse than keeping it.
        propertyType: p.propertyType || '',
        category: p.category || '',
        bhkOptions: p.bhkOptions || [],
        unitPerms: {
          ownerId: p.owner?.id || '',
          coCaptains: p.coCaptains || [],
          assignedAgentId: p.assignedAgent?.id || '',
        },
      });
    } catch {
      // Project fetch failed (deleted / not visible) — still show the card data
      // rather than leaving the button looking broken.
      //
      // `shareProjectId` is carried over from the argument on purpose. Previous
      // behaviour: the fallback sheet set only title/subtitle/price/image/fields,
      // so `shareProjectId` was undefined and EVERY control gated on it vanished
      // — including the Join Group / View Group row the user asked for. And this
      // is not a rare path: a failing getById here (a 429 past the cache TTL is
      // the recurring case) is the already-diagnosed cause of the "drawer shows
      // only buttons, no details" complaint, so the one control that matters
      // disappeared exactly when the sheet was already degraded.
      //
      // A card-backed fallback IS a real project — we hold its id — so the gate's
      // original intent ("offer Share only for a real project") is still honoured.
      // Nothing gated on it needs the FETCHED project object: handleShareProject
      // and handleShowPropertyQr both take the id and fetch for themselves,
      // each with its own error toast, so if the project really is gone they fail
      // loudly instead of a control silently going missing. The unit grid and its
      // Setup/Edit doorway stay hidden regardless, because canEditViewUnits also
      // needs `unitPerms`, which only the success path sets and canEditUnits
      // treats as "no project" → false.
      //
      // Sheets with NO project at all (AI match cards, "Also posted by members"
      // matches, post drafts) never reach this line and still carry no
      // shareProjectId, so they keep showing no group row and no Share.
      if (fallback) setViewProperty({ ...sheetFromCard(fallback), shareProjectId: projectId, sourceMessageId });
      else toast.show('Could not load property details', 'error');
    }
  }, [toast]);

  /**
   * "Preview Info" on a match card — the same sheet as View Details but short:
   * only the basics, and no media section. Everything is built from data the
   * match already carries, so it opens instantly with no network call.
   */
  const handlePreviewMatch = useCallback((match: any) => {
    const p = match?.project || {};
    const group: MatchGroupInfo | null = match?.group || null;
    const matchIsPlot = isPlotData(p);
    const bhk = matchIsPlot ? '' : (p.configuration?.bhkOptions || []).filter(Boolean).join(' / ');
    // Previous behaviour: a stringified-undefined carpetAreaRange/plotSizeRange
    // survived the `|| ''` chain (it is a non-empty string) and rendered as the
    // Area value. cleanAreaText collapses those placeholders to '' so the Area
    // row below is omitted.
    const size = matchIsPlot ? plotSizeLabel(p) : cleanAreaText(p.configuration?.carpetAreaRange || p.configuration?.plotSizeRange);

    setViewProperty({
      compact: true,
      title: p.projectName || 'Property',
      subtitle: [p.location, p.city].filter(Boolean).join(', '),
      price: p.pricing?.startingPrice ? fmtPrice(p.pricing.startingPrice) : '',
      image: p.media?.coverImage?.url || '',
      fields: [
        { label: 'Match Score', value: `${Math.round(Number(match?.score) || 0)}%` },
        ...(bhk ? [{ label: 'Configuration', value: bhk }] : []),
        ...(size ? [{ label: 'Area', value: size }] : []),
        ...(p.owner?.name ? [{ label: 'Builder', value: p.owner.name }] : []),
        ...(group ? [{ label: 'Group', value: `${group.name} · ${group.membersCount} members` }] : []),
      ],
    });
  }, []);

  /**
   * Share a property (from a builder card, or from inside the detail sheet).
   *
   * A fetch is needed because the card only holds an OwnerPortfolioProject,
   * while ShareModal works on a real `Project` — it reads slug / brochureUrl and
   * mints a tracked share token. `getById` is behind a 60 s cache with in-flight
   * de-duping and the card's own tap already warmed it, so this is normally free.
   * Nothing here string-builds a URL: ShareActions derives it.
   */
  const handleShareProject = useCallback(async (projectId: string) => {
    if (!projectId || sharingId) return;
    setSharingId(projectId);
    try {
      setShareProject(await projectsApiExtended.getById(projectId));
    } catch {
      toast.show('Could not load this property to share', 'error');
    } finally {
      setSharingId(null);
    }
  }, [sharingId, toast]);

  /**
   * Download QR code for property detail modal.
   * Generates QR from the property share URL.
   * No longer called from the detail sheet's QR row (that row now shows the QR
   * modal via handleShowPropertyQr); kept for the off-screen PNG exporter path.
   */
  const handleDownloadPropertyQR = useCallback(async () => {
    if (!viewProperty?.shareProjectId) {
      toast.show('No project available', 'error');
      return;
    }
    toast.show('Generating QR…', 'info');
    try {
      const project = await projectsApiExtended.getById(viewProperty.shareProjectId);
      const shareUrl = `https://homeintown.in/projects/${project.slug || viewProperty.shareProjectId}`;
      qrRef.current = null;
      setQrExport({ url: shareUrl, fileName: `${project.name || 'Property'}-QR.png` });
    } catch (e: any) {
      toast.show(e?.message || 'Failed to generate QR', 'error');
    }
  }, [viewProperty?.shareProjectId, toast]);

  /**
   * Show the property QR modal from the detail sheet's QR row. When the sheet
   * only has the project id (card-data fallback), the slug is fetched via the
   * cached getById first — previous behaviour encoded an id-based URL (or handed
   * the user a PNG download), which the public site cannot resolve. A fetch
   * that still yields no slug renders the modal's "Link not available" state.
   */
  const handleShowPropertyQr = useCallback(async () => {
    if (!viewProperty?.shareProjectId) return;
    if (viewProperty?.slug) {
      setViewPropertyQrVisible(true);
      return;
    }
    try {
      const project = await projectsApiExtended.getById(viewProperty.shareProjectId);
      setViewProperty((vp: any) => ({ ...(vp || {}), slug: project.slug }));
      setViewPropertyQrVisible(true);
    } catch {
      toast.show('Could not load QR link', 'error');
    }
  }, [viewProperty?.shareProjectId, viewProperty?.slug, toast]);

  /**
   * Auto-scroll to source message when property detail sheet opens.
   * 
   * Triggers when viewProperty changes from null to an object with sourceMessageId.
   * The 300ms delay allows the modal slide-in animation to start before scrolling,
   * so the scroll doesn't compete with the modal animation. Highlight fades after 2.5s.
   */
  useEffect(() => {
    // Index into what the list actually renders (threadMessages), not the raw
    // `messages` array. In the filtered AI-room view the two differ, and using
    // the raw index would scroll to the wrong card. For every other view
    // threadMessages === messages, so this is identical to the old behaviour.
    // In the universal-room chat the list data is threadRows (date rows are
    // interleaved), so the index must come from there; threadMessages.findIndex
    // would land on the wrong row.
    const listLen = threadRows ? threadRows.length : threadMessages.length;
    if (viewProperty?.sourceMessageId && listLen > 0 && flatRef.current) {
      const srcMsgId = viewProperty.sourceMessageId;
      const idx = threadRows ? rowIndexOfMessage(threadRows, srcMsgId) : threadMessages.findIndex(m => m.id === srcMsgId);
      if (idx >= 0 && idx < listLen) {
        setTimeout(() => {
          if (flatRef.current) {
            flatRef.current.scrollToIndex({
              index: idx,
              animated: true,
              viewPosition: 0.5,
            });
            setHighlightedMessageId(srcMsgId);
            setTimeout(() => setHighlightedMessageId(null), 2500);
          }
        }, 300);
      }
    }
  }, [viewProperty?.sourceMessageId, threadMessages, threadRows]);

  /**
   * Close property detail sheet.
   * 
   * Extracted from three duplicate blocks (onRequestClose, backdrop onPress, X
   * button onPress). Auto-scroll now happens on sheet open (useEffect above),
   * not on close.
   */
  const handleClosePropertyDetail = useCallback(() => {
    setViewProperty(null);
    setUnitDraft(null);
  }, []);

  // ── Unit inventory grid (detail sheet) ──
  const [unitBusyId, setUnitBusyId] = useState<string | null>(null);
  /**
   * Non-null while the sheet shows the Setup/Edit form instead of the grid.
   *
   * It was a bare UnitSetupDraft | null before land projects got an inventory.
   * The two drafts have no field in common (a block has a number range, a tower
   * has floors × units-per-floor), so a merged shape would need every consumer
   * to re-guess which half is live — the tag makes the open form explicit.
   */
  const [unitDraft, setUnitDraft] = useState<
    { mode: 'flat'; flat: UnitSetupDraft } | { mode: 'plot'; plot: PlotSetupDraft } | null
  >(null);
  const [unitSaving, setUnitSaving] = useState(false);

  // Plot / land projects take booking status from the layout map, not from units.
  const viewIsPlot = isPlotLike(viewProperty);
  const viewUnits = useMemo(() => unitsForDisplay<ProjectUnit>(viewProperty, viewProperty?.units), [viewProperty]);

  const canEditViewUnits = useMemo(
    () => !!viewProperty?.shareProjectId && canEditUnits(user, viewProperty?.unitPerms),
    [user, viewProperty?.shareProjectId, viewProperty?.unitPerms],
  );

  /**
   * Which inventory this project uses, for the doorway label and the form.
   *
   * STORED UNITS WIN over the text fields: a project that already holds plot
   * units is in plot mode whatever its propertyType says, so "Edit" can never
   * open a form that does not describe what exists (and the server would refuse
   * the save anyway — assertSameKind answers 409 on a kind change). Only a
   * project with no inventory yet is resolved from its type.
   */
  const unitMode = useMemo<'flat' | 'plot'>(() => {
    const first = (viewProperty?.units || []).find((u: ProjectUnit) => u);
    if (first) return unitKindOf(first);
    return unitModeFor({ propertyType: viewProperty?.propertyType, projectType: viewProperty?.projectType });
  }, [viewProperty?.units, viewProperty?.propertyType, viewProperty?.projectType]);

  /**
   * Change one unit's status from the grid. Optimistic, so the cell recolours on
   * tap; rolled back with a toast if the server refuses (403, network…). The
   * server posts the group auto-messages itself — nothing is sent from here.
   */
  const handleUnitStatusChange = useCallback(async (unit: ProjectUnit, status: UnitStatus) => {
    const projectId: string | undefined = viewProperty?.shareProjectId;
    if (!projectId || unitBusyId) return;
    const patchUnit = (next: ProjectUnit) => setViewProperty((vp: any) => (
      vp && vp.shareProjectId === projectId
        ? { ...vp, units: (vp.units || []).map((u: ProjectUnit) => (u._id === next._id ? next : u)) }
        : vp
    ));
    setUnitBusyId(unit._id);
    patchUnit({ ...unit, status });
    try {
      const res = await projectsApiExtended.updateUnitStatus(projectId, unit._id, status);
      patchUnit(res.unit);
      if (res.changed) toast.show(`${unit.label} marked ${statusMeta(status).label}`, 'success');
    } catch (e: any) {
      patchUnit(unit);
      toast.show(e?.message || 'Could not update unit', 'error');
    } finally {
      setUnitBusyId(null);
    }
  }, [viewProperty?.shareProjectId, unitBusyId, toast]);

  const handleOpenUnitSetup = useCallback(() => {
    const existing = setupFromUnits(viewProperty?.units);
    if (unitMode === 'plot') {
      // Only reuse the reconstruction when it is the MATCHING mode. A flat
      // setup read into the plot form would land as a block with NaN bounds,
      // so the empty draft is the honest start.
      setUnitDraft({ mode: 'plot', plot: existing?.mode === 'plot' ? plotDraftFromSetup(existing) : emptyPlotDraft() });
      return;
    }
    const defaultBhk = (viewProperty?.bhkOptions || []).length === 1 ? viewProperty.bhkOptions[0] : '';
    setUnitDraft({ mode: 'flat', flat: existing && existing.mode !== 'plot' ? draftFromSetup(existing) : emptyUnitDraft(defaultBhk) });
  }, [viewProperty?.units, viewProperty?.bhkOptions, unitMode]);

  const handleSaveUnitSetup = useCallback(async () => {
    const projectId: string | undefined = viewProperty?.shareProjectId;
    if (!projectId || !unitDraft || unitSaving) return;
    // Flats keep going through draftToSetup, which still emits NO `mode` key —
    // the installed APK sends none and the server reads an absent mode as flat.
    const setup = unitDraft.mode === 'plot' ? plotDraftToSetup(unitDraft.plot) : draftToSetup(unitDraft.flat);
    const check = previewUnitSetup(setup);
    if (check.error) { toast.show(check.error, 'error'); return; }
    setUnitSaving(true);
    try {
      const res = await projectsApiExtended.setupUnits(projectId, setup);
      setViewProperty((vp: any) => (vp && vp.shareProjectId === projectId ? { ...vp, units: res.units } : vp));
      setUnitDraft(null);
      toast.show(`${res.counts.total} units saved`, 'success');
    } catch (e: any) {
      // 409: the new setup would delete booked/sold units. The server saved
      // nothing; spell out which ones so the user can fix the setup.
      //
      // The list must be NON-EMPTY to take this branch. Previous behaviour: the
      // test was `Array.isArray(e.data.conflicts)`, which the server's OTHER 409
      // also satisfies — assertSameKind refuses a flat↔plot change with
      // `{ message, conflicts: [] }`, so a mixed-kind save popped "Booked/Sold
      // units would be removed" above an empty list and buried the one sentence
      // that explains the real problem ("Set up plots on a separate project.").
      if (e?.status === 409 && Array.isArray(e?.data?.conflicts) && e.data.conflicts.length) {
        const list: string[] = e.data.conflicts;
        Alert.alert(
          'Booked/Sold units would be removed',
          `${list.slice(0, 12).join(', ')}${list.length > 12 ? ` and ${list.length - 12} more` : ''}\n\nMark them Vacant first, or keep these floors/units in the setup.`,
        );
      } else if (e?.status === 409 && e?.data?.message) {
        Alert.alert('Cannot change this inventory', String(e.data.message));
      } else {
        toast.show(e?.message || 'Could not save units', 'error');
      }
    } finally {
      setUnitSaving(false);
    }
  }, [viewProperty?.shareProjectId, unitDraft, unitSaving, toast]);

  /**
   * Details / card-body tap on a builder property card.
   *
   * Wraps handlePropertyViewDetails for two reasons the inventory cards do not
   * have. First, it marks the card pending while the project fetch runs — the old
   * builder handler opened its sheet synchronously from portfolio data, so there
   * was nothing to wait for and no spinner was needed. Second, it hands over a
   * fallback built from the card's own data, so a deleted / unpublished project or
   * a dropped connection still opens a sheet instead of only raising a toast,
   * which is the "ALWAYS open something" contract the handler documents.
   */
  const handleBuilderCardDetails = useCallback(async (p: OwnerPortfolioProject) => {
    if (detailsId) return;
    setDetailsId(p.id);
    try {
      await handlePropertyViewDetails(p.id, portfolioFallback(p));
    } finally {
      setDetailsId(null);
    }
  }, [detailsId, handlePropertyViewDetails]);

  /** "View Details" on an AI match card — reuses the property detail sheet. */
  const handleViewMatchedProject = useCallback((projectId: string, projectName?: string) => {
    handlePropertyViewDetails(projectId, projectName ? ({ projectName } as InventoryCard) : undefined);
  }, [handlePropertyViewDetails]);

  /**
   * "View Details" on an "Also posted by members" card. These are leads, not
   * published projects, so there is no project page to open — the card's own
   * fields are the detail view.
   */
  const handleViewInventoryMatch = useCallback((card: InventoryMatchCard) => {
    setViewProperty({
      title: card.projectName || 'Property',
      subtitle: [card.location, card.city].filter(Boolean).join(', '),
      price: card.startingPrice ? fmtPrice(card.startingPrice) : '',
      image: '',
      fields: [
        ...(card.bhkOptions?.length ? [{ label: 'Configuration', value: card.bhkOptions.join(' / ') }] : []),
        // Previous behaviour: `card.area ? `${card.area} ${card.areaUnit || 'sqft'}``
        // printed "undefined sqft" when card.area was the string "undefined" — the
        // guard passed on that non-empty string. cleanAreaText drops it to '' so
        // the Area row is omitted.
        ...(cleanAreaText(card.area, card.areaUnit) ? [{ label: 'Area', value: cleanAreaText(card.area, card.areaUnit) }] : []),
        ...(card.builderName ? [{ label: 'Posted by', value: card.builderName }] : []),
        ...(card.postedByRole ? [{ label: 'Role', value: card.postedByRole }] : []),
        { label: 'Match Score', value: `${Math.round(card.score)}%` },
        { label: 'Listing Type', value: 'Posted by a member' },
      ],
    });
  }, []);

  /**
   * "Join Group" on an inventory card. The card only knows its projectId, so the
   * backend resolves (or creates) that property's canonical group, adds the user
   * and returns the room, which we then open.
   */
  /*
   * Resolves to whether a room was actually opened. Callers that render this
   * component ONLY to show that one room (the Project-map modal, via
   * autoOpenProjectId) need to know a failure happened, because otherwise they
   * sit there with activeRoom still null. Everything else ignores the result and
   * keeps its old fire-and-forget behaviour — a function returning a promise is
   * still assignable to the `(projectId: string) => void` props the cards use.
   */
  const handleJoinPropertyGroup = useCallback(async (projectId: string): Promise<boolean> => {
    if (!projectId) {
      toast.show('This card is not linked to a property group', 'error');
      return false;
    }
    if (joiningId) return false;
    setJoiningId(projectId);
    try {
      const { room, joined } = await groupChatApi.joinProjectRoom(projectId);
      setMyRooms(prev => [room, ...prev.filter(x => x.id !== room.id)]);
      setDiscoverRooms(prev => prev.filter(x => x.id !== room.id));
      toast.show(joined ? `Joined ${roomDisplayName(room)}` : `Opening ${roomDisplayName(room)}`, 'success');
      openRoom(room);
      return true;
    } catch (e: any) {
      toast.show(e?.message || 'Could not join the property group', 'error');
      return false;
    } finally {
      setJoiningId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joiningId, toast]);

  // Join Group page: shown when a card for a group the user has NOT joined is
  // tapped. Previously the tap joined immediately with no look at the group
  // first. The confirm still goes through handleJoinPropertyGroup (our direct
  // join path, no request/approval), so "Join Group" semantics are unchanged.
  const [propertyGroupSheet, setPropertyGroupSheet] = useState<{
    projectId: string;
    inv: InventoryCard;
    joining: boolean;
  } | null>(null);
  // Group Info screen (View Group). Separate from the join page above.
  const [groupInfoScreen, setGroupInfoScreen] = useState<{
    projectId: string;
    inv: InventoryCard;
    joining: boolean;
  } | null>(null);

  /**
   * Card tap. Already a member -> open the thread directly; otherwise show the
   * Join Group page. A card with no linked project has no group, so it keeps the
   * detail view (handlePropertyViewDetails) instead of a dead tap.
   */
  // Chats action on a Posted card. One state + a [] callback so MessageBubble's
  // memo keeps holding (a fresh function per render would re-render every bubble).
  const [cardChatTarget, setCardChatTarget] = useState<{ messageId: string; own: boolean; title: string } | null>(null);
  const handleCardChat = useCallback((messageId: string, own: boolean, title: string) => {
    setCardChatTarget({ messageId, own, title });
  }, []);

  const handleOpenCard = useCallback((projectId: string, inv: InventoryCard, msgId: string) => {
    if (!projectId) { handlePropertyViewDetails('', inv, msgId); return; }
    const joinedRoom = myRooms.find(r => {
      const rProj: any = r.project;
      const rId = typeof rProj === 'string' ? rProj : String(rProj?._id || rProj?.id || '');
      return rId === projectId;
    });
    if (joinedRoom) openRoom(joinedRoom);
    else setPropertyGroupSheet({ projectId, inv, joining: false });
  }, [myRooms, openRoom, handlePropertyViewDetails]);

  const handleSheetJoin = useCallback(async () => {
    if (!propertyGroupSheet) return;
    const { projectId } = propertyGroupSheet;
    if (!projectId) {
      setPropertyGroupSheet(null);
      toast.show('This card is not linked to a property group', 'error');
      return;
    }
    setPropertyGroupSheet(prev => (prev ? { ...prev, joining: true } : prev));
    const ok = await handleJoinPropertyGroup(projectId);
    if (ok) setPropertyGroupSheet(null);
    else setPropertyGroupSheet(prev => (prev ? { ...prev, joining: false } : prev));
  }, [propertyGroupSheet, handleJoinPropertyGroup, toast]);

  const handleInfoJoin = useCallback(async () => {
    if (!groupInfoScreen?.projectId) {
      toast.show('This card is not linked to a property group', 'error');
      return;
    }
    const pid = groupInfoScreen.projectId;
    setGroupInfoScreen(prev => prev ? { ...prev, joining: true } : prev);
    const ok = await handleJoinPropertyGroup(pid);
    if (ok) setGroupInfoScreen(null);
    else setGroupInfoScreen(prev => prev ? { ...prev, joining: false } : prev);
  }, [groupInfoScreen, handleJoinPropertyGroup, toast]);

  const handleInfoOpenChat = useCallback(() => {
    const pid = groupInfoScreen?.projectId;
    const room = pid ? roomByProjectId.get(pid) : undefined;
    setGroupInfoScreen(null);
    if (room) openRoom(room);
  }, [groupInfoScreen, roomByProjectId, openRoom]);

  /**
   * Long-press on a photo or file removes it. Confirmed first, because it also
   * deletes the stored file server-side and cannot be undone.
   */
  const handleDeleteMessage = useCallback((msg: GroupMessage) => {
    if (!activeRoom) return;
    const isMedia = msg.messageType === 'image' || msg.messageType === 'file';
    Alert.alert(
      isMedia ? 'Delete this media?' : 'Delete this message?',
      isMedia
        ? 'It will be removed for everyone in the group and the file will be deleted.'
        : 'It will be removed for everyone in the group.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            // Optimistic: drop it locally, restore on failure so a network error
            // never silently hides a message that still exists.
            const snapshot = msg;
            setMessages(prev => prev.filter(m => m.id !== msg.id));
            try {
              await groupChatApi.deleteMessage(activeRoom.id, msg.id);
              toast.show('Deleted', 'success');
            } catch (e: any) {
              setMessages(prev => (prev.some(m => m.id === snapshot.id) ? prev : [...prev, snapshot]));
              toast.show(e?.message || 'Could not delete', 'error');
            }
          },
        },
      ],
    );
  }, [activeRoom, toast]);

  /**
   * "Open Group" on a builder's property card. Declared here, after
   * handleJoinPropertyGroup, because it delegates to it.
   */
  const handleOpenProjectGroup = useCallback((project: OwnerPortfolioProject) => {
    handleJoinPropertyGroup(project.id);
  }, [handleJoinPropertyGroup]);

  /**
   * `autoOpenProjectId`: open one specific property's group straight away,
   * skipping the room list. Modelled on the autoOpenUniversal effect above and
   * declared here, below handleJoinPropertyGroup, because it delegates to it —
   * so the Project map reuses the exact join path the inventory cards already
   * use (POST /group-chat/projects/:projectId/join resolves-or-creates the
   * canonical room, adds the user, returns it) with no new API surface.
   *
   * The ref guard is load-bearing: `handleJoinPropertyGroup` leaves `activeRoom`
   * null when the join fails, so without it a failed join would retry on every
   * render and spray toasts.
   *
   * And because activeRoom stays null on failure, the caller is TOLD about it.
   * Previously a failed join just toasted and left this component rendering its
   * own full room list — search bar, Groups/Chats, Discover rows — inside a modal
   * captioned "Property Group", with no way back except the host's chevron. The
   * host now closes itself instead (see onAutoJoinFailed).
   */
  const autoOpenedProjectRef = useRef(false);
  useEffect(() => {
    if (!autoOpenProjectId || autoOpenedProjectRef.current || activeRoom) return;
    autoOpenedProjectRef.current = true;
    handleJoinPropertyGroup(autoOpenProjectId).then(ok => { if (!ok) onAutoJoinFailed?.(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenProjectId, activeRoom, handleJoinPropertyGroup]);

  /**
   * `autoOpenRoomId`: a push notification was tapped. Opens that room from the member's own list.
   * The list loads after mount, so this waits for the room to appear (the effect re-runs when
   * myRooms changes) and fires once per nonce. A room that never shows up (the user left it) is
   * simply ignored; the app stays on the groups list.
   */
  const handledPushRoomRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoOpenRoomId) return;
    const key = `${autoOpenRoomId}:${autoOpenRoomNonce ?? ''}`;
    if (handledPushRoomRef.current === key) return;
    const room = myRooms.find(r => r.id === autoOpenRoomId);
    if (!room) return;
    handledPushRoomRef.current = key;
    openRoom(room);
  }, [autoOpenRoomId, autoOpenRoomNonce, myRooms, openRoom]);
  /**
   * Call dials the person who POSTED the property first (sender phone, sent by
   * the backend for inventory cards only), then the card's own callNumber, and
   * finally the project's CTA numbers.
   */
  const handlePropertyCall = useCallback(async (projectId: string, fallbackNumber?: string, posterPhone?: string) => {
    const clean = (v?: string) => String(v || '').replace(/[^0-9+]/g, '');
    let number = clean(posterPhone) || clean(fallbackNumber);

    if (!number && projectId) {
      try {
        const p = await projectsApiExtended.getById(projectId);
        number = clean(p.cta?.callNumber || p.cta?.whatsappNumber);
      } catch {
        // The user-facing message below is clearer than exposing a fetch error.
      }
    }

    if (!number) {
      toast.show('No contact number is available for this property', 'error');
      return;
    }

    // Android dialer links are not always reported as openable by canOpenURL,
    // and refusing on that basis is what made Call look dead. Try the dial
    // intent directly and only report a failure if the OS actually rejects it.
    const telUrl = `tel:${number}`;
    try {
      await Linking.openURL(telUrl);
    } catch {
      toast.show('Could not open the dialer on this device', 'error');
    }
  }, [toast]);

  /**
   * Call / WhatsApp a member from group info.
   *
   * Only ever invoked when the member actually carries a phone. The privacy rule
   * (phone is sent for builder and project rooms only, stripped for universal and
   * area) is enforced on the SERVER — hiding the number in this component alone
   * would still ship every universal member's number over the wire. So do not
   * "simplify" this into a client-side room-type check: it is a render-if-present
   * check on purpose.
   *
   * The dialer is opened without a canOpenURL gate for the reason documented on
   * handlePropertyCall: Android does not always report tel: as openable, and
   * refusing on that basis is what made Call look dead.
   */
  const handleMemberCall = useCallback(async (phone?: string) => {
    const number = String(phone || '').replace(/[^0-9+]/g, '');
    if (!number) { toast.show('No number available for this member', 'error'); return; }
    try {
      await Linking.openURL(`tel:${number}`);
    } catch {
      toast.show('Could not open the dialer on this device', 'error');
    }
  }, [toast]);

  const handleMemberWhatsApp = useCallback(async (phone?: string) => {
    const digits = String(phone || '').replace(/[^0-9]/g, '');
    if (!digits) { toast.show('No number available for this member', 'error'); return; }
    // Same normalisation as the AI match card: a bare 10-digit Indian number gets
    // the 91 country code, anything longer is assumed to already carry one.
    try {
      await Linking.openURL(waUrl(digits));
    } catch {
      toast.show('WhatsApp is not available on this device', 'error');
    }
  }, [toast]);

  // ── Group Info redesign handlers (Group Info UI, Oct 2026) ───────────────────

  // Load notification preference from AsyncStorage when group info opens.
  const loadNotifPref = useCallback(async (roomId: string) => {
    try {
      const stored = await AsyncStorage.getItem(`notif_pref_${roomId}`);
      if (stored === 'all' || stored === 'mute8h' || stored === 'mute1w' || stored === 'alwaysMute') {
        setNotifPref(stored);
      } else {
        setNotifPref('all');
      }
    } catch {
      setNotifPref('all');
    }
  }, []);

  // Save notification preference to AsyncStorage.
  const saveNotifPref = useCallback(async (roomId: string, pref: 'all' | 'mute8h' | 'mute1w' | 'alwaysMute') => {
    setNotifPref(pref);
    try {
      await AsyncStorage.setItem(`notif_pref_${roomId}`, pref);
    } catch { /* storage failure is non-fatal */ }
  }, []);

  // Open group info sheet and kick off media + notif pref load.
  const openGroupInfo = useCallback(() => {
    setShowGroupInfo(true);
    setGroupInfoTab('members');
    setMemberSearch('');
    if (activeRoom?.id) {
      loadNotifPref(activeRoom.id);
      // Load favourite state. Previously only stored in memory, so it reset on
      // every sheet open. Now persisted with the same AsyncStorage pattern as
      // notif_pref_.
      AsyncStorage.getItem(`fav_group_${activeRoom.id}`).then(val => {
        setIsFavourite(val === 'true');
      }).catch(() => {});
    }
  }, [activeRoom?.id, loadNotifPref]);

  // Load the QR invite on demand.
  const openQrModal = useCallback(async () => {
    if (!activeRoom?.id) return;
    setShowQrModal(true);
    setGroupInvite(null);
    setLoadingInvite(true);
    try {
      const inv = await groupInfoApi.getGroupInvite(activeRoom.id);
      setGroupInvite(inv);
    } catch (e: any) {
      toast.show(e?.message || 'Could not load invite link', 'error');
    } finally {
      setLoadingInvite(false);
    }
  }, [activeRoom?.id, toast]);

  // Assign a group role to a member (optimistic, reverts on error).
  const handleAssignGroupRole = useCallback(async (userId: string, groupRole: string | null) => {
    if (!activeRoom?.id) return;
    const prev = memberRoles[userId] ?? null;
    setMemberRoles(r => ({ ...r, [userId]: groupRole }));
    setRoleSheetMember(null);
    try {
      await groupInfoApi.assignGroupRole(activeRoom.id, userId, groupRole);
      toast.show(groupRole ? `Role assigned: ${groupRole.replace(/_/g, ' ')}` : 'Role removed', 'success');
    } catch (e: any) {
      setMemberRoles(r => ({ ...r, [userId]: prev }));
      toast.show(e?.message || 'Could not assign role', 'error');
    }
  }, [activeRoom?.id, memberRoles, toast]);

  // Schedule a site visit from the Group Info 4-action row.
  const handleGroupInfoSiteVisit = useCallback(async () => {
    if (!activeRoom?.id || savingSiteVisit) return;
    const { date, time, address, notes } = siteVisitForm;
    if (!date.trim() || !time.trim()) { toast.show('Date and time are required', 'error'); return; }
    setSavingSiteVisit(true);
    try {
      await groupInfoApi.scheduleSiteVisit({ roomId: activeRoom.id, date: date.trim(), time: time.trim(), address: address.trim(), notes: notes.trim() });
      toast.show('Site visit scheduled 📅', 'success');
      setShowGroupInfoSiteVisit(false);
      setSiteVisitForm({ date: '', time: '', address: '', notes: '' });
    } catch (e: any) {
      toast.show(e?.message || 'Could not schedule site visit', 'error');
    } finally {
      setSavingSiteVisit(false);
    }
  }, [activeRoom?.id, savingSiteVisit, siteVisitForm, toast]);

  // Group profile picture — the write path.
  //
  // THE TWO BUGS THIS CODE HAS ALREADY BEEN THROUGH, kept on record because the
  // second one is the reason the whole feature moved to the server:
  //
  // 1. Both handlers used to declare `[toast]` as their only dependency. The
  //    component always mounts on the room LIST, where activeRoom is null, so the
  //    closure handed to the modal had captured activeRoom === null — the
  //    `if (activeRoom?.id)` guard was false and nothing was ever written to
  //    AsyncStorage. The useState setters still worked through the stale closure
  //    (they are referentially stable), which is why the header showed the new
  //    picture while the list kept the default icon. Fixed by depending on
  //    activeRoom?.id and using functional updaters, both of which are retained.
  // 2. The success toast fired off a LOCAL write that nobody else could see, and
  //    `saveRoomProfilePicture` returned null on a failed write — indistinguishable
  //    from "no previous entry" — so even a storage failure reported success.
  //
  // Both handlers now await the real server call FIRST and only touch local state
  // after it resolves. Every failure path says it failed, in the server's own
  // words where it has any. Authorization is the server's; canManageRoomAvatar is
  // only here to keep an unusable button off the screen.
  const handleProfilePicUpload = useCallback(async (option: 'gallery' | 'camera') => {
    const key = roomProfileKey(activeRoom);
    if (!key) {
      toast.show('Open a group first', 'error');
      return;
    }
    // Defensive only — the picker lives behind an affordance that is not
    // rendered for a caller who fails this check. The server's 403 is the
    // boundary; this just avoids spending a request to be refused.
    if (!canManageRoomAvatar) {
      toast.show('Only a group admin can change the group photo', 'error');
      return;
    }
    try {
      const permissionType = option === 'camera' 
        ? ImagePicker.requestCameraPermissionsAsync()
        : ImagePicker.requestMediaLibraryPermissionsAsync();
      
      const { status } = await permissionType;
      if (status !== 'granted') {
        toast.show('Permission required to access photos', 'error');
        return;
      }

      setUpdatingProfilePic(true);
      const result = option === 'camera'
        ? await ImagePicker.launchCameraAsync({
            allowsEditing: false, // Remove editor to avoid stuck issue
            quality: 0.8,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: false, // Remove editor to avoid stuck issue  
            quality: 0.8,
          });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        const imageUri = asset.uri;

        // Pre-flight against the contract's own limits, before the file is copied
        // or a request is spent. The server accepts only JPEG / PNG / WebP at up
        // to 5 MB and sniffs magic bytes, so these two checks just move a refusal
        // that would happen anyway to somewhere it can be explained.
        //
        // HEIC is REFUSED rather than converted: there is no image transcoder in
        // this project (no expo-image-manipulator), so an iPhone pick saved as
        // HEIC cannot be made acceptable here. A clear sentence beats a server
        // 400 the user cannot act on.
        //
        // A missing mimeType defaults to image/jpeg, exactly as the chat
        // attachment path does, and the server's magic-byte sniff is then the
        // real gate — guessing wrong there is a clean 400, not a corrupt upload.
        const mimeType = asset.mimeType || 'image/jpeg';
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
          toast.show('Only JPEG, PNG and WebP photos can be used', 'error');
          return;
        }
        if (typeof asset.fileSize === 'number' && asset.fileSize > 5 * 1024 * 1024) {
          toast.show('Group photo must be 5 MB or smaller', 'error');
          return;
        }

        // Copy the pick out of the picker's cache before anything is persisted.
        // The URI handed back lives under .../cache/ImagePicker/, which Android
        // purges at will and which does not survive a reinstall, so storing it
        // produced avatars that went blank later with no explanation. The
        // timestamp in the filename matters: reusing one filename lets RN's
        // Image serve the previously cached bitmap, so a new photo would appear
        // not to have changed.
        //
        // The copy earns its keep twice over now: it is what gets uploaded (so a
        // purge mid-request cannot pull the file out from under the upload) and
        // it becomes the entry's `localUri` offline fallback afterwards.
        let storedUri: string;
        let name: string;
        try {
          await FileSystem.makeDirectoryAsync(AVATAR_DIR, { intermediates: true }); // idempotent
          // The extension comes from the CAPTURE GROUP, not the whole match. The
          // previous expression took `?.[0]`, which for a URI carrying a query
          // string ("…/photo.jpg?token=abc") matched '.jpg?' including the
          // question mark — producing a file literally named `…jpg?` on disk.
          //
          // `heic` is NOT in the alternation, and that is not an oversight: the
          // mime pre-flight above already refuses a declared HEIC, so the branch
          // could only ever fire when asset.mimeType was absent — naming the
          // file `.heic` on a payload this code declares as image/jpeg. The
          // alternation now lists exactly the three types the contract accepts
          // and anything else falls to the 'jpg' default, which matches that
          // declared mime.
          const extMatch = imageUri.match(/\.(jpe?g|png|webp)(?:\?|$)/i);
          const ext = `.${(extMatch?.[1] || 'jpg').toLowerCase()}`;
          name = `${key}-${Date.now()}${ext}`;
          storedUri = `${AVATAR_DIR}${name}`;
          await FileSystem.copyAsync({ from: imageUri, to: storedUri });
        } catch (copyError) {
          // Persisting the cache URI as a fallback would just recreate the decay
          // this copy exists to prevent, so nothing is saved at all.
          console.error('Profile pic copy error:', copyError);
          toast.show('Could not save that photo', 'error');
          return;
        }

        try {
          // The durable copy is what gets uploaded, never the picker-cache URI.
          const res = await groupChatApi.uploadRoomAvatarImage({ roomId: key, uri: storedUri, name, mimeType });
          if (!res.avatar) throw new Error('The server did not return the new photo');

          // Server first, and only AFTER it answered. room.avatar is what every
          // other member will see; the cache entry below is only this device's
          // offline fallback.
          applyRoomAvatar(key, res.avatar);
          const written = await cacheRoomAvatar(key, { type: 'image', value: res.avatar.value, localUri: storedUri });
          if (written.ok) {
            // Only reachable on ok: on a failed cache write `previous` was never
            // read, so deleting anything would be a guess.
            discardReplacedAvatar(written.previous, storedUri);
          }
          // Functional updater, so `avatarCache` is never read from this closure
          // and a stale snapshot can never drop another room's entry.
          setAvatarCache(prev => ({ ...prev, [key]: { type: 'image', value: res.avatar!.value, localUri: storedUri } }));

          toast.show('Group photo updated', 'success');
          setShowProfilePicModal(false);
        } catch (uploadError) {
          // Nothing landed, so nothing changes: no room patch, no cache write,
          // and the local copy is removed rather than left as a file nobody will
          // ever read.
          FileSystem.deleteAsync(storedUri, { idempotent: true }).catch(() => {});
          toast.show(avatarErrorMessage(uploadError, 'Could not update the group photo'), 'error');
        }
      }
    } catch (error) {
      console.error('Profile pic upload error:', error);
      toast.show('Failed to update profile picture', 'error');
    } finally {
      setUpdatingProfilePic(false);
    }
  }, [toast, activeRoom?.id, canManageRoomAvatar, applyRoomAvatar]);

  const handleIconSelect = useCallback(async (icon: string) => {
    const key = roomProfileKey(activeRoom);
    if (!key) {
      toast.show('Open a group first', 'error');
      return;
    }
    if (!canManageRoomAvatar) {
      toast.show('Only a group admin can change the group photo', 'error');
      return;
    }
    try {
      setUpdatingProfilePic(true);
      // There used to be an artificial 500ms sleep here commented "Simulate API
      // call". It was removed because there was no API call to simulate. There
      // is a real one now — do NOT reintroduce a sleep beside it.
      const res = await groupChatApi.setRoomAvatarIcon(key, icon);
      if (!res.avatar) throw new Error('The server did not return the new icon');

      // The server's echoed value is stored, not the local `icon` string: the
      // contract says a trailing U+FE0F presentation selector is tolerated and
      // stripped, so the server's value is the canonical one and caching ours
      // would mean the cache and the room disagreed by a codepoint.
      applyRoomAvatar(key, res.avatar);
      const written = await cacheRoomAvatar(key, { type: 'icon', value: res.avatar.value });
      if (written.ok) {
        // Switching to an emoji orphans whatever photo this room had locally.
        discardReplacedAvatar(written.previous);
      }
      setAvatarCache(prev => ({ ...prev, [key]: { type: 'icon', value: res.avatar!.value } }));
      toast.show('Group photo updated', 'success');
      setShowProfilePicModal(false);
    } catch (error) {
      // No state change and no cache write on this path — the group's picture is
      // whatever the server still says it is.
      toast.show(avatarErrorMessage(error, 'Could not update the group photo'), 'error');
    } finally {
      setUpdatingProfilePic(false);
    }
  }, [toast, activeRoom?.id, canManageRoomAvatar, applyRoomAvatar]);

  /**
   * Returns the group to its default room-type icon. Without this an uploaded
   * photo could never be undone — the picker only ever offered replacements.
   *
   * DELETE is idempotent per the contract (a room with no picture also answers
   * 200) and the returned room carries no `avatar` key at all, which is why the
   * room patch below is an explicit `undefined` rather than anything derived
   * from the response.
   */
  const handleClearAvatar = useCallback(async () => {
    const key = roomProfileKey(activeRoom);
    if (!key) {
      toast.show('Open a group first', 'error');
      return;
    }
    if (!canManageRoomAvatar) {
      toast.show('Only a group admin can change the group photo', 'error');
      return;
    }
    try {
      setUpdatingProfilePic(true);
      await groupChatApi.clearRoomAvatar(key);
      applyRoomAvatar(key, undefined);
      const written = await removeCachedRoomAvatar(key);
      if (written.ok) {
        // The in-memory delete is INSIDE the ok branch. It used to run before
        // this check, so a failed storage removal left the session showing no
        // picture while AsyncStorage still held one — the two disagreed until
        // the next read, and the old photo then came back out of nowhere. They
        // now move together or not at all, and the toast below says which.
        setAvatarCache(prev => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        discardReplacedAvatar(written.previous);
        toast.show('Group photo removed', 'success');
      } else {
        // The clear itself DID land — the group no longer has a photo for anyone.
        // But the stored fallback entry survived, and resolveRoomAvatar falls
        // back to the cache precisely when room.avatar is absent, so this device
        // keeps rendering the old picture. The in-memory entry is left in place
        // to match that, rather than hiding a discrepancy the user would meet
        // again on the next cold start. Reporting a clean removal here would be
        // the same false-success this whole rewrite exists to kill.
        toast.show('Removed for the group, but the copy on this device could not be cleared', 'error');
      }
      setShowProfilePicModal(false);
    } catch (error) {
      toast.show(avatarErrorMessage(error, 'Could not remove the group photo'), 'error');
    } finally {
      setUpdatingProfilePic(false);
    }
  }, [toast, activeRoom?.id, canManageRoomAvatar, applyRoomAvatar]);

  // One pass over the thread per `messages` change, keyed on the id of each
  // local day's FIRST unit_update. The group objects live inside the memo and
  // are reused until `messages` changes, so no fresh object or array identity is
  // ever handed to a memoised bubble — the exact mistake this file already
  // documents for the toast context.
  //
  // Accepted scope (design review #9): the loaded 50-message page is the only
  // input, so a day group describes that window, not the room's full history.
  // A thread left open across local midnight also keeps yesterday's label until
  // `messages` changes — accepted, because the alternative is a timer-driven
  // re-render per bubble for a cosmetic word.
  // unitDayGroups itself is built higher up (next to threadRows, which needs it).
  const unitDayKeyOf = useCallback(
    (m: GroupMessage) => unitDayGroups.get(m.id)?.dateKey || '',
    [unitDayGroups]
  );

  // Stable renderItem so the memoised MessageBubble can actually bail out.
  // Previously this was an inline arrow with a fresh onInterested on every
  // render, which defeated memoisation entirely.
  // Serves both list shapes: a plain GroupMessage (every room except the
  // universal one) renders exactly as before; a ThreadRow (universal-room chat)
  // is either a date pill or a message drawn with the 'chat' variant. Run flags
  // reach the bubble as primitives so React.memo still bails out.
  const renderMessage = useCallback(
    ({ item }: { item: GroupMessage | ThreadRow }) => {
      const row = 'kind' in item ? item : null;
      if (row && row.kind === 'date') {
        return (
          <View style={s.datePillRow}>
            <Text style={s.datePill}>{row.label}</Text>
          </View>
        );
      }
      const msg = row ? row.msg : (item as GroupMessage);
      const bubble = (
      <MessageBubble 
        msg={msg} 
        meId={user?.id || ''} 
        onInterested={handleInterested}
        onPropertyViewDetails={handlePropertyViewDetails}
        onPropertyCall={handlePropertyCall}
        onJoinPropertyGroup={handleJoinPropertyGroup}
        onOpenCard={handleOpenCard}
        onCardChat={handleCardChat}
        groupProjectIds={groupProjectIds}
        onPreviewMatch={handlePreviewMatch}
        onDeleteMessage={handleDeleteMessage}
        canAcceptSiteVisit={canAcceptSiteVisit}
        onAcceptSiteVisit={handleAcceptSiteVisit}
        canModerate={canUploadMedia}
        projectId={(activeRoom?.project as any)?.id || (activeRoom?.project as any)?._id || ''}
        highlighted={msg.id === highlightedMessageId}
        // The whole `messages` array and the `expandedUnitDates` Set used to be
        // passed down here. Both were wrong: the array made every bubble do an
        // O(n) filter to find its day-mates (O(n²) per render pass), and the Set
        // gets a NEW identity on every toggle, so one pill tap changed a prop on
        // every bubble in the thread and React.memo could not stop any of them
        // re-rendering. Each bubble now gets only its own group and its own
        // boolean, both derived from one memo in this component.
        unitDay={msg.messageType === 'unit_update' ? unitDayGroups.get(msg.id) : undefined}
        unitDayExpanded={expandedUnitDates.has(unitDayKeyOf(msg))}
        setExpandedUnitDates={setExpandedUnitDates}
        variant={row ? 'chat' : 'classic'}
        showHeader={row && row.kind === 'msg' ? row.showHeader : true}
        isLastInRun={row && row.kind === 'msg' ? row.isLastInRun : true}
      />
      );
      // WhatsApp spacing: 2px inside a run, 8px between runs (the list `gap` is 0
      // in chat mode; it used to be a flat 8-12px between every message).
      return row && row.kind === 'msg' ? <View style={{ marginTop: row.showHeader ? 8 : 2 }}>{bubble}</View> : bubble;
    },
    // `expandedUnitDates` stays in the deps — the boolean above would otherwise
    // go stale. That recreates renderMessage on a toggle, but every bubble's own
    // props still compare equal, so the memo keeps blocking their re-renders.
    [user?.id, handleInterested, handlePropertyViewDetails, handlePropertyCall, handleJoinPropertyGroup, handleOpenCard, handleCardChat, groupProjectIds, handlePreviewMatch, handleDeleteMessage, canUploadMedia, activeRoom?.project, highlightedMessageId, unitDayGroups, unitDayKeyOf, expandedUnitDates, setExpandedUnitDates]
  );

  // ── Project media menu ──
  const activeProject = () => (activeRoom?.project as any) || {};
  const activeProjectId = () => String(activeProject().id || activeProject()._id || '');
  // The share handlers below read the ACTIVE room's project. That is the right
  // property in a project room but not in a builder room, where the active room
  // has no project and the property in question is a builder card. They now take
  // an optional explicit target; with none they behave exactly as before. A
  // target is only accepted when it is an object with a string id, so a handler
  // wired as `onPress={handleShareLink}` (which receives the press event) still
  // falls back to the active project.
  type ShareTarget = { id: string; name?: string; slug?: string };
  // | object on the press-wired handlers lets the press event type-check.
  const asTarget = (t: unknown): ShareTarget | undefined =>
    t && typeof t === 'object' && typeof (t as any).id === 'string' && (t as any).id ? (t as ShareTarget) : undefined;
  const safeProjectFileName = (suffix: string, target?: ShareTarget) => {
    const tg = asTarget(target);
    const base = String(tg ? (tg.name || 'project') : (activeProject().projectName || activeRoom?.name || 'project'))
      .replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${base}_${suffix}`;
  };
  const plainProjectUrl = (target?: ShareTarget) => {
    const tg = asTarget(target);
    const slug = tg ? tg.slug : activeProject().slug;
    return slug ? `https://homeintown.in/visit/${slug}` : 'https://homeintown.in';
  };

  /**
   * Resolve a tracked share URL, with a stable public project URL fallback.
   *
   * Narrowed from `'link' | 'pdf' | 'qr'`: the 'pdf' arm existed only for
   * handleDownloadPdf's fallback, and that fallback was harmful —
   * shareApi.generateToken returns an HTML `/s/<token>` LANDING PAGE for every
   * type, so it handed a web page to a PDF download. With 'pdf' gone the
   * `if (type === 'link' || type === 'qr')` test in the catch is always true, so
   * it collapses to a plain return and the unreachable
   * `throw new Error('No PDF brochure available…')` after it is deleted
   * (design review #4). The only callers are handleShareLink and
   * handleDownloadQr.
   */
  const resolveShareUrl = async (type: 'link' | 'qr', target?: ShareTarget) => {
    const tg = asTarget(target);
    const pid = tg ? tg.id : activeProjectId();
    if (!pid) throw new Error('No project linked to this group');
    try {
      const result = await shareApi.generateToken(pid, type);
      return result.shareUrl || plainProjectUrl(tg);
    } catch {
      return plainProjectUrl(tg);
    }
  };

  /**
   * Share link opens the OS share sheet with the tracked project URL, and falls
   * back to copying it if the sheet cannot be shown. (Download QR deliberately
   * does NOT use the share sheet — that was a separate bug.)
   */
  const handleShareLink = async (target?: ShareTarget | object) => {
    const tg = asTarget(target);
    try {
      const url = await resolveShareUrl('link', tg);
      const name = tg ? (tg.name || 'this property') : (activeProject().projectName || activeRoom?.name || 'this property');
      try {
        await Share.share({ message: `${name}\n${url}`, url });
      } catch {
        await Clipboard.setStringAsync(url);
        toast.show('Project link copied', 'success');
      }
    } catch (e: any) {
      toast.show(e?.message || 'Could not share the project link', 'error');
    }
  };

  /**
   * Download the real brochure PDF and hand the file to the OS.
   *
   * Takes the already-resolved URL now, so the drawer can pass the FRESH
   * brochure it fetched instead of this handler re-deriving a stale one from the
   * room projection. Callers must pass it explicitly —
   * `onPress={() => handleDownloadPdf(dBrochure)}`, never
   * `onPress={handleDownloadPdf}`, which would hand the press EVENT in as the
   * URL.
   *
   * The `|| await resolveShareUrl('pdf')` fallback that used to sit here is
   * gone: generateToken returns an HTML landing page for every share type, so
   * when there was no brochure this downloaded HTML, got `status === 200` (the
   * guard below never fired) and saved it as application/pdf — a corrupt file
   * handed to the OS viewer. No brochure now means a clear toast.
   */
  const handleDownloadPdf = async (explicitUrl?: string, target?: ShareTarget) => {
    const tg = asTarget(target);
    const pid = tg ? tg.id : activeProjectId();
    if (!pid) { toast.show('No project linked to this group', 'error'); return; }

    const url = explicitUrl || oneUrl(activeProject().media?.brochurePdf);
    if (!url) { toast.show('No brochure uploaded for this property', 'error'); return; }

    toast.show('Downloading PDF…', 'info');
    try {
      const target = `${FileSystem.cacheDirectory}${safeProjectFileName('Brochure.pdf', tg)}`;
      const result = await FileSystem.downloadAsync(url, target);
      if (result.status !== 200) throw new Error('PDF download failed');

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Project Brochure',
          UTI: 'com.adobe.pdf',
        });
      } else {
        await Linking.openURL(result.uri);
      }
    } catch (e: any) {
      toast.show(e?.message || 'Failed to download PDF', 'error');
    }
  };

  /**
   * Share the project's video links.
   *
   * Videos are external / R2 URLs, not local files — there is nothing to
   * download and hand to the OS the way the brochure and the gallery zip are, so
   * "share videos" means sharing the links. Modelled on handleShareLink,
   * including the Clipboard fallback, so the row never dead-ends when the OS
   * share sheet cannot be shown.
   */
  const handleShareVideos = async (urls: string[], target?: ShareTarget) => {
    if (!urls.length) { toast.show('No videos uploaded for this property', 'error'); return; }
    const tg = asTarget(target);
    const name = tg ? (tg.name || 'this property') : (activeProject().projectName || activeRoom?.name || 'this property');
    const body = urls.length === 1 ? urls[0] : `${name}\n${urls.join('\n')}`;
    try {
      await Share.share({ message: body, url: urls[0] });
    } catch {
      await Clipboard.setStringAsync(urls.join('\n'));
      toast.show('Video links copied', 'success');
    }
  };

  /** Generate a QR token and render it off-screen for PNG export. */
  const handleDownloadQr = async () => {
    if (!activeProjectId()) { toast.show('No project linked to this group', 'error'); return; }
    toast.show('Generating QR…', 'info');
    try {
      const url = await resolveShareUrl('qr');
      qrRef.current = null;
      setQrExport({ url, fileName: safeProjectFileName('QR.png') });
    } catch (e: any) {
      toast.show(e?.message || 'Failed to generate QR', 'error');
    }
  };

  // QRCode's toDataURL API is ref-based. The off-screen component mounts after
  // qrExport is set; wait one frame, convert it, write a real PNG, then clear it.
  useEffect(() => {
    if (!qrExport) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const node = qrRef.current;
      if (!node?.toDataURL) {
        if (!cancelled) {
          toast.show('Could not render QR code', 'error');
          setQrExport(null);
        }
        return;
      }

      node.toDataURL(async (base64: string) => {
        if (cancelled) return;
        try {
          const target = `${FileSystem.cacheDirectory}${qrExport.fileName}`;
          await FileSystem.writeAsStringAsync(target, base64, {
            encoding: FileSystem.EncodingType.Base64,
          });
          if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(target, {
              mimeType: 'image/png',
              dialogTitle: 'Project QR Code',
              UTI: 'public.png',
            });
          } else {
            toast.show('QR generated', 'success');
          }
        } catch (e: any) {
          toast.show(e?.message || 'Failed to save QR', 'error');
        } finally {
          setQrExport(null);
        }
      });
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [qrExport, toast]);

  const handleDownloadGallery = async (target?: ShareTarget | object) => {
    const tg = asTarget(target);
    const pid = tg ? tg.id : ((activeRoom?.project as any)?.id || (activeRoom?.project as any)?._id);
    if (!pid) { toast.show('No project linked to this group', 'error'); return; }
    toast.show('Downloading gallery…', 'info');
    try {
      const { url, token } = await shareApi.galleryDownload(String(pid));
      const name = String(tg ? (tg.name || 'project') : ((activeRoom?.project as any)?.projectName || 'project')).replace(/[^a-zA-Z0-9]/g, '_');
      const target = `${FileSystem.cacheDirectory}${name}_Gallery.zip`;
      const res = await FileSystem.downloadAsync(url, target, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (res.status !== 200) throw new Error('Download failed');
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(res.uri, { mimeType: 'application/zip', dialogTitle: 'Project Gallery' });
      } else {
        toast.show('Gallery saved', 'success');
      }
    } catch (e: any) {
      toast.show(e?.message || 'Failed to download gallery', 'error');
    }
  };

  // ── Builder card Share & Open popup ──
  const closeShareOpen = () => {
    setShareOpenFor(null);
    setShareOpenProject(null);
    setShareOpenLoading(false);
    setShareOpenMode('list');
  };
  const handleShareOpenTap = useCallback(async (p: OwnerPortfolioProject) => {
    setShareOpenMode('list');
    setShareOpenProject(null);
    setShareOpenFor({ id: p.id, name: p.name });
    setShareOpenLoading(true);
    try {
      const full = await projectsApiExtended.getById(p.id);
      setShareOpenProject(full);
    } catch {
      toast.show('Could not load this property', 'error');
      setShareOpenFor(null);
    } finally {
      setShareOpenLoading(false);
    }
  }, [toast]);
  // Close first, then act: the share sheet / navigation would otherwise open
  // behind a still-visible popup. QR is the only row that stays in the popup.
  const runShareOpenItem = (key: string) => {
    const proj = shareOpenProject;
    const tgt = shareOpenFor
      ? { id: shareOpenFor.id, name: shareOpenFor.name, slug: proj?.slug }
      : undefined;
    if (!proj || !tgt) return;
    if (key === 'qr') { setShareOpenMode('qr'); return; }
    closeShareOpen();
    switch (key) {
      case 'quotation':
        router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: tgt.id } } as any);
        break;
      case 'sharePdf': handleDownloadPdf(oneUrl(proj.brochureUrl), tgt); break;
      case 'shareGallery': handleDownloadGallery(tgt); break;
      case 'shareVideos': handleShareVideos(mediaUrls(proj.videos), tgt); break;
      case 'shareLink': handleShareLink(tgt); break;
      case 'openMap':
        Linking.openURL(mapUrlFor(proj)).catch(() => toast.show('Could not open map', 'error'));
        break;
    }
  };

  // ── Room options ──
  // Project groups are canonically created by the property owner. Prefer the
  // explicit project.owner id and fall back to room.createdBy for older/area
  // groups. Role or room-admin status must not be treated as property ownership.
  const groupOwnerId = activeRoom?.project?.owner?.id || activeRoom?.createdBy?.id || '';
  const isGroupOwner = !!activeRoom && !!user?.id && groupOwnerId === user.id;
  const canDelete = !!activeRoom && !activeRoom.isUniversal && isGroupOwner;
  const canLeave = !!activeRoom && !activeRoom.isUniversal && !isGroupOwner && activeRoom.canLeave !== false;

  const handleLeave = () => {
    // Both actions are now reached from group info, so that sheet has to come
    // down before the confirm alert — otherwise the alert sits behind the modal.
    setShowGroupInfo(false);
    if (!activeRoom) return;
    Alert.alert('Exit group?', `Exit "${roomDisplayName(activeRoom)}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Exit', style: 'destructive', onPress: async () => {
          try {
            await groupChatApi.leaveRoom(activeRoom.id);
            setMyRooms(prev => prev.filter(r => r.id !== activeRoom.id));
            toast.show('Exited group', 'success');
            closeRoom();
          } catch (e: any) { toast.show(e?.message || 'Failed to leave', 'error'); }
        },
      },
    ]);
  };

  const handleDelete = () => {
    setShowGroupInfo(false);
    if (!activeRoom) return;
    Alert.alert('Delete group?', `This will close "${roomDisplayName(activeRoom)}" for everyone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try {
            await groupChatApi.deleteRoom(activeRoom.id);
            setMyRooms(prev => prev.filter(r => r.id !== activeRoom.id));
            toast.show('Group deleted', 'success');
            closeRoom();
          } catch (e: any) { toast.show(e?.message || 'Failed to delete', 'error'); }
        },
      },
    ]);
  };

  const handleJoin = useCallback(async (room: GroupRoom) => {
    if (joiningId) return; // guard against double-taps creating duplicate joins
    setJoiningId(room.id);
    try {
      const r = await groupChatApi.joinRoom(room.id);
      // Move the room from Discover into My Groups, de-duping in case the list
      // already has it (e.g. a refresh landed mid-join).
      setMyRooms(prev => [r, ...prev.filter(x => x.id !== r.id)]);
      setDiscoverRooms(prev => prev.filter(x => x.id !== room.id));
      toast.show(`Joined ${roomDisplayName(r)}`, 'success');
      openRoom(r);
    } catch (e: any) { toast.show(e?.message || 'Failed', 'error'); }
    finally { setJoiningId(null); }
  }, [joiningId, toast, openRoom]);

  // One stable renderItem for the whole SectionList. `section.joined` decides
  // which variant the row shows, so both sections share a single row component.
  // The Property Groups section is the one place that mixes joined and joinable
  // rows in a single heading, so it passes `joinedIds` and the row answers for
  // itself; every other section leaves it undefined and keeps the flat flag.
  const renderGroupRow = useCallback(
    ({ item: room, section }: { item: GroupRoom; section: { joined: boolean; joinedIds?: Set<string> } }) => (
      <GroupRow
        room={room}
        joined={section.joinedIds ? section.joinedIds.has(room.id) : section.joined}
        joining={joiningId === room.id}
        onPress={openRoom}
        onJoin={handleJoin}
        cache={avatarCache}
      />
    ),
    [joiningId, openRoom, handleJoin, avatarCache]
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: { title: string; data: GroupRoom[]; joined: boolean } }) => (
      <View style={s.sectionHeader}>
        {section.title === 'Property Groups'
          ? <Landmark size={13} color={colors.brand} />
          : !section.joined
          ? <Globe size={13} color={colors.brand} />
          : section.title === 'Builders'
            ? <Building2 size={13} color={colors.brand} />
            : <MapPin size={13} color={colors.brand} />}
        <Text style={s.sectionTitle}>{section.title}</Text>
        <View style={s.sectionCountPill}>
          <Text style={s.sectionCountText}>{section.data.length}</Text>
        </View>
      </View>
    ),
    []
  );

  // The Area/Property Group selector was removed. Group creation is now always
  // roomType 'area'. Properties are uploaded after group creation via the
  // Upload Properties option in the group room (see below).
  const handleCreate = async () => {
    if (!roomForm.name || !roomForm.city || !roomForm.location) {
      toast.show('Name, city, location required', 'error'); return;
    }
    setCreating(true);
    try {
      const r = await groupChatApi.createRoom({ name: roomForm.name, roomType: 'area', area: { city: roomForm.city, location: roomForm.location } });
      setMyRooms(prev => [r, ...prev]);
      setShowCreate(false);
      setRoomForm({ name: '', city: '', location: '' });
      // Refresh the full rooms list so the new group appears in the correct
      // section (Area Groups) without requiring a manual pull-to-refresh.
      loadRooms('');
      openRoom(r);
    } catch (e: any) { toast.show(e?.message || 'Failed', 'error'); }
    finally { setCreating(false); }
  };

  // "Your Matches" sheet, shared by the room LIST and the thread so My Group's
  // Matching icon can open it straight from the Groups list. It used to render
  // only inside the thread branch, so tapping Matching from the list did nothing.
  const matchingSheet = (
    <>
      <CardChatsModal target={cardChatTarget} onClose={() => setCardChatTarget(null)} />
      <Modal visible={showMatching} transparent animationType="slide" onRequestClose={() => setShowMatching(false)}>
        <Pressable style={pd.overlay} onPress={() => setShowMatching(false)}>
          <Pressable style={[pd.sheet, { backgroundColor: colors.cream }]} onPress={() => {}}>
            <View style={pd.head}>
              <Search size={18} color={colors.brand} />
              <View style={{ flex: 1 }}>
                <Text style={pd.headTitle}>Your Matches</Text>
                {/* No "0 matches" line: a zero in the header reads as a failure.
                    An empty result is explained in the body instead. */}
                {/* visibleMatches, not matchingResults: the subtitle, the pill's
                    badge and the rows below are all derived from the one
                    post-filter array, so the header can never claim a match the
                    list does not show. */}
                <Text style={pd.headSub}>
                  {matchingLoading
                    ? 'Searching…'
                    : visibleMatches.length > 0
                      ? `${visibleMatches.length} ${visibleMatches.length === 1 ? 'match' : 'matches'} across your requirements`
                      : 'Lead → Inventory auto-match'}
                </Text>
              </View>
              <Pressable onPress={() => setShowMatching(false)} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
            </View>

            {matchingLoading ? (
              <View style={{ paddingVertical: 60, alignItems: 'center' }}>
                <ActivityIndicator color={colors.brand} size="large" />
                <Text style={{ fontSize: 12, color: colors.muted, marginTop: 12 }}>Loading your matches…</Text>
              </View>
            ) : matchingError ? (
              /* A failed request must never look like "you have no matches", so it
                 says what happened and offers a retry. */
              <View style={{ paddingVertical: 40, alignItems: 'center', paddingHorizontal: 20, gap: 14 }}>
                <Text style={{ fontSize: 13, color: colors.muted2, textAlign: 'center' }}>{matchingError}</Text>
                <Pressable onPress={() => loadMyMatches()} style={ld.findBtn}>
                  <Search size={14} color="#fff" />
                  <Text style={ld.findText}>Retry</Text>
                </Pressable>
              </View>
            ) : visibleMatches.length > 0 ? (
              /* flexShrink: 1, not a fixed maxHeight. This was `maxHeight: 500` —
                 a dp constant that is dead white space below the last card on a
                 tall phone and a crop through the middle of a card on a short
                 one, because it is unrelated to the height pd.sheet actually got
                 (the sheet is content-driven, clamped at maxHeight: '88%'). RN
                 children default to flexShrink: 0, so without this the list sizes
                 to ALL its rows and the sheet's own clamp does the cropping.
                 Same reasoning as the group-info FlatList and the My Posts list. */
              <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 14, gap: 8 }} showsVerticalScrollIndicator={false}>
                {visibleMatches.map(m => {
                  const isJoined = joinedProjectIds.has(String(m.projectId));
                  return (
                    /* Dismiss the sheet BEFORE joining. handleJoinPropertyGroup
                       ends in openRoom(), but nothing used to clear showMatching,
                       so this full-screen modal stayed on top of the thread it had
                       just opened and the tap read as a no-op apart from a toast —
                       the same "kuch bhi nahi hua" symptom this feature exists to
                       fix. The close is done HERE, not inside
                       handleJoinPropertyGroup, because the AI Assist results
                       bubble and the inventory cards share that handler and have
                       no modal in play.

                       Second round of the same report ("Join Group pe kuch nahi
                       hota"): this wiring was NOT the cause and is deliberately
                       left alone — there is one join path in this component and
                       this is it. The room really did open; what was missing was
                       its CHROME. In the AI Leads pane `aiAllowed` was decided by
                       the autoOpenUniversal prop, so the freshly opened property
                       room inherited the assistant's starter chips while
                       `headerless` hid its title and back arrow, leaving a
                       nameless thread that looked unchanged. Fixed at isAiRoom /
                       showThreadHeader instead of here. */
                    <MatchResultCard
                      green
                      key={m.projectId}
                      match={m}
                      isJoined={isJoined}
                      onJoinGroup={(id) => { setShowMatching(false); handleJoinPropertyGroup(id); }}
                    />
                  );
                })}
              </ScrollView>
            ) : (
              /* Honest empty state. The previous version reached
                 "No matching properties available" through fabricated data that
                 was always empty, so it was never telling the truth about the
                 user's account. This says what is actually missing and what to do
                 about it.

                 This branch is also where "I joined my last remaining match"
                 lands, because the chain above tests visibleMatches — so the
                 sheet shows this copy instead of an empty scroll area, and the
                 pill's badge disappears rather than rendering a 0. */
              <View style={{ paddingVertical: 40, alignItems: 'center', paddingHorizontal: 24, gap: 12 }}>
                <Search size={26} color={colors.muted} />
                <Text style={{ fontSize: 13, color: colors.muted2, textAlign: 'center', lineHeight: 19 }}>
                  Koi match nahi mila abhi. Apni requirement AI Assist me complete karein — match milte hi yahan dikh jayega.
                </Text>
              </View>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );

  // ═══════════ ROOM LIST ═══════════
  if (!activeRoom) {
    // The universal ("AI Lead Matching") room is the AI Leads section itself, so
    // it must NOT appear in the Groups list. Only real, joinable groups here.
    const listRooms = myRooms.filter(r => !r.isUniversal);

    // Public groups the user hasn't joined. The backend already excludes joined
    // rooms and the universal room; this second guard keeps the list correct if
    // a join resolves while a refresh is in flight, so a group can never show up
    // in both My Groups and Discover.
    const joinedIds = new Set(myRooms.map(r => r.id));

    // The list is organised by COMPANY. Property groups are deliberately not
    // top-level rows any more — they are reached from inside their builder's
    // group, through the property cards. Listing both would show the same
    // property twice: once under its company and once on its own.
    const myBuilders = listRooms.filter(r => r.roomType === 'builder');
    const myAreas = listRooms.filter(r => r.roomType === 'area');

    // Project rooms are excluded here for the same reason.
    const discoverList = discoverRooms.filter(r =>
      !r.isUniversal && !joinedIds.has(r.id) && r.roomType !== 'project'
    );

    // Property Groups chip: the ONLY top-level path to a roomType 'project'
    // room. Project rooms stay out of the unfiltered discoverList above, and out
    // of My Groups' Builders/Area sections — one builder can have eighteen
    // properties, and listing them all alongside their company group showed the
    // same property twice. That decision is NOT reversed here; this chip is a
    // deliberate narrow exception layered on top of it, and it only ever applies
    // when the user has explicitly picked the chip.
    //
    // The bug this fixes: the chip used to admit a property room ONLY when
    // isOrphanedPropertyGroup() said so. A user who joined a project group from
    // the Project tab's map (Sai Dham Developers) could open it fine from the map
    // but then could not find it ANYWHERE in the Groups list — the orphan rule
    // correctly answered "not orphaned" for a verified owner with two published
    // projects, and the top-level exclusion above hid it from every other
    // section. A group you are a member of must be findable.
    //
    // So admission is now: a property-type room (company or property) that the
    // user has JOINED, **or** one that is ORPHANED. The orphan half is untouched,
    // so unjoined single-property groups and groups from builders without a
    // complete profile are still discoverable here — those stay the rooms a user
    // would otherwise never reach, because someone who never opens the builder's
    // group never sees them.
    //
    // Built from myRooms AND discoverRooms so a joined room and a joinable one
    // sit in the same list. De-duplication is the byId map, keyed on the
    // canonical id minted once in transformGroupRoom(), so a room that is both
    // joined and orphaned is drawn exactly once. The joined pass runs LAST on
    // purpose: its copy is the richer one — populated members plus unreadCount —
    // so it overwrites any discover copy of the same room.
    const propertyGroups = (() => {
      const byId = new Map<string, GroupRoom>();
      for (const r of discoverRooms) {
        if (r.isUniversal || joinedIds.has(r.id)) continue;
        if (isOrphanedPropertyGroup(r, publishedCountByOwner)) byId.set(r.id, r);
      }
      for (const r of listRooms) {
        if (!isPropertyRoomType(r)) continue;
        byId.set(r.id, r);
      }
      // Joined groups first, discoverable ones after.
      //
      // Both passes and the byId de-duplication above are deliberately unchanged
      // — the joined pass must still run LAST so its richer copy (populated
      // members, unreadCount) wins — but Map.set keeps an existing key's original
      // insertion position, so a room that was also in Discover kept its discover
      // slot and a purely-joined room was simply appended at the end. Either way
      // the groups the user is actually a member of sank to the bottom of a list
      // whose top rows they cannot even open without joining.
      //
      // Partitioning after the fact, rather than reordering the passes, is what
      // keeps admission identical: isOrphanedPropertyGroup() and
      // isOwnerProfileIncomplete() still decide WHICH rooms appear, this only
      // decides the order. Inside each half the server's lastActivity order is
      // preserved.
      const all = Array.from(byId.values());
      return [...all.filter(r => joinedIds.has(r.id)), ...all.filter(r => !joinedIds.has(r.id))];
    })();

    // ONE list for everything. Empty sections drop out, so a user with no area
    // groups simply never sees that heading.
    //
    // The chip narrows this; no chip (groupFilter === null) is byte-for-byte the
    // three sections this pane always showed.
    const sections = (
      groupFilter === 'mine'
        ? [
          { title: 'Builders', data: myBuilders, joined: true },
          { title: 'Area Groups', data: myAreas, joined: true },
        ]
        : groupFilter === 'discover'
          ? [{ title: 'Discover Groups', data: discoverList, joined: false }]
          : groupFilter === 'property'
            // One section, mixing joined and joinable rows. A section carries a
            // single `joined` flag for all its rows, which would have forced a
            // joined orphan to render a "Join" button it does not need — so this
            // section also hands renderGroupRow the joined-id set and the row
            // resolves its own state. `joined: false` only picks the heading's
            // globe icon, which is right for a discovery surface — it does NOT
            // decide any row, so a joined project room renders Open (tappable
            // row, time and unread badge) while an unjoined orphan next to it
            // still renders its Join Group button.
            ? [{ title: GROUP_FILTER_LABELS.property, data: propertyGroups, joined: false, joinedIds }]
            : [
              { title: 'Builders', data: myBuilders, joined: true },
              { title: 'Area Groups', data: myAreas, joined: true },
              { title: 'Discover Groups', data: discoverList, joined: false },
            ]
    ).filter(sec => sec.data.length > 0);

    const nothingToShow = sections.length === 0;

    // BUG-33: when the Property Groups chip is active but the publishedCountByOwner
    // map hasn't loaded yet, the list renders with no filter applied and shows
    // wrong content. Show a centred spinner instead until the map arrives.
    // Previously: the unfiltered list was shown immediately on first tap.
    const propertyCountsLoading = groupFilter === 'property' && publishedCountByOwner === null;

    // An active chip with no matches must explain ITSELF. The empty state used to
    // read "No groups yet" unconditionally, which under a chip was simply false —
    // the user may have plenty of groups and just none of this kind.
    const emptyLabel = search
      ? `No groups match "${search}"`
      : groupFilter === 'mine'
        ? 'No groups you have joined yet'
        : groupFilter === 'discover'
          ? 'No new groups to discover'
          : groupFilter === 'property'
            ? 'No property groups to show'
            : 'No groups yet';

    const emptyHint = search
      ? 'Try a different area or project name.'
      : groupFilter === 'mine'
        ? 'Join a group from Discover and it will show up here.'
        : groupFilter === 'discover'
          ? 'You have already joined every public group we can see.'
          : groupFilter === 'property'
            ? 'Property groups you have joined show up here, along with single-property groups and builders without a complete profile.'
            : 'Groups you join appear here, and public groups show up under Discover Groups.';

    // Equal-width slots: My Groups, Chats (in Discover's place), Property
    // Groups, each a transparent icon with a small label. The host's extra
    // My Post / Matching buttons that used to be appended here (filterRowExtra)
    // were removed per user request — three slots only. Single-select; tapping
    // the ACTIVE one clears it (there is no "All" chip, so the chip itself is
    // the way out). Previously a horizontal row of orange text pills.
    const groupFilterRow = (
      <View style={s.filterRowEven}>
        {GROUP_FILTERS.map(f => {
          // Discover's button is replaced by Chats (opens the 1-to-1 chat list).
          // Discover groups still appear in the list itself.
          if (f.key === 'discover') {
            if (!onChatsPress) return null;
            return (
              <Pressable
                key="chats"
                onPress={onChatsPress}
                style={({ pressed }) => [s.filterItem, pressed && { opacity: 0.6, transform: [{ scale: 0.94 }] }]}
                accessibilityRole="button"
                accessibilityLabel="Chats"
              >
                <View style={s.filterPill}>
                  <MessageCircle size={20} color={colors.brand} strokeWidth={2} />
                </View>
                <Text style={s.filterLabel} numberOfLines={1}>Chats</Text>
              </Pressable>
            );
          }
          const active = groupFilter === f.key;
          const Icon = f.key === 'mine' ? Users : Landmark;
          return (
            <Pressable
              key={f.key}
              onPress={() => setGroupFilter(active ? null : f.key)}
              style={({ pressed }) => [s.filterItem, pressed && { opacity: 0.6, transform: [{ scale: 0.94 }] }]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={active ? `${f.label} filter active, tap to clear` : `Filter by ${f.label}`}
            >
              <View style={[s.filterPill, active && s.filterPillActive]}>
                <Icon size={20} color={colors.brand} strokeWidth={active ? 2.8 : 2} />
              </View>
              <Text style={[s.filterLabel, active && s.filterLabelActive]} numberOfLines={1}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>
    );

    return (
      <>
      <View style={{ flex: 1, backgroundColor: 'transparent' }}>
        {/* Green theme: plain page. The warm orange PageBackdrop wave that used
            to sit behind the list was removed. */}
        {matchingSheet}
        {/* The header used to BE an always-visible search field next to a "New"
            (create group) button. Two reskin changes:
            1. The search field now only renders when the hub's search icon is on
               (showSearch) — the hub owns that control in its sub-row, so a
               permanent field here duplicated it.
            2. The "New" button render was REMOVED per decision 6b. The
               createGroup capability itself is intentionally left in place
               (handleCreate, the Create <Modal>, and the "Create a group" button
               in the empty state all still call setShowCreate(true)), so groups
               can still be created — just not from this header. */}
        <View style={[s.listHeaderWrap, showSearch && { marginTop: floatTop }]}>
          {/* "+" create group button — always visible in the header */}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12, paddingTop: showSearch ? 0 : 8 }}>
            <Pressable onPress={() => setShowCreate(true)} hitSlop={8} accessibilityLabel="Create group" style={{ padding: 6 }}>
              <Plus size={22} color={colors.brand} />
            </Pressable>
          </View>
          {showSearch && (
            <View style={s.listHeader}>
              <View style={s.searchInline}>
                <Search size={15} color={colors.muted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search groups…"
                  placeholderTextColor={colors.muted}
                  style={s.searchInput}
                  onSubmitEditing={() => loadRooms(search)}
                  returnKeyType="search"
                  autoFocus
                />
                {!!search && (
                  <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Clear search">
                    <X size={16} color={colors.muted2} />
                  </Pressable>
                )}
              </View>
            </View>
          )}

        </View>

        {/* While loading / empty there is no list to scroll, so the filter row
            sits on top; otherwise it is the list's header and scrolls away. */}
        {(loading || nothingToShow || propertyCountsLoading) && <View style={{ paddingTop: showSearch ? 0 : floatTop }}>{groupFilterRow}</View>}
        {loading ? <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} /> : (
          propertyCountsLoading ? (
            // BUG-33: Property Groups counts come from a lazy async fetch; before they
            // arrive the filter logic can't apply and the list shows the wrong rooms.
            // Show a spinner here so the first tap never shows unfiltered content.
            <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} />
          ) : roomsError ? (
            <View style={s.empty}>
              <Users size={28} color={colors.muted} />
              <Text style={s.emptyText}>Groups load nahi hue</Text>
              <Text style={s.emptyHint}>{roomsError}. Network check karke dobara try karein.</Text>
              <Pressable onPress={retryLoadRooms} style={s.joinBtn}>
                <Text style={s.joinBtnText}>Dobara try karein</Text>
              </Pressable>
            </View>
          ) : nothingToShow ? (
            <View style={s.empty}>
              <Users size={28} color={colors.muted} />
              <Text style={s.emptyText}>{emptyLabel}</Text>
              <Text style={s.emptyHint}>{emptyHint}</Text>
              {/* Also hidden while a chip is active: Create only ever makes an
                  AREA group, so offering it as the answer to "no property
                  groups" would be a non-sequitur. The chip row stays on screen,
                  so clearing the filter is the available next step. */}
              {!search && !groupFilter && (
                <Pressable onPress={() => setShowCreate(true)} style={s.joinBtn}>
                  <Text style={s.joinBtnText}>Create a group</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <SectionList
              sections={sections}
              keyExtractor={r => r.id}
              renderItem={renderGroupRow}
              renderSectionHeader={renderSectionHeader}
              ItemSeparatorComponent={RoomSeparator}
              // Filter buttons scroll up with the groups (not pinned).
              ListHeaderComponent={hideFilterRow ? undefined : groupFilterRow}
              // Not sticky under the floating header pill (they would pin behind
              // it); sticky as before when there is no floating header.
              stickySectionHeadersEnabled={!floatTop}
              contentContainerStyle={{ paddingTop: showSearch ? 0 : floatTop, paddingBottom: FLOAT_NAV_SPACE }}
              keyboardShouldPersistTaps="handled"
            />
          )
        )}

        {/* Create Group modal — outside the list View so it renders as a
            sibling and is not clipped by the flex container */}
      </View>
      <Modal visible={showCreate} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowCreate(false)}>
        <View style={{ flex: 1, backgroundColor: colors.cream }}>
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>Create Group</Text>
            <Pressable onPress={() => setShowCreate(false)}><X size={20} color={colors.ink} /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
            {[
              { k: 'name', lbl: 'Group Name *', ph: 'e.g. Baner Builders' },
              { k: 'city', lbl: 'City *', ph: 'e.g. Pune' },
              { k: 'location', lbl: 'Area / Location *', ph: 'e.g. Baner' },
            ].map(f => (
              <View key={f.k} style={{ gap: 4 }}>
                <Text style={s.fieldLabel}>{f.lbl}</Text>
                <TextInput value={(roomForm as any)[f.k]} onChangeText={v => setRoomForm(r => ({ ...r, [f.k]: v }))} placeholder={f.ph} placeholderTextColor={colors.muted} style={s.fieldInput} />
              </View>
            ))}
            <Pressable onPress={handleCreate} disabled={creating} style={[s.primaryBtn, creating && { opacity: 0.45 }]}>
              {creating ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryBtnText}>Create Group</Text>}
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
      </>
    );
  }

  // Create Group modal — rendered at component level (outside the !activeRoom
  // branch) so the openCreateGroupSignal effect can open it regardless of
  // whether a room is currently active. The signal effect closes any open room
  // first, but keeping the modal here avoids a race between closeRoom and the
  // !activeRoom gate.
  const createGroupModal = (
    <Modal visible={showCreate} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowCreate(false)}>
      <View style={{ flex: 1, backgroundColor: colors.cream }}>
        <View style={s.modalHeader}>
          <Text style={s.modalTitle}>Create Group</Text>
          <Pressable onPress={() => setShowCreate(false)}><X size={20} color={colors.ink} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          {[
            { k: 'name', lbl: 'Group Name *', ph: 'e.g. Baner Builders' },
            { k: 'city', lbl: 'City *', ph: 'e.g. Pune' },
            { k: 'location', lbl: 'Area / Location *', ph: 'e.g. Baner' },
          ].map(f => (
            <View key={f.k} style={{ gap: 4 }}>
              <Text style={s.fieldLabel}>{f.lbl}</Text>
              <TextInput value={(roomForm as any)[f.k]} onChangeText={v => setRoomForm(r => ({ ...r, [f.k]: v }))} placeholder={f.ph} placeholderTextColor={colors.muted} style={s.fieldInput} />
            </View>
          ))}
          <Pressable
            onPress={handleCreate}
            disabled={creating}
            style={[s.primaryBtn, creating && { opacity: 0.45 }]}
          >
            {creating ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryBtnText}>Create Group</Text>}
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );

  // ═══════════ THREAD (full-screen) ═══════════
  const proj = (activeRoom.project as any) || null;

  // Subtitle under the thread title. The universal room has no name of its own to
  // show, so it keeps the old wording; named groups lead with their membership
  // count followed by whatever identifies them (company, location, area).
  const threadSubtitle = (() => {
    if (activeRoom.isUniversal) {
      return newJoinCount > 0 ? `+${newJoinCount} new this week` : 'Universal group';
    }

    const memberText = `${activeRoom.members.length} member${activeRoom.members.length !== 1 ? 's' : ''}`;
    const joined = newJoinCount > 0 ? `+${newJoinCount} new` : '';

    // Builder rooms also report how much inventory the company has, reading e.g.
    // "1 member · 18 projects · Verified". No request: builderProjects is already
    // loaded for the strip below. Rendered only when non-empty, because the array
    // is [] while the portfolio is still loading and a "0 projects" that flips to
    // "18 projects" a moment later is worse than no segment at all.
    const projectText = activeRoom.roomType === 'builder' && builderProjects.length > 0
      ? `${builderProjects.length} project${builderProjects.length !== 1 ? 's' : ''}`
      : '';

    let context = '';
    if (activeRoom.roomType === 'builder') {
      // Was the word 'Verified' (replacing Agent/Builder). Verification is now a
      // blue tick drawn after the subtitle, so the role label always shows.
      context = activeRoom.builder?.role === 'agent' ? 'Agent' : 'Builder';
    } else if (activeRoom.roomType === 'project') {
      context = [proj?.location, proj?.city].filter(Boolean).join(', ') || 'Project group';
    } else {
      context = activeRoom.area?.location || activeRoom.area?.city || 'Group';
    }

    return [memberText, projectText, joined, context].filter(Boolean).join(' · ');
  })();
  // Share link / PDF / QR / Gallery all act on the linked project, so they are
  // only offered when the group actually has one (area groups do not). This is
  // also exactly the guard the drawer's Share Property Link / Share QR Code rows
  // need, which is why it survived the deletion of the dropdown that used to be
  // its only consumer.
  const hasProjectMedia = !!(proj?.slug || proj?.id || proj?._id);

  // ── Drawer asset accessors — ONE rule for every asset ──────────────────────
  //
  // `drawerProject` is the only source once it has loaded; `proj` (the room
  // projection) is read only while it is still null, so the drawer has something
  // to show on its first frame.
  //
  // Per-field `??` mixing would be WRONG, not just untidy: transformProject
  // returns `[]` for a missing gallery/videos and `null` for a missing brochure,
  // so `fresh ?? stale` would fall back to the stale room projection exactly when
  // fresh data says the asset was DELETED — rendering the row and handing a dead
  // URL to FileSystem.downloadAsync.
  //
  // The two sources are also shaped differently: `drawerProject` has been through
  // transformProject (flat `galleryImages` / `videos` / `units`, brochure renamed
  // to `brochureUrl`, and stored as an object rather than a string — hence
  // `oneUrl`), while `proj` is the raw room projection (`media.galleryImages` /
  // `media.videos` / `media.brochurePdf`). `dUnits` never reads `proj` at all,
  // because `units` is not in ROOM_PROJECT_FIELDS.
  const dSrc = drawerProject;
  const dGallery  = dSrc ? mediaUrls(dSrc.galleryImages) : mediaUrls(proj?.media?.galleryImages);
  const dVideos   = dSrc ? mediaUrls(dSrc.videos)        : mediaUrls(proj?.media?.videos);
  const dBrochure = dSrc ? oneUrl(dSrc.brochureUrl)      : oneUrl(proj?.media?.brochurePdf);
  // Single layout image for plot/land projects. Same oneUrl pattern as dBrochure.
  // drawerProject.layoutImage comes from transformProject (api.ts:1731) as either
  // a plain string or a {url} object — oneUrl handles both shapes.
  const dLayoutImage = dSrc ? oneUrl(dSrc.layoutImage) : oneUrl(proj?.media?.layoutImage);
  // Plots / lands: no flat units in the drawer, status comes from the layout map.
  const dUnits    = unitsForDisplay<ProjectUnit>(dSrc, dSrc?.units);

  /**
   * The drawer's Details rows, in the order the suppressed `📋` server dump used
   * them, so a user who knew that block finds the same facts in the same
   * sequence. Every row is omitted when its field is empty — the old sheet
   * printed '—' for missing values, which filled a sparse property with dashes.
   *
   * Built from drawerProject only: every field below is already FLAT on
   * transformProject's output, so there is no second fetch and no nested
   * `configuration` / `pricing` reads.
   *
   * Deliberately NOT carried over from the dump: name / location / starting price
   * (they are in the header right above), the photo count (it is on the Share
   * Gallery row), brochure presence (implied by the brochure rows existing at
   * all), layout-plan presence (the drawer has no layout viewer — the web
   * dashboard owns the layout editor, so advertising it here would dead-end), and
   * the map URL (that is the Open in Map row).
   *
   * The dump's land-vs-flat `isLand` switch is backend-only
   * (propertyTypeNormalizer has no client equivalent), so `carpetAreaRange ||
   * plotSizeRange` with an adaptive label is the client-side approximation —
   * the same thing handlePreviewMatch already does.
   */
  const dDetails: Array<{ label: string; value: string }> = (() => {
    const p = drawerProject;
    if (!p) return [];
    const out: Array<{ label: string; value: string }> = [];
    const push = (label: string, value?: string | null) => { if (value) out.push({ label, value }); };
    // Enum slugs ('ready-to-move', 'construction_linked') printed verbatim put
    // storage values in front of the user — same normalisation the detail sheet
    // already applies.
    const words = (v?: string) => (v ? String(v).replace(/[-_]/g, ' ') : '');

    push('Type', [p.category, p.propertyType || p.type].filter(Boolean).join(' · '));
    const drawerPlot = isPlotData(p);
    if (!drawerPlot) push('Configuration', (p.bhkOptions || []).filter(Boolean).join(', '));
    else for (const [l, v] of plotRows(p)) push(l, v);
    // Previous behaviour: `if (p.carpetAreaRange)` was true for a literal
    // "undefined" string, so the drawer's Area row showed "undefined". cleanAreaText
    // collapses those placeholders to '' — when carpet area is really empty we fall
    // through to plot size, also sanitised, and push() drops it if that is empty too.
    const carpet = drawerPlot ? '' : cleanAreaText(p.carpetAreaRange);
    if (carpet) push('Area', carpet);
    else if (!drawerPlot || !plotRows(p).some(([l]) => l === 'Plot Size')) push('Plot Size', cleanAreaText(p.plotSizeRange));
    push('Price Range', p.totalPriceRange);
    push('Rate', p.pricePerSqFt ? `${fmtPrice(p.pricePerSqFt)}/sq.ft` : '');
    push('Possession', words(p.projectStatus));
    if (!drawerPlot) push('Floors', p.floorRange);
    push('Facing', (p.facingOptions || []).filter(Boolean).join(', '));
    if (p.gatedCommunity === true) push('Gated Community', 'Yes');
    if (p.bankLoanAvailable === true) push('Bank Loan', 'Available');
    push('Payment Plan', words(p.paymentPlan));
    push('Maintenance', p.maintenanceCharges);
    push('RERA', p.reraNumber || (p.reraApproved ? 'RERA Approved' : ''));
    push('Amenities', (p.amenities || []).slice(0, 8).join(', '));
    return out;
  })();

  // Map target for the drawer's Open in Map row. Number.isFinite, not a
  // truthiness test: latitude 0 is a real coordinate, and `lat && lng` would
  // reject it while also accepting NaN-free-but-undefined pairs as a URL of
  // 'undefined,undefined'.
  const dMapUrl = (() => {
    if (proj?.googleMapLink) return String(proj.googleMapLink);
    const lat = Number(proj?.latitude);
    const lng = Number(proj?.longitude);
    return Number.isFinite(lat) && Number.isFinite(lng)
      ? `https://www.google.com/maps?q=${lat},${lng}`
      : '';
  })();

  // ── Collapsible property info header (project rooms only) ──────────────────
  //
  // WHY this surface exists when the details drawer already shows the same
  // facts: the drawer answers "what is this property" only after a tap and a
  // modal; the header answers it inside the chat itself, immediately, and the
  // collapse chevron hands the vertical space back to the conversation. The
  // drawer (building icon) stays exactly as it was — it remains the fuller
  // surface with the details table and the unit grid, so nothing the user had
  // was removed, only made reachable one tap earlier.
  //
  // Rendered via the message FlatList's ListHeaderComponent on purpose: it
  // rides the list that already exists (no second scroll container wedged above
  // the messages), and it scrolls away naturally as the conversation is read —
  // the "collapsible" behaviour without any Animated/LayoutAnimation machinery,
  // which this file has none of. Builder rooms and regular chats render nothing
  // here: their threads are byte-for-byte what they were, and the builder strip
  // below keeps its own layout. aiActive suppresses the header because the AI
  // overlay covers the message area of the very same list container.
  const propertyHeaderActiveInThread = activeRoom.roomType === 'project' && !aiActive;
  // Same single-source rule as the drawer accessors above: drawerProject once
  // loaded, the room projection only until then. Per-field `??` mixing is wrong
  // for the same reason documented at dGallery — a deleted asset would fall
  // back to the stale room projection exactly when fresh data says it is gone.
  const phCover = oneUrl(drawerProject ? drawerProject.coverImage : proj?.media?.coverImage);
  const phHasPrice = !!(drawerProject?.startingPrice ?? proj?.pricing?.startingPrice);
  const phStatus = String(drawerProject?.projectStatus || proj?.projectStatus || '').replace(/[-_]/g, ' ');
  const phName = drawerProject?.name || proj?.projectName || activeRoom.name;
  const propertyHeaderNode = propertyHeaderActiveInThread ? (
    propertyHeaderCollapsed ? (
      // Collapsed: one compact strip — cover thumb, name, price, expand chevron.
      // Deliberately ~64px so the thread keeps essentially all of its height.
      <View style={ph.collapsedRow}>
        {phCover ? (
          <Image source={{ uri: phCover }} style={ph.collapsedThumb} resizeMode="cover" />
        ) : (
          <View style={ph.collapsedThumbBox}><Building2 size={18} color={colors.brand} /></View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={ph.collapsedName} numberOfLines={1}>{phName}</Text>
          {phHasPrice && <Text style={ph.collapsedPrice}>{fmtPrice(drawerProject?.startingPrice ?? proj?.pricing?.startingPrice ?? 0)}+</Text>}
        </View>
        <Pressable
          onPress={() => setPropertyHeaderCollapsed(false)}
          style={ph.collapseBtn}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Expand property info"
        >
          <Text style={ph.collapseText}>↓</Text>
        </Pressable>
      </View>
    ) : (
      // Expanded: gallery row → basic info row → the five action pills → the
      // collapse chevron. The pills are the drawer's pills verbatim (same
      // handlers, same pd.drawerActionBtn styles) so the two surfaces can never
      // drift apart in behaviour or looks.
      <View style={ph.header}>
        {/* The photo gallery row that used to sit here was removed on request:
            the project group header no longer shows images. The photos stay
            reachable from the Share & Open list ("Share Gallery"). */}
        <View style={ph.infoRow}>
          {!![proj?.location, proj?.city].filter(Boolean).length && (
            <Text style={ph.infoText} numberOfLines={1}>
              📍 {[proj?.location, proj?.city].filter(Boolean).join(', ')}
            </Text>
          )}
          {phHasPrice && (
            <Text style={ph.price}>
              {fmtPrice(drawerProject?.startingPrice ?? proj?.pricing?.startingPrice ?? 0)}+
            </Text>
          )}
          {!!phStatus && (
            <View style={ph.badge}><Text style={ph.badgeText}>{phStatus}</Text></View>
          )}
        </View>
        {/* Action pills (Quotation, Share, QR, Map, Brochure) removed — these
            actions are now available in the SHARE & OPEN list below. */}

        {/* The Videos row was removed on request (same as the gallery above).
            Videos stay reachable from the Share & Open list ("Share Videos"). */}

        {/* Section 2 — Plot Layout (only if plot/land project) */}
        {(isPlotData(drawerProject) || isPlotLike(proj)) && (
          <View style={ph.sectionBlock}>
            <Text style={ph.sectionLabel}>PLOT LAYOUT</Text>
            {dLayoutImage ? (
              <Pressable onPress={() => Linking.openURL(dLayoutImage!)}>
                <Image source={{uri: dLayoutImage}} style={ph.layoutImage} resizeMode="contain" />
              </Pressable>
            ) : (
              <Text style={ph.sectionNote}>Layout Coming Soon</Text>
            )}
          </View>
        )}

        {/* Section 3 — Unit Grid (only if flat/apartment project) */}
        {!(isPlotData(drawerProject) || isPlotLike(proj)) && (
          <View style={ph.sectionBlock}>
            {dUnits.length > 0 ? (
              <UnitGrid
                units={dUnits}
                canEdit={false}
                onChangeStatus={async () => {}}
                busyUnitId={null}
              />
            ) : (
              <Text style={ph.sectionNote}>Unit Grid Coming Soon</Text>
            )}
          </View>
        )}

        {/* Section 4 — Share & Open list */}
        <View style={ph.sectionBlock}>
          <Text style={ph.sectionLabel}>SHARE &amp; OPEN</Text>

          {/* Quotation — always show */}
          <Pressable
            style={pd.drawerActionRow}
            onPress={() => router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: drawerProject?.id ?? proj?.id } })}
          >
            <Text style={pd.drawerActionLabel}>Quotation</Text>
            <Text style={ph.rowChevron}>›</Text>
          </Pressable>

          {/* Share PDF — only if brochure exists */}
          {!!dBrochure && (
            <Pressable style={pd.drawerActionRow} onPress={() => handleDownloadPdf(dBrochure)}>
              <Text style={pd.drawerActionLabel}>Share PDF</Text>
              <Text style={ph.rowChevron}>›</Text>
            </Pressable>
          )}

          {/* Share Gallery — only if gallery has items */}
          {dGallery.length > 0 && (
            <Pressable style={pd.drawerActionRow} onPress={handleDownloadGallery}>
              <Text style={pd.drawerActionLabel}>Share Gallery</Text>
              <Text style={ph.rowChevron}>›</Text>
            </Pressable>
          )}

          {/* Share Videos — only if videos exist */}
          {dVideos.length > 0 && (
            <Pressable style={pd.drawerActionRow} onPress={() => handleShareVideos(dVideos)}>
              <Text style={pd.drawerActionLabel}>Share Videos</Text>
              <Text style={ph.rowChevron}>›</Text>
            </Pressable>
          )}

          {/* Share Property Link — always show */}
          <Pressable style={pd.drawerActionRow} onPress={handleShareLink}>
            <Text style={pd.drawerActionLabel}>Share Property Link</Text>
            <Text style={ph.rowChevron}>›</Text>
          </Pressable>

          {/* QR Code — always show */}
          <Pressable style={pd.drawerActionRow} onPress={() => setDetailDrawerQrVisible(true)}>
            <Text style={pd.drawerActionLabel}>QR Code</Text>
            <Text style={ph.rowChevron}>›</Text>
          </Pressable>

          {/* Open in Map — only if map URL is available */}
          {!!dMapUrl && (
            <Pressable style={pd.drawerActionRow} onPress={() => Linking.openURL(dMapUrl).catch(() => toast.show('Could not open map', 'error'))}>
              <Text style={pd.drawerActionLabel}>Open in Map</Text>
              <Text style={ph.rowChevron}>›</Text>
            </Pressable>
          )}
        </View>

        <Pressable
          onPress={() => setPropertyHeaderCollapsed(true)}
          style={ph.collapseBtn}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Collapse property info"
        >
          <Text style={ph.collapseText}>↑</Text>
        </Pressable>
      </View>
    )
  ) : null;

  // A "does this property have any action at all" constant used to live here,
  // driving a "No shareable files for this property yet." fallback at the bottom
  // of the Actions drawer. Both are DELETED, because the state they described
  // cannot exist: the constant ORed in `hasProjectMedia`, which is
  // `!!(proj?.slug || proj?.id || proj?._id)` and therefore true in every
  // project room, so the fallback could never render. (The identifiers are not
  // spelled out on purpose — the feature's verification greps for them and must
  // come back empty.) The slimmed Actions drawer makes that structural rather than
  // accidental — a project room always has at least the Share Property Link and
  // Share QR Code rows. Contriving a guard for an impossible state would only
  // have added a second thing to keep in sync.
  // Group info exists for every real group. Area rooms are included because
  // Exit Group moved into this sheet — leaving them out would strand area members
  // with no way to leave, since their 3-dot no longer carries it.
  const canOpenGroupInfo = !activeRoom.isUniversal;
  const infoMembers = activeRoom.members || [];
  const infoAdmins = infoMembers.filter(m => m.role === 'admin');
  // The group-info avatar, built once and placed into whichever wrapper the
  // caller's permission selects below. It used to be two verbatim ~20-line
  // copies of the same image/emoji block, one inside the admin Pressable and one
  // inside the non-admin View, which meant any fix to the avatar's failure
  // behaviour had to land twice — and the first time round it landed in neither.
  // The branches now differ ONLY in the wrapper element, which is the only thing
  // the permission actually changes.
  const groupInfoAvatar = <RoomAvatar room={activeRoom} cache={avatarCache} size={30} imageSize={70} />;

  // Header / back visibility. Both props describe the AI Leads pane's chrome for
  // its OWN room; neither was ever meant to apply to a second room opened inside
  // that pane, which is what Join Group on a match row now does. So the
  // suppression is narrowed to the AI room and every other room keeps a real
  // header with a working back control (see handleThreadBack for where it goes).
  const showThreadHeader = !headerless || !isAiRoom;
  const showThreadBack = !hideThreadBack || (!isAiRoom && !!aiRoom);

  // Membership resolution for the shared viewProperty detail sheet's group row.
  // `shareProjectId` is the gate on purpose: it is set only on the real-project
  // path, so a lead-only or match-only sheet resolves to '' here and the row is
  // ABSENT rather than present-and-broken. That is the same signal the sheet's
  // Share button already uses, so the two can never disagree about whether this
  // sheet is backed by a project.
  const vpPid = viewProperty?.shareProjectId ? String(viewProperty.shareProjectId) : '';
  const vpRoom = vpPid ? roomByProjectId.get(vpPid) : undefined;
  // True when the sheet's project IS the room the user is reading right now.
  // Reachable: the unit_update expanded-row tap inside a project room opens this
  // sheet for that room's own project, so membership resolves to the active room
  // and the row read "View Group". Previous behaviour: tapping it dismissed the
  // sheet and called openRoom() on the current room, which clears `messages`,
  // re-joins the socket and refetches the thread — the user watched the
  // conversation they were already in blank out and reload, to arrive nowhere.
  // The row is SUPPRESSED rather than relabelled to a plain dismiss: a row whose
  // only effect is closing the sheet is indistinguishable from the X and the
  // backdrop, so it would be a third no-op control instead of an answer.
  const vpRoomIsActive = !!vpRoom && !!activeRoom?.id && vpRoom.id === activeRoom.id;
  // A `vpGroupBusy` flag used to be derived here (openingGroupId for the open,
  // joiningId for the join) to disable the row and swap its icon for a spinner.
  // Both halves were unreachable for the same reason: the row closes the sheet
  // before starting either action, so there is no row left to disable. See the
  // deleted openingGroupId note above.

  return (
    <>
    {/* Android keyboard fix: this root used to be a KeyboardAvoidingView with
        behavior undefined on Android, i.e. a no-op that relied on
        windowSoftInputMode=adjustResize. With targetSdk 36, Android 15+
        edge-to-edge enforcement stops the system resizing the window, so the
        keyboard covered the composer and the typed text. Android now pads by the
        measured keyboard overlap (0 when the OS did resize); iOS keeps
        KeyboardAvoidingView 'padding'. */}
    <KeyboardWrapper
      ref={kbOverlap.ref}
      onLayout={kbOverlap.onLayout}
      style={{ flex: 1, paddingTop: topInset + (feedOnly ? 0 : floatTop), paddingBottom: (feedOnly && showComposer ? floatBottom : 0) + (Platform.OS === 'ios' ? 0 : kbOverlap.overlap) }}
      {...(Platform.OS === 'ios' ? { behavior: 'padding' as const } : {})}
    >
      {/* Thread header — hidden in headerless mode ONLY for the AI room, where the
          AI Leads hub supplies the single Groups · Chats · My Post · Matching tab
          row instead (it used to supply only Groups · Chats).

          `!headerless` alone was wrong once the AI pane could open a second room.
          Join Group on a match row opens that property's thread in this pane, and
          with the header suppressed it arrived with NO title and NO back control —
          the user saw a nameless thread with the hub's AI chrome on top and read
          it as "the sheet closed and nothing happened". A room the hub does not
          name has to name itself, so any non-AI room gets the real header back.

          The two other callers are unaffected: the Groups pane passes neither
          prop (header and back exactly as before), and PropertyMap's modal passes
          hideThreadBack with headerless false and no autoOpenUniversal — so
          aiRoom is null there, showThreadBack stays false, and the modal keeps
          owning the only back control. */}
      {showThreadHeader && (
      <View style={s.threadHeader}>
        {showThreadBack && (
          <Pressable onPress={handleThreadBack} style={{ padding: 4 }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back"><ChevronLeft size={22} color={colors.ink} /></Pressable>
        )}
        {/* Avatar + title are one tap target that opens group info, the way
            WhatsApp does it. They used to be inert Views, so there was no way to
            see members, admins or shared media at all. The back chevron and the
            3-dots stay OUTSIDE this Pressable so they keep their own taps.
            The universal room is deliberately NOT pressable: it has no owner, no
            Exit (canLeave === false), a member list that grows with every signup,
            and member numbers that must never be shown there. */}
        <Pressable
          onPress={canOpenGroupInfo ? () => openGroupInfo() : undefined}
          disabled={!canOpenGroupInfo}
          style={s.threadIdentity}
          accessibilityRole="button"
          accessibilityLabel="Group info"
        >
          {/* Universal room gets the globe symbol (matches the room list) so this
              header reads as "the shared room", not a repeat of the tab name. */}
          {/* Rendered by the SHARED RoomAvatar, like the list row and the
              group-info sheet. This used to read two component-level states
              (customProfileIcon / customProfileImage) that the room list had no
              access to, so a freshly picked picture appeared here and in the
              info sheet while the list row beside it kept the default icon.

              The first pass at that fix routed this site through the shared
              RESOLVER but kept its own hand-rolled <Image>, which had no
              onError and never tried the cached localUri — so once `value`
              became a remote R2 URL instead of a file:// path, an offline open
              showed a blank 38×38 circle here while the list row behind it
              showed the local copy. The whole component is shared now, so the
              remote → localUri → room-type emoji walk is too.

              Pixel values and s.threadAvatar are unchanged: imageSize={38} is
              the diameter this site always used, and size={15} the emoji's. */}
          <View style={[s.threadAvatar, activeRoom.isUniversal && { backgroundColor: colors.brand }]}>
            <RoomAvatar room={activeRoom} cache={avatarCache} size={15} imageSize={38} />
          </View>
          {/* The universal room keeps membership stats as its title — the tab above
              already names it, so repeating "AI Lead Matching" here said nothing.
              Every other group is a NAMED thing (a company, a property, an area),
              so the name leads and the membership count moves to the subtitle. */}
          <View style={{ flex: 1 }}>
            <Text style={s.threadTitle} numberOfLines={1}>
              {activeRoom.isUniversal
                ? `${activeRoom.members.length} members`
                : roomDisplayName(activeRoom)}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[s.threadSub, { flexShrink: 1 }]} numberOfLines={1}>
                {threadSubtitle}
              </Text>
              {activeRoom.roomType === 'builder' && !!activeRoom.builder?.isVerified && (
                <BadgeCheck size={14} color={colors.verifiedBlue} />
              )}
            </View>
          </View>
        </Pressable>

        {/* AI 3-dot menu in the header (only visible when AI mode is active) */}
        {aiAllowed && aiActive && (
          <View style={s.headerAiRow}>
            <Pressable onPress={() => setShowAiMenu(v => !v)} style={s.headerAiDots}>
              <MoreVertical size={18} color={colors.ink} />
            </Pressable>
          </View>
        )}

        {/* Project rooms get TWO header controls: this building icon opens the
            Property Details drawer, the ⋮ beside it opens the Actions drawer.

            Why details needs its own first-class control. It used to live inside
            the ⋮ drawer, and that is precisely what the user objected to — the
            property's own details sitting behind a 3-dot "menu" affordance, so
            they read as an incidental menu item rather than as the property. The
            obvious alternative, the header title/avatar tap, is already taken:
            it opens GROUP INFO (setShowGroupInfo(true) above), which is the
            WhatsApp behaviour members expect, and hijacking it would trade one
            buried surface for another. Hence a dedicated icon.

            One door only: there is deliberately NO "Full Details" row inside the
            Actions drawer. Two entry points to the same sheet is how the old
            "View Full Details" row turned the drawer into a doorway into a
            second property surface. */}
        {activeRoom.roomType === 'project' && (
          <Pressable
            onPress={() => setPropertyDetailsVisible(true)}
            style={s.headerAiDots}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Property details"
          >
            <Building2 size={22} color="#4A5873" />
          </Pressable>
        )}

        {/* The entry point to the property ACTIONS drawer, for every project
            room. Previous behaviour: this ⋮ rendered only as a fallback for when
            `proj` was undefined, because when `proj` existed the real ⋮ sat in
            the blue banner below. Why that was wrong: the banner is gone (user
            requirement), so in the common case — a project room whose project IS
            populated — there was no ⋮ at all and the property details were
            unreachable. It is now unconditional for roomType 'project'. */}
        {activeRoom.roomType === 'project' && (
          <Pressable 
            onPress={() => setPropertyDrawerVisible(true)} 
            style={s.headerAiDots} 
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Property actions"
          >
            <MoreVertical size={22} color={colors.brand} />
          </Pressable>
        )}

        {/* Builder (company) room ⋮ — back, because it now has content: the two
            group card actions (decision 1c). It was removed earlier because the
            only items left for a builder room would have opened an empty sheet
            (see the note below). Project rooms get the same two items inside
            the Actions drawer that their ⋮ above opens, not a second ⋮.
            Area rooms also get a ⋮ now, to surface the Upload Properties option
            added below — previously area rooms had no three-dot at all. */}
        {(activeRoom.roomType === 'builder' || activeRoom.roomType === 'area') && !isAiRoom && (
          <Pressable
            onPress={() => setShowGroupMenu(v => !v)}
            style={s.headerAiDots}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Group actions"
          >
            <MoreVertical size={22} color={colors.brand} />
          </Pressable>
        )}

        {/* The temporary orange "📸 Test" button that opened the profile-picture
            sheet from here has been removed. It was debug scaffolding from when
            the save path was broken; the real entry point is the WhatsApp-style
            avatar tap inside the group-info sheet, reached by tapping this
            header. */}

        {/* (History, kept for context; a builder-room ⋮ is now back above with
            the visiting-card / quotation actions.)
            There is deliberately no group 3-dot in the thread header any more.
            It used to carry Exit / Delete Group for builder and area rooms; those
            moved into the group-info sheet, and the only items left (Share link /
            PDF / QR / Gallery) all act on a linked project, which builder and area
            rooms do not have — so the button could only ever open an empty sheet.
            For project rooms those items moved into the property drawer, which the
            ⋮ above opens. (That sentence used to point at "the dots on the blue
            banner below, which drive the same showRoomMenu state" — both the
            banner and that state are gone.) */}

        {/* AI 3-dot dropdown (End Chat / Exit Chat) */}
        {aiActive && showAiMenu && (
          <>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowAiMenu(false)} />
            <View style={s.menu}>
              <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); setShowDisappear(true); }}>
                <Clock size={15} color={colors.muted2} />
                <Text style={s.menuText}>Disappearing messages</Text>
                <Text style={{ fontSize: 10, fontWeight: '700', color: colors.brand }}>{disappearLabel(disappearMs)}</Text>
              </Pressable>
              <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); aiEndChat(); }}>
                <X size={15} color={colors.muted2} /><Text style={s.menuText}>End Chat</Text>
              </Pressable>
              <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); aiExitChat(); }}>
                <LogOut size={15} color={colors.muted2} /><Text style={s.menuText}>Exit Chat</Text>
              </Pressable>
            </View>
          </>
        )}

        {/* Builder/area room ⋮ dropdown — same pattern as the AI menu above. */}
        {showGroupMenu && (activeRoom.roomType === 'builder' || activeRoom.roomType === 'area') && !isAiRoom && (
          <>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowGroupMenu(false)} />
            <View style={s.menu}>
              {cardActionsAllowed && (
                <>
                  <Pressable style={s.menuItem} onPress={openCardSend} accessibilityRole="button">
                    <IdCard size={15} color={colors.brand} /><Text style={s.menuText}>Visiting Card bhejo</Text>
                  </Pressable>
                  <Pressable style={s.menuItem} onPress={openQuotationForRoom} accessibilityRole="button">
                    <FileText size={15} color={colors.brand} /><Text style={s.menuText}>Quotation banao</Text>
                  </Pressable>
                </>
              )}
              {/* Previously only builders could upload properties and have them appear in groups;
                  now all roles can upload properties from within any group via the standard
                  property upload form. The backend auto-creates the property's group on upload. */}
              {/* Passes this group's id so add-project posts the published
                  property back into THIS group (area/builder only; project
                  groups refuse property cards). It used to push with no
                  params, so the upload never appeared here. */}
              <Pressable style={s.menuItem} onPress={() => { setShowGroupMenu(false); onBeforeNavigate?.(); router.push({ pathname: '/(dashboard)/add-project', params: { fromRoomId: activeRoom.id } } as any); }} accessibilityRole="button">
                <Plus size={15} color={colors.brand} /><Text style={s.menuText}>Upload Properties</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
      )}

      {/* Headerless mode: AI 3-dot row below the hub's tab row.
          This row used to also carry the "My Post" and "Matching" pills (filled
          green / orange-bordered). They now live at the right-hand end of the
          hub's single sub-row, alongside the Groups · Chats tabs and keeping this
          exact pill styling, because the user asked for all four controls on one
          line — keeping them here as well would have shown each action twice.
          aiPost / aiMatching are untouched; the hub calls them through
          onActionsReady. Only the 3-dot menu stays, because its dropdown
          is anchored inside this component, so the row is now rendered only when
          AI mode is actually active (it was `headerless && aiAllowed` before,
          which kept an empty bar on screen once the pills were gone).
          Known consequence: the whole ~42px bar now mounts/unmounts with AI mode
          and shifts the thread down/up, where before the bar was stable and only
          the 3-dot inside it toggled. Accepted over painting an empty white strip.
          `aiAllowed` is kept for readability even though aiActive = aiMode &&
          aiAllowed already implies it. */}
      {headerless && aiAllowed && aiActive && (
        <View style={s.aiActionBar}>
          <Pressable onPress={() => setShowAiMenu(v => !v)} style={s.headerAiDots}>
            <MoreVertical size={18} color={colors.ink} />
          </Pressable>
        </View>
      )}

      {/* AI 3-dot menu (Disappearing / End / Exit) appears when AI is active */}
      {headerless && aiAllowed && aiActive && showAiMenu && (
        <>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowAiMenu(false)} />
          <View style={s.menu}>
            <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); setShowDisappear(true); }}>
              <Clock size={15} color={colors.muted2} />
              <Text style={s.menuText}>Disappearing messages</Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: colors.brand }}>{disappearLabel(disappearMs)}</Text>
            </Pressable>
            <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); aiEndChat(); }}>
              <X size={15} color={colors.muted2} /><Text style={s.menuText}>End Chat</Text>
            </Pressable>
            <Pressable style={s.menuItem} onPress={() => { setShowAiMenu(false); aiExitChat(); }}>
              <LogOut size={15} color={colors.muted2} /><Text style={s.menuText}>Exit Chat</Text>
            </Pressable>
          </View>
        </>
      )}

      {/* Blue banner removed — user requirement: property details moved to drawer.
          Previous behavior: showed property cover, name, location, price, BHK, area,
          type, status, loan, RERA in a prominent blue banner below the thread header,
          with a three-dot menu button for group actions.
          Why it was wrong: took up significant vertical space, duplicated information
          that is now organized in the property drawer, and the layout felt cluttered.
          The drawer is more scalable and groups all property actions in one place. */}

      {/* ── Company group: that builder's properties ──
          A company group's purpose is to show what the builder has, so their
          published properties sit above the conversation. Details answers "what
          is this"; Open Group goes to that property's own discussion, which is
          how property groups stay reachable now that the list is by company. ── */}
      {activeRoom.roomType === 'builder' && (
        <View style={bp.strip}>
          <View style={bp.stripHead}>
            <Building2 size={12} color={colors.brand} />
            <Text style={bp.stripTitle}>Properties</Text>
            {builderProjects.length > 0 && (
              <Text style={bp.stripCount}>{builderProjects.length}</Text>
            )}
          </View>

          {loadingBuilderProjects ? (
            <ActivityIndicator color={colors.brand} style={{ paddingVertical: 12 }} />
          ) : builderProjects.length === 0 ? (
            <Text style={bp.stripEmpty}>No published properties yet.</Text>
          ) : (
            <ScrollView
              ref={builderScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={bp.stripRow}
              // These two feed the auto-scroll effect's start condition. They are
              // the only signal that can report "the ScrollView exists and has a
              // size" through state — the old effect tested builderScrollRef,
              // which can never trigger a re-run (see the effect's comment).
              onLayout={e => {
                const w = e.nativeEvent.layout.width;
                setStripMetrics(m => (m.viewport === w ? m : { ...m, viewport: w }));
              }}
              onContentSizeChange={w => {
                setStripMetrics(m => (m.content === w ? m : { ...m, content: w }));
              }}
              onTouchStart={pauseAutoScroll}
              onTouchEnd={scheduleResume}
              onScrollBeginDrag={pauseAutoScroll}
              onScrollEndDrag={scheduleResume}
              // Keep the timer's idea of "where we are" in sync with a manual
              // swipe. Without this the first auto-tick after a swipe yanked the
              // strip back to whatever index the timer last set.
              onMomentumScrollEnd={e => {
                const stride = cardStride(stripMetrics.content, builderProjects.length);
                const maxOffset = Math.max(0, stripMetrics.content - stripMetrics.viewport);
                const x = e.nativeEvent.contentOffset.x;
                // At the very end the offset is a CLAMPED one (maxOffset is not a
                // whole number of strides), so rounding it would report an index
                // one short of the end and the next tick would re-request the same
                // position — a dead beat before the loop. Snap to the first index
                // that the tick's own clamp maps onto maxOffset instead, so the
                // next tick wraps home.
                currentCardIndex.current = x >= maxOffset - 1 && maxOffset > 0
                  ? Math.ceil(maxOffset / stride)
                  : Math.max(0, Math.round(x / stride));
              }}
            >
              {/* Details now goes through handlePropertyViewDetails, the SAME path
                  the inventory cards use. It used to call a local compact handler
                  that built a four-field `compact: true` sheet — and because the
                  media block is gated on !compact, the gallery, videos, brochure
                  and layout of a builder's own property never rendered.
                  handleBuilderCardDetails is the wrapper that adds the pending flag
                  and the card-data fallback that path needs. */}
              {builderProjects.map(project => (
                <BuilderPropertyCard
                  key={project.id}
                  project={project}
                  opening={joiningId === project.id}
                  sharing={sharingId === project.id}
                  loadingDetails={detailsId === project.id}
                  onDetails={handleBuilderCardDetails}
                  onOpenGroup={handleOpenProjectGroup}
                  onShare={(p) => handleShareProject(p.id)}
                  onShareOpen={handleShareOpenTap}
                />
              ))}
            </ScrollView>
          )}
        </View>
      )}

      {/* The project-room dropdown that used to live here is GONE.
          Previous behaviour: a `showRoomMenu` floating menu (View Property
          Details / Share link / Download PDF / QR / Gallery) anchored at
          `top: proj ? 150 : 52` — i.e. under the blue banner's ⋮.
          Why it was wrong: the banner was removed, and with it the only caller
          that ever set `showRoomMenu` to true. Every surviving reference in this
          file was `setShowRoomMenu(false)`, so the menu was UNREACHABLE dead
          code — it could not open, yet it still carried a second
          handlePropertyViewDetails call site and a second handleDownloadPdf one,
          which both had to be reasoned about on every change to those handlers.
          All of its items now live in the property drawer, opened by the ⋮ in
          the thread header. The AI dropdowns are a different state
          (`showAiMenu`) and are untouched. */}

      {/* Messages — the group chat is ALWAYS the base view. */}
      {loadingMsgs ? <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} /> : (
        <View style={{ flex: 1 }}>
          {/* One static doodle wallpaper behind the universal-room list. The list
              has no background of its own, so it shows through. The AI overlay
              (aiOverlay, opaque cream) sits above and simply covers it. */}
          {chatMode && <ChatWallpaper />}
          <FlatList
            ref={flatRef}
            data={(threadRows || threadMessages) as (GroupMessage | ThreadRow)[]}
            keyExtractor={(m: GroupMessage | ThreadRow) => ('kind' in m ? m.key : m.id)}
            // Windowing props for the long universal-room thread (chat mode only,
            // so other rooms keep FlatList's defaults).
            {...(chatMode ? { initialNumToRender: 15, windowSize: 9, maxToRenderPerBatch: 10 } : {})}
            contentContainerStyle={{ paddingHorizontal: 12, paddingTop: feedOnly ? Math.max(floatTop - 6, 0) : 4, paddingBottom: feedOnly && !showComposer ? FLOAT_NAV_SPACE : 12, gap: chatMode ? 0 : (feedOnly ? 8 : 12) }}
            // Lead Match feed: the banner scrolls with the cards (not sticky), inside
            // the same 12px list padding so both are exactly the same width.
            // Property rooms instead get the collapsible property info header —
            // same slot, so it sits above every message and scrolls with the
            // thread. Every other room keeps `undefined` (no header component),
            // exactly the previous render.
            ListHeaderComponent={
              feedOnly && feedHeader
                ? <View style={{ alignSelf: 'stretch' }}>{feedHeader}</View>
                : propertyHeaderNode || undefined
            }
            // Scroll to the bottom only on the FIRST content settle after a room
            // opens. Previous behaviour: this scrolled on every content-size
            // change, so each background `messages` update (socket delivery,
            // reconnect merge) snapped the hidden list to the end while the AI
            // Assist overlay sat on top — an off-screen scroll that fed the
            // open-time flicker. Genuine new/sent messages still scroll via
            // appendMessage / openRoom, so nothing stops pinning to the bottom.
            onContentSizeChange={() => {
              if (didInitialScrollRef.current) return;
              didInitialScrollRef.current = true;
              // The old Lead Match feed started at the top (banner + newest card).
              // The universal-room chat is oldest-first, so it starts at the bottom.
              if (feedOnly && !chatMode) return;
              // A property room starts at the top too — its property header is
              // the list header, and a scrollToEnd here would hide it on open.
              if (propertyHeaderActiveInThread) return;
              flatRef.current?.scrollToEnd({ animated: false });
            }}
            onScrollToIndexFailed={(info) => {
              // Avoid computing a negative offset when the message was deleted
              // between detail-sheet open and close (findIndex returns -1).
              if (info.index >= 0 && flatRef.current) {
                flatRef.current.scrollToOffset({
                  offset: info.averageItemLength * info.index,
                  animated: true,
                });
              }
            }}
            renderItem={renderMessage}
          />

          {/* ── AI Assist (inline, private) — overlays the message area while
              active. Runs the existing AI Lead Matching assistant via the user's
              own private thread (leadChatApi); other members see nothing. Only a
              shared match becomes public. Uses the SAME group composer below. ── */}
          {aiActive && (
            <View style={s.aiOverlay}>
              {/* AI actions moved to the Universal Group header (Post / Matching / 3-dot). */}
              <View style={{ flex: 1 }}>
                <AiAssistant
                  hideOwnChrome
                  disappearMs={disappearMs}
                  groupContext={{ roomId: activeRoom.id, roomName: roomDisplayName(activeRoom) }}
                  onTemplateChange={handleAiTemplate}
                  onReady={handleAiReady}
                  onMatchShared={noop}
                  onViewProject={handleViewMatchedProject}
                  onViewInventoryMatch={handleViewInventoryMatch}
                  onJoinProjectGroup={handleJoinPropertyGroup}
                />
              </View>
            </View>
          )}

          {/* The floating "AI Lead Assist" button was removed — the Sell / Buy /
              Rent starter chips above the composer are now the entry point. */}
        </View>
      )}

      {/* ── Sell / Buy / Rent starters ──
          Sits right above the input on the AI Lead Matching landing page, so a
          new user immediately sees what this section does. Tapping one opens the
          assistant with that intent already answered, continuing the flow. ── */}
      {!feedOnly && !aiActive && aiAllowed && (
        <View style={ip.stripWrap}>
          {/* Warm-port had a "Shuru Karein — Tap Karein" promo banner card (Target
              icon + HeaderPhoto + subtitle) above these three option cards. The
              user asked for that banner removed, so only the Buy/Sell/Rent cards
              remain. The `v` values are the intents handed to aiStartWithIntent
              and must not change. Subtitles ("Find your dream home" etc.) were
              also dropped per the same request — only the title stays, so the
              title is vertically centred in the card now (optText has no sub). */}
          <View style={ip.optRow}>
            {([
              // `v` is the intent sent to the assistant — only the label and icon
              // are presentational, so these values must stay.
              { v: 'buy', Icon: KeyRound, label: 'Buy Property' },
              { v: 'sell', Icon: TagIcon, label: 'Sell Property' },
              { v: 'rent', Icon: HomeIcon, label: 'Rent Property' },
            ] as const).map((opt) => (
              <Pressable key={opt.v} style={ip.optCard} onPress={() => aiStartWithIntent(opt.v)}>
                <View style={ip.optIcon}><opt.Icon size={12} color="#fff" /></View>
                <View style={ip.optText}>
                  {/* One line on purpose: two lines clipped "Buy Property" to
                      "Buy" on device, so the sizes below fit the full label. */}
                  <Text style={ip.optLabel} numberOfLines={1}>{opt.label}</Text>
                </View>
                <ChevronRight size={10} color={colors.muted} />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {feedOnly && showComposer && !!composerTop && (
        <View style={s.composerTop}>{composerTop}</View>
      )}

      {/* Composer — the SINGLE input box. Routes to the group when in normal
          mode, and to the AI assistant when AI mode is active.
          Hidden while the assistant question renders its OWN input (option
          chips, the amount + unit picker, city/locality search) or is in a
          locked state. Without this gate the rich control and this composer both
          showed, giving two stacked input rows. */}
      {!composerHidden && !(aiActive && aiOwnsInput({ inputType: aiInputType })) && (
      <View style={s.composer}>
        {/* Action bar: Site Visit / Banking Team / Legal Team (Documentation was replaced by Banking Team). Builder and project rooms only;
            the attach row and the text row below are untouched. */}
        {!aiActive && actionBarAllowed && (
          <View style={s.actionBar}>
            <Pressable onPress={openSiteVisitPill} style={s.actionPill} accessibilityRole="button" accessibilityLabel="Site Visit">
              <CalendarIcon size={14} color={colors.brand} />
              <Text style={s.actionPillText} numberOfLines={1}>Site Visit</Text>
            </Pressable>
            <Pressable onPress={() => setTeamSheetRole('banking_team')} style={s.actionPill} accessibilityRole="button" accessibilityLabel="Banking Team">
              <Landmark size={14} color={colors.brand} />
              <Text style={s.actionPillText} numberOfLines={1}>Banking Team</Text>
            </Pressable>
            <Pressable onPress={() => setTeamSheetRole('legal_team')} style={s.actionPill} accessibilityRole="button" accessibilityLabel="Legal Team">
              <Phone size={14} color={colors.brand} />
              <Text style={s.actionPillText} numberOfLines={1}>Legal Team</Text>
            </Pressable>
          </View>
        )}
        {/* Attachment options: Camera / Gallery / Files (group mode only) */}
        {/* Previously the whole row (and the paperclip) needed canUploadMedia,
            so a plain member had no 📎 at all. The media options keep that gate
            (the server refuses their uploads anyway); the two card actions only
            need a builder/project room, so the row now opens for either. */}
        {!aiActive && showAttachMenu && attachMenuAllowed && (
          <View style={[s.attachRow, { flexWrap: 'wrap' }]}>
            {inventoryPostAllowed && (
              <Pressable
                onPress={() => { setShowAttachMenu(false); setPostMode('inventory'); }}
                style={[s.attachOpt, { maxWidth: 76 }]}
                accessibilityRole="button"
                accessibilityLabel="Post property"
              >
                <View style={[s.attachIcon, { backgroundColor: colors.brandTint }]}><Building2 size={17} color={colors.brand} /></View>
                <Text style={[s.attachLabel, { textAlign: 'center' }]}>Post Property</Text>
              </Pressable>
            )}
            {canUploadMedia && (
              <>
                <Pressable onPress={pickFromCamera} disabled={uploading} style={s.attachOpt}>
                  <View style={[s.attachIcon, { backgroundColor: colors.blueBg }]}><Camera size={17} color="#2563EB" /></View>
                  <Text style={s.attachLabel}>Camera</Text>
                </Pressable>
                <Pressable onPress={pickFromGallery} disabled={uploading} style={s.attachOpt}>
                  <View style={[s.attachIcon, { backgroundColor: colors.greenBg }]}><ImageIcon size={17} color={colors.greenText} /></View>
                  <Text style={s.attachLabel}>Gallery</Text>
                </Pressable>
                <Pressable onPress={pickFile} disabled={uploading} style={s.attachOpt}>
                  <View style={[s.attachIcon, { backgroundColor: colors.amberBg }]}><FileText size={17} color={colors.brand} /></View>
                  <Text style={s.attachLabel}>PDF</Text>
                </Pressable>
              </>
            )}
            {cardActionsAllowed && (
              <>
                <Pressable onPress={openCardSend} style={[s.attachOpt, { maxWidth: 76 }]} accessibilityRole="button">
                  <View style={[s.attachIcon, { backgroundColor: colors.brandTint }]}><IdCard size={17} color={colors.brand} /></View>
                  <Text style={[s.attachLabel, { textAlign: 'center' }]}>Visiting Card bhejo</Text>
                </Pressable>
                <Pressable onPress={openQuotationForRoom} style={[s.attachOpt, { maxWidth: 76 }]} accessibilityRole="button">
                  <View style={[s.attachIcon, { backgroundColor: colors.amberBg }]}><FileText size={17} color={colors.brand} /></View>
                  <Text style={[s.attachLabel, { textAlign: 'center' }]}>Quotation banao</Text>
                </Pressable>
                {/* Project rooms only: the visit belongs to this room's project and
                    its card is posted into this room. */}
                {scheduleVisitAllowed && (
                  <Pressable onPress={openScheduleVisit} style={[s.attachOpt, { maxWidth: 76 }]} accessibilityRole="button" accessibilityLabel="Schedule site visit">
                    <View style={[s.attachIcon, { backgroundColor: colors.brandTint }]}><CalendarIcon size={17} color={colors.brand} /></View>
                    <Text style={[s.attachLabel, { textAlign: 'center' }]}>Schedule site visit</Text>
                  </Pressable>
                )}
                {/* Support Team: show members with groupRole === 'support_team' */}
                <Pressable onPress={() => { setShowAttachMenu(false); setShowSupportTeam(true); }} style={[s.attachOpt, { maxWidth: 76 }]} accessibilityRole="button" accessibilityLabel="Support team">
                  <View style={[s.attachIcon, { backgroundColor: colors.blueBg }]}><Phone size={17} color={colors.blue} /></View>
                  <Text style={[s.attachLabel, { textAlign: 'center' }]}>Support Team</Text>
                </Pressable>
              </>
            )}
          </View>
        )}

        <View style={s.textRow}>
          {!aiActive ? (
            attachMenuAllowed ? (
              <Pressable
                onPress={() => setShowAttachMenu(v => !v)}
                disabled={uploading}
                style={[s.attachBtn, showAttachMenu && { backgroundColor: colors.brandTint }]}
              >
                {uploading
                  ? <ActivityIndicator size="small" color={colors.brand} />
                  : <Paperclip size={18} color={showAttachMenu ? colors.brand : colors.muted2} />}
              </Pressable>
            ) : null
          ) : (
            <View style={[s.attachBtn, { backgroundColor: colors.brandTint, borderColor: `${colors.brand}55` }]}>
              <Sparkles size={16} color={colors.brand} />
            </View>
          )}
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={aiActive ? 'Answer the AI…' : 'Type a message…'}
            placeholderTextColor={colors.muted}
            style={s.textInput}
            multiline
            onSubmitEditing={handleComposerSend}
          />
          <Pressable onPress={handleComposerSend} disabled={!text.trim()} style={[s.sendBtn, !text.trim() && { opacity: 0.7 }]}>
            <Send size={16} color="#fff" />
          </Pressable>
        </View>
      </View>
      )}

      {/* Requirement composer sheet */}
      <RequirementSheet
        visible={postMode === 'requirement'}
        form={reqForm}
        setForm={setReqForm}
        onClose={() => setPostMode('text')}
        onSubmit={postRequirement}
      />

      {/* Inventory composer sheet */}
      <InventorySheet
        visible={postMode === 'inventory'}
        form={invForm}
        setForm={setInvForm}
        onClose={() => setPostMode('text')}
        onSubmit={postInventory}
      />

      {/* ── Post view — lists ALL properties the user has posted so far, plus
          (if present) the current AI-collected draft as a postable card. Each
          card is compact with an expand toggle for full details. ── */}
      <Modal visible={showPost} transparent animationType="slide" onRequestClose={() => setShowPost(false)}>
        <Pressable style={pd.overlay} onPress={() => setShowPost(false)}>
          <Pressable style={pd.sheet} onPress={() => {}}>
            <View style={pd.head}>
              <Building2 size={18} color={colors.greenText} />
              <View style={{ flex: 1 }}>
                <Text style={pd.headTitle}>My Posts</Text>
                <Text style={pd.headSub}>{postedCards.length} posted{postDraft ? ' · 1 ready to post' : ''} · AI Assist</Text>
              </View>
              <Pressable onPress={() => setShowPost(false)} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
            </View>

            {/* Loading state. Both loads used to be fired WITHOUT await and with
                no indicator, so the sheet opened on an empty body with "0 posted"
                in the header and the cards plus the real count appeared a second
                later — which is what "posts load lene me time lagta hai / tut
                gaya" was describing. The sheet still opens immediately (so its
                slide animation is not held up by the network); only the body
                waits, and it says so. Shown only while there is genuinely nothing
                to show yet — a re-open that already has cards keeps rendering
                them rather than flashing a spinner over them. */}
            {postsLoading && postedCards.length === 0 && !postDraft ? (
              <View style={{ paddingVertical: 48, alignItems: 'center' }}>
                <ActivityIndicator color={colors.brand} size="large" />
                <Text style={{ fontSize: 12, color: colors.muted, marginTop: 12 }}>Loading your posts…</Text>
              </View>
            ) : (
            <ScrollView
              /* flexShrink: 1, not a percentage maxHeight. `maxHeight: '78%'`
                 could not resolve to anything meaningful: pd.sheet has NO definite
                 height (it is content-driven and only clamped by
                 maxHeight: '88%'), so a percentage on its child had no definite
                 base to resolve against. The list was laid out at a height
                 unrelated to the space the sheet actually had, the sheet's own 88%
                 clamp then cut the third card through its button row, and the
                 sheet space left under the cropped list painted plain white —
                 the "blank ghagha" in the screenshot.

                 flexShrink: 1 makes the list give way to the real available space
                 instead (RN defaults children to flexShrink: 0), so it fills the
                 sheet, scrolls through every post, and still lets the sheet sit
                 short when the user has only one or two. Same fix and same
                 reasoning as the group-info FlatList and the Your Matches list. */
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: 10, paddingBottom: 12 }}
              showsVerticalScrollIndicator
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {/* Draft ready to post (from the current AI conversation) */}
              {postDraft && (
                <PostCard
                  item={{ title: postDraft.title, subtitle: postDraft.subtitle, price: postDraft.price, tags: postDraft.fields.filter(f => /bhk|area|type/i.test(f.label)).map(f => f.value) }}
                  posted={false}
                  cooldownLeftMs={0}
                  posting={postingDraft}
                  onPost={publishDraft}
                  onView={() => setViewProperty({ title: postDraft.title, subtitle: postDraft.subtitle, price: postDraft.price, fields: postDraft.fields })}
                />
              )}

              {/* Already-posted properties. Source = owned real Projects plus
                  this user's backend ExtractedLead inventory, so My Posts is
                  complete and survives reinstall. Local storage is consulted
                  only for the per-property 8h re-post cooldown. */}
              {postedCards.map((disp: any) => {
                // Cooldown comes from whichever local record matches this lead —
                // by leadId first, else by the property's title+location.
                const local = postedList.find((x: any) =>
                  (x.projectId && disp.projectId && String(x.projectId) === String(disp.projectId)) ||
                  (x.leadId && x.leadId === disp.id) ||
                  (x.title && disp.title && x.title === disp.title && x.subtitle === disp.subtitle)
                );
                const postedAt = local?.postedAt || 0;
                const leftMs = postedAt ? Math.max(0, POST_COOLDOWN_MS - (Date.now() - postedAt)) : 0;
                const backendProjectId = disp.projectId || local?.projectId;
                const backend = backendProjectId
                  ? myProjects.find((p) => String(p.id) === String(backendProjectId))
                  : null;
                return (
                  <PostCard
                    key={disp.id}
                    item={disp}
                    posted
                    cooldownLeftMs={leftMs}
                    posting={false}
                    onPost={() => {
                      // Re-post this property's card into the group (after cooldown).
                      if (backend) return repostProject(backend, disp);
                      return repostFromEntry({ ...(local || {}), leadId: disp.id, title: disp.title, subtitle: disp.subtitle, price: disp.price, fields: disp.fields, isSellable: true, intent: 'sell' }, disp);
                    }}
                    onView={() => setViewProperty(disp)}
                    /* Uploaded property (project-backed card): its project has a
                       group room, so the card gets the Join Group action. The sheet
                       is dismissed first — same pattern as the AI Assist match
                       results — because joining navigates away from this modal.
                       Lead/local entries have no projectId, so they keep the
                       View Details / Post row only. */
                    onJoinGroup={disp.projectId ? () => { setShowPost(false); handleJoinPropertyGroup(String(disp.projectId)); } : undefined}
                  />
                );
              })}

              {postedCards.length === 0 && !postDraft && (
                <Text style={pd.empty}>Abhi tak koi property post nahi ki. AI ko apni sell/rent property batayein, phir yahan se post karein.</Text>
              )}
            </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── View Property detail sheet ── */}
      <Modal visible={!!viewProperty} transparent animationType="slide" onRequestClose={handleClosePropertyDetail}>
        <Pressable style={pd.overlay} onPress={handleClosePropertyDetail}>
          <Pressable style={pd.sheet} onPress={() => {}}>
            <View style={pd.head}>
              <View style={propertyCardShared.cardIcon}><Building2 size={22} color={colors.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={pd.headTitle} numberOfLines={1}>{viewProperty?.title || 'Property'}</Text>
                {viewProperty?.subtitle ? <Text style={pd.headSub} numberOfLines={1}>📍 {viewProperty.subtitle}</Text> : null}
              </View>
              {viewProperty?.price ? <Text style={propertyCardShared.cardPrice}>{viewProperty.price}</Text> : null}
              {/* Admin Edit button — role-gated. Previous behavior: property details
                  were read-only for everyone. New: admins see an Edit button that
                  opens the web dashboard edit screen, matching the Projects list
                  3-dot menu pattern. Non-admins see no Edit button at all. */}
              {user?.role === 'admin' && viewProperty?.shareProjectId && (
                <Pressable
                  onPress={() => {
                    // Was sales.homeintown.in — now shows unrelated PreSold CRM page.
                    // Edit still opens the website (no native edit screen), so the
                    // label says so.
                    const editUrl = `https://www.homeintown.in/dashboard/projects/${viewProperty.shareProjectId}/edit`;
                    Linking.openURL(editUrl).catch(() => toast.show('Could not open edit page', 'error'));
                  }}
                  style={[pd.shareBtn, { marginRight: 8 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Edit · website par khulega"
                >
                  <Edit3 size={16} color={colors.brand} />
                </Pressable>
              )}
              {/* Share is offered only when the sheet was built from a real
                  project. Card-only fallbacks and lead/match sheets have nothing
                  shareable, so no button appears there. */}
              {!!viewProperty?.shareProjectId && (
                <Pressable
                  onPress={() => handleShareProject(viewProperty.shareProjectId)}
                  disabled={sharingId === viewProperty.shareProjectId}
                  style={[pd.shareBtn, sharingId === viewProperty.shareProjectId && { opacity: 0.6 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Share ${viewProperty?.title || 'property'}`}
                >
                  {sharingId === viewProperty.shareProjectId
                    ? <ActivityIndicator size="small" color={colors.brand} />
                    : <Share2 size={16} color={colors.brand} />}
                </Pressable>
              )}
              <Pressable onPress={handleClosePropertyDetail} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
            </View>

            <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ paddingBottom: 6, gap: 12 }} showsVerticalScrollIndicator={false}>
              {/* Cover image removed - user requirement: "uper photo dhik rahi he vo bhi nahi dhikni chiye" */}

              {/* Unit availability grid (GitHub-contributions style). Shown above
                  the action rows because vacancy is the first thing a buyer's
                  agent asks. Editors (owner / co-captain / assigned agent / admin)
                  can change a unit's status from the grid, and get Setup/Edit
                  Units for a flat project or Setup/Edit Plots for a land one —
                  `unitMode` picks the form and the wording. Hidden entirely for
                  non-editors when the project has no units.

                  Previous behaviour: the doorway also required the sheet's
                  projectType to be anything other than 'plot', so a land
                  project was offered no inventory at all. That test was
                  CLIENT-SIDE ONLY — PUT /projects/:id/units never gated on
                  projectType, it dispatches on `unitSetup.mode` — so the
                  restriction amounted to a missing form, which is what this
                  change adds. */}
              {unitDraft ? (
                <View style={pd.unitSetupBox}>
                  <Text style={pd.unitSetupTitle}>
                    {unitDraft.mode === 'plot'
                      ? ((viewProperty?.units || []).length ? 'Edit Plots' : 'Setup Plots')
                      : ((viewProperty?.units || []).length ? 'Edit Units' : 'Setup Units')}
                  </Text>
                  {unitDraft.mode === 'plot' ? (
                    <PlotSetupForm value={unitDraft.plot} onChange={next => setUnitDraft({ mode: 'plot', plot: next })} />
                  ) : (
                    <UnitSetupForm value={unitDraft.flat} onChange={next => setUnitDraft({ mode: 'flat', flat: next })} />
                  )}
                  <View style={pd.unitSetupActions}>
                    <Pressable onPress={() => setUnitDraft(null)} disabled={unitSaving} style={pd.unitBtnGhost} accessibilityRole="button">
                      <Text style={pd.unitBtnGhostText}>Cancel</Text>
                    </Pressable>
                    <Pressable onPress={handleSaveUnitSetup} disabled={unitSaving} style={[pd.unitBtn, unitSaving && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel="Save units">
                      {unitSaving ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={pd.unitBtnText}>Save</Text>}
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  {/* Booking status split. Plots / lands show NO flat units: their
                      status comes only from the published layout plot map
                      (PlotBookingStatusRow). Previous behaviour: the flat grid and
                      "Setup Units" were offered for any project, so a plot with stale
                      flat units showed a floor/flat grid. Legacy kind:'plot' units
                      (rooms set up before the Layout Editor) stay readable. */}
                  {viewIsPlot ? (
                    <PlotBookingStatusRow
                      slug={viewProperty?.slug}
                      propertyType={viewProperty?.propertyType}
                      projectType={viewProperty?.projectType}
                      style={{ paddingHorizontal: 0, paddingBottom: 0 }}
                    />
                  ) : null}
                  {viewUnits.length > 0 ? (
                    <UnitGrid
                      units={viewUnits}
                      canEdit={canEditViewUnits}
                      onChangeStatus={handleUnitStatusChange}
                      busyUnitId={unitBusyId}
                    />
                  ) : null}
                  {canEditViewUnits && (!viewIsPlot || viewUnits.length > 0) ? (
                    <Pressable style={pd.actionRow} onPress={handleOpenUnitSetup} accessibilityRole="button">
                      <Building2 size={18} color={colors.brand} />
                      <Text style={pd.actionLabel}>
                        {unitMode === 'plot'
                          ? (viewUnits.length ? 'Edit Plots (blocks / numbers)' : 'Setup Plots (vacant / booked grid)')
                          : (viewUnits.length ? 'Edit Units (towers / floors)' : 'Setup Units (vacant / booked grid)')}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}

              {/* Clean action-button list replaces all text detail sections. Previous
                  behavior: showed text sections (Overview/Pricing/Configuration/
                  Amenities/Contact) with ~20+ fields, most empty, making the sheet
                  verbose and hard to scan. User requirement: "jo abhi details dhik
                  rahi he vo remove krna he" — remove the text details entirely and
                  show only actionable buttons. Each button opens/downloads the
                  resource or triggers the relevant action. Buttons appear ONLY when
                  the resource exists, so an empty section never renders. */}
              
              {/* Gallery section - show count but hide thumbnails */}
              {viewProperty?.galleryImages?.length > 0 && (
                <View style={pd.actionSection}>
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => handleDownloadGallery()}
                  >
                    <ImageIcon size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Download Gallery ({viewProperty.galleryImages.length} photos)</Text>
                    <Download size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                </View>
              )}

              {/* Action buttons — each row is icon + label, all brand-orange on white */}
              <View style={pd.actionSection}>
                {/* The property's group, first row: it is the destination the user
                    wants from a card's Details, the asset rows are secondary.
                    Previous behaviour: the sheet offered no way in at all, so from
                    a builder group the only route to a property room was the card's
                    own Open/Join Group button — open Details and that route was
                    gone.

                    One row, two labels, decided by membership read from myRooms
                    (see roomByProjectId): already a member -> "View Group" and a
                    bare openRoom(), never a join; not a member -> "Join Group".
                    The label stays "Join Group" on purpose — a button here once
                    read "Chat Now" and was renamed because it called showInterest,
                    which creates a DEAL room, not a chat, so the label lied.

                    Rendered only when shareProjectId is set, so a lead-only or
                    match-only sheet shows no group row: absent, not disabled and
                    not a row that only toasts.

                    The sheet is dismissed BEFORE navigating, following the
                    precedent commented on the Your Matches list: nothing used to
                    clear that full-screen modal, so it sat on top of the thread it
                    had just opened and the tap read as "kuch bhi nahi hua" apart
                    from a toast.

                    Which is also why this row carries NO busy state. It had one
                    (openingGroupId / vpGroupBusy, a spinner in place of the icon),
                    and it was dead code: the sheet unmounts in the same React
                    batch as the dismiss, so the spinner could never paint. Both
                    actions are fire-and-forget here, matching every other
                    openRoom() caller in this file.

                    `!vpRoomIsActive` keeps the row out when the destination is
                    the room already on screen — see the note where it is derived
                    for the reload that used to cause. */}
                {!!vpPid && !vpRoomIsActive && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => {
                      handleClosePropertyDetail();
                      if (vpRoom) openRoom(vpRoom);
                      else handleJoinPropertyGroup(vpPid);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={vpRoom ? 'View property group' : 'Join property group'}
                  >
                    <Users size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>{vpRoom ? 'View Group' : 'Join Group'}</Text>
                  </Pressable>
                )}

                {/* Plot Map entry for a plot project that has a live map. Previous
                    behaviour: a broker browsing another builder's property here had
                    no way to open the map, so could never press Book. Hidden unless
                    the project is a plot project AND E1 answers 200 (cached per
                    slug); the group row above is untouched. */}
                {!!vpPid && (
                  <PlotMapEntry
                    slug={viewProperty?.slug}
                    projectId={vpPid}
                    propertyType={viewProperty?.propertyType}
                    projectType={viewProperty?.projectType}
                    onBeforeNavigate={handleClosePropertyDetail}
                    style={pd.actionRow}
                  />
                )}
                {/* Quotation for this property. Unlike the group row it is also
                    shown when this property's room is the one on screen. The
                    sheet and the host's Modal (onBeforeNavigate) are closed first,
                    for the same reason as above: otherwise the wizard opens
                    underneath them. */}
                {!!vpPid && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => {
                      handleClosePropertyDetail();
                      onBeforeNavigate?.();
                      router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: vpPid } } as any);
                    }}
                    accessibilityRole="button"
                  >
                    <FileText size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Quotation banao</Text>
                  </Pressable>
                )}

                {viewProperty?.brochureUrl && (
                  <Pressable
                    style={pd.actionRow}
                    // P6-04: project media/links are owner-entered data, so only
                    // web links are opened (previously any scheme reached
                    // openURL). A rejected URL gets the same toast as a failed open.
                    onPress={() => isSafeHttpUrl(viewProperty.brochureUrl)
                      ? Linking.openURL(viewProperty.brochureUrl.trim()).catch(() => toast.show('Could not open brochure', 'error'))
                      : toast.show('Could not open brochure', 'error')}
                  >
                    <FileText size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Download Brochure</Text>
                    <Download size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {viewProperty?.layoutImage && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => isSafeHttpUrl(viewProperty.layoutImage)
                      ? Linking.openURL(viewProperty.layoutImage.trim()).catch(() => toast.show('Could not open layout', 'error'))
                      : toast.show('Could not open layout', 'error')}
                  >
                    <ImageIcon size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>View Layout Plan</Text>
                    <Download size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {(viewProperty?.videos || []).map((url: string, i: number) => (
                  <Pressable
                    key={`${url}-${i}`}
                    style={pd.actionRow}
                    onPress={() => isSafeHttpUrl(url)
                      ? Linking.openURL(url.trim()).catch(() => toast.show('Could not open video', 'error'))
                      : toast.show('Could not open video', 'error')}
                  >
                    <FileText size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Watch Video {i + 1}</Text>
                    <Eye size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                ))}

                {viewProperty?.shareProjectId && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => handleShareProject(viewProperty.shareProjectId)}
                    disabled={sharingId === viewProperty.shareProjectId}
                  >
                    {sharingId === viewProperty.shareProjectId ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Share2 size={18} color={colors.brand} />
                    )}
                    <Text style={pd.actionLabel}>Share Property Link</Text>
                    <LinkIcon size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {/* QR Code — shows the code in a modal (spec behaviour), not a PNG
                    download. handleDownloadPropertyQR stays for the off-screen
                    exporter path; this row calls handleShowPropertyQr, which
                    also fetches the slug for fallback sheets. */}
                {viewProperty?.shareProjectId && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => handleShowPropertyQr()}
                  >
                    <QrCode size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Show QR Code</Text>
                    <Eye size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {(viewProperty?.googleMapLink || (viewProperty?.latitude && viewProperty?.longitude)) && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => {
                      const url = viewProperty.googleMapLink || 
                        `https://www.google.com/maps/search/?api=1&query=${viewProperty.latitude},${viewProperty.longitude}`;
                      // P6-04: googleMapLink is free text from the web form.
                      if (!isSafeHttpUrl(url)) { toast.show('Could not open maps', 'error'); return; }
                      Linking.openURL(url.trim()).catch(() => toast.show('Could not open maps', 'error'));
                    }}
                  >
                    <MapPin size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Open in Maps</Text>
                    <Eye size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {/* Edit button — admin only, opens web dashboard edit URL. Previous behavior:
                    no edit access from property detail sheet in group chat. User requirement:
                    "admin edit kr ske" — admin needs ability to edit project from group context.
                    canManageRoomAvatar allows platform admins, group creators, and room admins to
                    moderate all projects in their group. This is intentional: builders who create
                    groups need the ability to moderate any property posted in their community,
                    not just their own properties. */}
                {viewProperty?.projectId && canManageRoomAvatar && (
                  <Pressable
                    style={pd.actionRow}
                    onPress={() => {
                      // Was sales.homeintown.in — now shows unrelated PreSold CRM page.
                      const editUrl = `https://www.homeintown.in/dashboard/projects/${viewProperty.projectId}/edit`;
                      Linking.openURL(editUrl).catch(() => toast.show('Could not open editor', 'error'));
                    }}
                  >
                    <Pencil size={18} color={colors.brand} />
                    <Text style={pd.actionLabel}>Edit · website par khulega</Text>
                    <ExternalLink size={14} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {/* When no media/actions exist but the card has basic fields
                    (Property Type, BHK, Location etc. built from InventoryCard
                    fallback), show those fields instead of "No resources" message.
                    Previous behaviour: showed "No resources available" even when
                    the card had perfectly good structured data to display — the
                    fields were built by handlePropertyViewDetails but never rendered
                    in this sheet. */}
                {!viewProperty?.brochureUrl && !viewProperty?.layoutImage &&
                 (viewProperty?.videos || []).length === 0 && !viewProperty?.googleMapLink &&
                 !viewProperty?.latitude && (viewProperty?.galleryImages || []).length === 0 && (
                  (viewProperty?.fields || []).length > 0 ? (
                    <View style={{ paddingHorizontal: 2, gap: 6 }}>
                      {(viewProperty.fields as Array<{ label: string; value: string }>).map((f, i) => (
                        <View key={i} style={{ flexDirection: 'row', gap: 8, paddingVertical: 6, borderBottomWidth: i < viewProperty.fields.length - 1 ? 1 : 0, borderBottomColor: colors.line }}>
                          <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>{f.label}</Text>
                          <Text style={{ fontSize: 12, color: colors.ink, flex: 2, textAlign: 'right' }}>{f.value}</Text>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                      <Text style={{ fontSize: 13, color: colors.muted }}>No details available for this property yet.</Text>
                    </View>
                  )
                )}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* QR code modal — opened from the viewProperty detail sheet's QR row.
          Same pattern as the details drawer's QR modal: value is the public
          homeintown.in/projects/[slug] URL, and a missing slug (card-data
          fallback sheet) shows "Link not available" instead of encoding a
          useless id-based URL. Guarded on !!viewProperty so it also closes when
          the sheet behind it is dismissed. */}
      <Modal
        visible={viewPropertyQrVisible && !!viewProperty}
        transparent
        animationType="fade"
        onRequestClose={() => setViewPropertyQrVisible(false)}
      >
        <Pressable style={pd.drawerQrOverlay} onPress={() => setViewPropertyQrVisible(false)}>
          <Pressable style={pd.drawerQrSheet} onPress={() => {}}>
            <Text style={pd.drawerQrTitle}>Property QR Code</Text>
            <Text style={pd.drawerQrSub} numberOfLines={1}>
              {viewProperty?.title || 'Property'}
            </Text>
            {viewProperty?.slug ? (
              <View style={pd.drawerQrBox}>
                <QRCode
                  value={`https://homeintown.in/projects/${viewProperty.slug}`}
                  size={200}
                />
              </View>
            ) : (
              <Text style={pd.drawerQrUnavailable}>Link not available</Text>
            )}
            <Pressable style={pd.drawerQrClose} onPress={() => setViewPropertyQrVisible(false)}>
              <X size={18} color={colors.ink} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Group info (WhatsApp-style full-screen sheet, Group Info UI Oct 2026) ──
          Full-screen slide-up sheet replacing the old bottom-sheet modal.
          Structure: top bar → header section → 4 action buttons → 3 tabs
          (Members | Media | Settings). Exit/Delete Group moved to Settings tab.

          The root scroller is a FlatList over the members in the Members tab,
          with everything above them in ListHeaderComponent. ── */}
      <Modal visible={showGroupInfo} transparent animationType="slide" onRequestClose={() => { setShowGroupInfo(false); setShowGroupMenu(false); }}>
        <View style={gi2.fullScreen}>
          {/* ── Top bar ── */}
          <View style={gi2.topBar}>
            <Pressable onPress={() => { setShowGroupInfo(false); setShowGroupMenu(false); }} style={gi2.topBarBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close group info">
              <ChevronLeft size={22} color={colors.ink} />
            </Pressable>
            <Text style={gi2.topBarTitle} numberOfLines={1}>Group Info</Text>
            <View style={gi2.topBarRight}>
              <Pressable onPress={openQrModal} style={gi2.topBarBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Show QR code">
                <QrCode size={20} color={colors.ink} />
              </Pressable>
              {/* 3-dot menu: Edit, Exit, Delete */}
              <Pressable onPress={() => setShowGroupMenu(v => !v)} style={gi2.topBarBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="More options">
                <MoreVertical size={20} color={colors.ink} />
              </Pressable>
            </View>
          </View>

          {/* 3-dot dropdown for group info */}
          {showGroupMenu && (
            <>
              <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowGroupMenu(false)} />
              <View style={gi2.infoMenu}>
                {canManageRoomAvatar && (
                  <Pressable style={gi2.infoMenuItem} onPress={() => { setShowGroupMenu(false); setShowProfilePicModal(true); }} accessibilityRole="button">
                    <Edit3 size={15} color={colors.brand} />
                    <Text style={gi2.infoMenuText}>Edit Group</Text>
                  </Pressable>
                )}
                {canLeave && (
                  <Pressable style={gi2.infoMenuItem} onPress={() => { setShowGroupMenu(false); handleLeave(); }} accessibilityRole="button">
                    <LogOut size={15} color={colors.muted2} />
                    <Text style={gi2.infoMenuText}>Exit Group</Text>
                  </Pressable>
                )}
                {canDelete && (
                  <Pressable style={gi2.infoMenuItem} onPress={() => { setShowGroupMenu(false); handleDelete(); }} accessibilityRole="button">
                    <Trash2 size={15} color={colors.red} />
                    <Text style={[gi2.infoMenuText, { color: colors.red }]}>Delete Group</Text>
                  </Pressable>
                )}
              </View>
            </>
          )}

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* ── Header section ── */}
            <View style={gi2.headerSection}>
              {canManageRoomAvatar ? (
                <Pressable style={gi2.avatarWrap} onPress={() => setShowProfilePicModal(true)} accessibilityRole="button" accessibilityLabel="Change group photo">
                  {groupInfoAvatar}
                  <View style={gi2.avatarEditBadge}><Edit3 size={10} color="#fff" /></View>
                </Pressable>
              ) : (
                <View style={gi2.avatarWrap}>{groupInfoAvatar}</View>
              )}
              <View style={gi2.nameRow}>
                <Text style={gi2.groupName} numberOfLines={2}>{roomDisplayName(activeRoom)}</Text>
                {activeRoom.builder?.isVerified && <BadgeCheck size={18} color={colors.verifiedBlue} />}
              </View>
              <Text style={gi2.groupSubtitle}>
                {'Group · '}
                {infoMembers.length}{' '}
                {infoMembers.length === 1 ? 'member' : 'members'}
              </Text>
              {/* Description placeholder — editable by admin */}
              {canManageRoomAvatar ? (
                <Pressable style={gi2.descRow} onPress={() => toast.show('Edit description — coming soon', 'info')}>
                  <Text style={gi2.descText}>Add description</Text>
                  <Edit3 size={12} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>

            {/* ── 4 Action buttons ── */}
            <View style={gi2.actionRow}>
              <Pressable style={gi2.actionBtn} onPress={() => {
                // Previously called members[0]?.user?.phone, which is insertion-order
                // arbitrary and may be the current user's own number. Now uses the
                // builder contact (available on builder/project rooms), or falls back
                // to the first non-self member who has a phone number.
                const builderPhone = (activeRoom.builder as any)?.phone;
                const fallbackPhone = activeRoom.members.find(
                  m => m.user.id !== user?.id && m.user.phone
                )?.user?.phone;
                setShowGroupInfo(false);
                handleMemberCall(builderPhone || fallbackPhone);
              }} accessibilityRole="button">
                <View style={gi2.actionIcon}><Phone size={20} color={colors.brand} /></View>
                <Text style={gi2.actionLabel}>Call</Text>
              </Pressable>
              <Pressable style={gi2.actionBtn} onPress={() => { setShowGroupInfoSiteVisit(true); setSiteVisitForm({ date: '', time: '', address: (activeRoom.project as any)?.location || '', notes: '' }); }} accessibilityRole="button">
                <View style={gi2.actionIcon}><CalendarIcon size={20} color={colors.brand} /></View>
                <Text style={gi2.actionLabel}>Site Visit</Text>
              </Pressable>
              <Pressable style={gi2.actionBtn} onPress={() => { setShowGroupInfo(false); handleShareLink(); }} accessibilityRole="button">
                <View style={gi2.actionIcon}><Share2 size={20} color={colors.brand} /></View>
                <Text style={gi2.actionLabel}>Share</Text>
              </Pressable>
              <Pressable style={gi2.actionBtn} onPress={() => { setGroupInfoTab('members'); setMemberSearch(''); }} accessibilityRole="button">
                <View style={gi2.actionIcon}><Search size={20} color={colors.brand} /></View>
                <Text style={gi2.actionLabel}>Search</Text>
              </Pressable>
            </View>

            {/* ── 3 Tabs ── */}
            <View style={gi2.tabRow}>
              {(['members', 'media', 'settings'] as const).map(tab => (
                <Pressable key={tab} style={[gi2.tabBtn, groupInfoTab === tab && gi2.tabBtnActive]} onPress={() => setGroupInfoTab(tab)} accessibilityRole="tab" accessibilityState={{ selected: groupInfoTab === tab }}>
                  <Text style={[gi2.tabLabel, groupInfoTab === tab && gi2.tabLabelActive]}>
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* ── Members Tab ── */}
            {groupInfoTab === 'members' && (
              <View style={gi2.tabContent}>
                {/* Search bar */}
                <View style={gi2.memberSearch}>
                  <Search size={14} color={colors.muted} />
                  <TextInput
                    value={memberSearch}
                    onChangeText={setMemberSearch}
                    placeholder="Search members…"
                    placeholderTextColor={colors.muted}
                    style={gi2.memberSearchInput}
                  />
                  {!!memberSearch && <Pressable onPress={() => setMemberSearch('')} hitSlop={8}><X size={14} color={colors.muted2} /></Pressable>}
                </View>

                {/* Add Members button */}
                <Pressable style={gi2.addMemberBtn} onPress={() => toast.show('Add members — search by phone or browse HIT users. Coming soon!', 'info')} accessibilityRole="button">
                  <Plus size={16} color={colors.brand} />
                  <Text style={gi2.addMemberText}>Add Members</Text>
                </Pressable>

                {/* Member list */}
                {infoMembers
                  .filter(m => !memberSearch || `${m.user.name || ''} ${m.user.phone || ''}`.toLowerCase().includes(memberSearch.toLowerCase()))
                  .map((m, i) => {
                    const isMe = !!user?.id && m.user.id === user.id;
                    const phone = m.user.phone;
                    const resolvedRole = memberRoles[m.user.id] !== undefined ? memberRoles[m.user.id] : m.groupRole || null;
                    const isCreator = !!activeRoom.createdBy?.id && activeRoom.createdBy.id === user?.id;
                    // Promoted admins can also assign roles: previously only the original
                    // creator could long-press. Now matches the same set who can manage the
                    // room elsewhere (canManageRoomAvatar: creator or any room admin).
                    const isGroupAdmin = infoAdmins.some(a => a.user.id === user?.id);
                    // Legal Team gets the same WhatsApp-first contact buttons as Support Team.
                    const isSupportTeam = resolvedRole === 'support_team' || resolvedRole === 'legal_team' || resolvedRole === 'banking_team';
                    return (
                      <Pressable
                        key={`${m.user.id || 'member'}-${i}`}
                        style={gi2.memberRow}
                        onLongPress={() => {
                          // Long press: only if current user is creator or a group admin, and not on own row.
                          if (!isMe && (isCreator || isGroupAdmin)) {
                            setRoleSheetMember({ id: m.user.id, name: m.user.name || 'Member', phone: m.user.phone });
                          }
                        }}
                        delayLongPress={500}
                        accessibilityRole="button"
                      >
                        <View style={gi2.memberAvatar}>
                          <Text style={gi2.memberInitial}>{(m.user.name || '?').charAt(0).toUpperCase()}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={gi2.memberName} numberOfLines={1}>
                            {m.user.name || 'Member'}{isMe ? ' (You)' : ''}
                          </Text>
                          {resolvedRole ? (
                            <Text style={gi2.memberRole} numberOfLines={1}>{groupRoleLabel(resolvedRole)}</Text>
                          ) : (
                            <Text style={gi2.memberMeta} numberOfLines={1}>
                              {[m.user.role, m.user.companyName].filter(Boolean).join(' · ')}
                            </Text>
                          )}
                        </View>
                        {m.role === 'admin' && (
                          <View style={gi.adminPill}><Text style={gi.adminPillText}>Admin</Text></View>
                        )}
                        {/* Support team: WhatsApp + Call; others: Call + Chat */}
                        {!!phone && !isMe && isSupportTeam && (
                          <>
                            <Pressable onPress={() => handleMemberWhatsApp(phone)} style={[gi.contactBtn, gi.contactBtnWa]} hitSlop={6} accessibilityRole="button" accessibilityLabel={`WhatsApp ${m.user.name || 'member'}`}>
                              <MessageCircle size={13} color={colors.greenText} />
                            </Pressable>
                            <Pressable onPress={() => handleMemberCall(phone)} style={gi.contactBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Call ${m.user.name || 'member'}`}>
                              <Phone size={13} color={colors.brand} />
                            </Pressable>
                          </>
                        )}
                        {!!phone && !isMe && !isSupportTeam && (
                          <>
                            <Pressable onPress={() => handleMemberCall(phone)} style={gi.contactBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Call ${m.user.name || 'member'}`}>
                              <Phone size={13} color={colors.brand} />
                            </Pressable>
                            <Pressable onPress={() => handleMemberWhatsApp(phone)} style={[gi.contactBtn, gi.contactBtnWa]} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Chat ${m.user.name || 'member'}`}>
                              <MessageCircle size={13} color={colors.greenText} />
                            </Pressable>
                          </>
                        )}
                      </Pressable>
                    );
                  })}
                {infoMembers.length === 0 && <Text style={gi.emptyText}>No members to show.</Text>}
              </View>
            )}

            {/* ── Media Tab ── */}
            {groupInfoTab === 'media' && (
              <View style={gi2.tabContent}>
                {loadingGroupMedia ? (
                  <ActivityIndicator color={colors.brand} style={{ paddingVertical: 32 }} />
                ) : !groupMedia || (groupMedia.media.length === 0 && groupMedia.links.length === 0) ? (
                  <Text style={gi.emptyText}>Nothing shared in this group yet.</Text>
                ) : (
                  <>
                    {groupMedia.media.length > 0 && (
                      <View style={{ gap: 8 }}>
                        <Text style={gi.blockTitle}>Media</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                          {groupMedia.media.map(item => (
                            item.messageType === 'image' ? (
                              <Pressable key={item.id} onPress={() => { if (isSafeHttpUrl(item.url)) Linking.openURL(item.url.trim()).catch(() => {}); }}>
                                <Image source={{ uri: item.url }} style={pd.mediaThumb} resizeMode="cover" />
                              </Pressable>
                            ) : (
                              <Pressable key={item.id} style={pd.mediaBtn} onPress={() => { if (isSafeHttpUrl(item.url)) Linking.openURL(item.url.trim()).catch(() => {}); }}>
                                <FileText size={13} color={colors.brand} />
                                <Text style={pd.mediaBtnText} numberOfLines={1}>{item.name || 'Document'}</Text>
                              </Pressable>
                            )
                          ))}
                        </ScrollView>
                      </View>
                    )}
                    {groupMedia.links.length > 0 && (
                      <View style={gi.linkList}>
                        <Text style={gi.blockTitle}>Links</Text>
                        {groupMedia.links.map(link => (
                          <Pressable key={link.id} onPress={() => Linking.openURL(link.url).catch(() => {})}>
                            <Text style={gi.linkText} numberOfLines={1}>{link.url}</Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </>
                )}
              </View>
            )}

            {/* ── Settings Tab ── */}
            {groupInfoTab === 'settings' && (
              <View style={gi2.tabContent}>
                {/* Notifications */}
                <View style={gi2.settingsSection}>
                  <Text style={gi2.settingsSectionTitle}>Notifications</Text>
                  {(['all', 'mute8h', 'mute1w', 'alwaysMute'] as const).map(opt => {
                    const labels = { all: 'All', mute8h: 'Mute 8h', mute1w: 'Mute 1 week', alwaysMute: 'Always mute' };
                    return (
                      <Pressable key={opt} style={gi2.settingsRow} onPress={() => { if (activeRoom?.id) saveNotifPref(activeRoom.id, opt); }} accessibilityRole="button">
                        <Text style={gi2.settingsLabel}>{labels[opt]}</Text>
                        {notifPref === opt && <Check size={16} color={colors.brand} />}
                      </Pressable>
                    );
                  })}
                </View>

                {/* Add to Favourites */}
                <View style={gi2.settingsSection}>
                  <Pressable style={gi2.settingsRow} onPress={() => {
                    // Previously only updated in-memory — the toggle reset every sheet open.
                    // Now persisted to AsyncStorage with the same key pattern as notif_pref_.
                    const next = !isFavourite;
                    setIsFavourite(next);
                    if (activeRoom?.id) {
                      AsyncStorage.setItem(`fav_group_${activeRoom.id}`, String(next)).catch(() => {});
                    }
                  }} accessibilityRole="button">
                    <Text style={gi2.settingsLabel}>{isFavourite ? '★ Remove from Favourites' : '☆ Add to Favourites'}</Text>
                    {isFavourite && <Check size={16} color={colors.brand} />}
                  </Pressable>
                  {/* Export Chat */}
                  <Pressable style={gi2.settingsRow} onPress={() => toast.show('Export chat — coming soon', 'info')} accessibilityRole="button">
                    <Text style={gi2.settingsLabel}>Export Chat</Text>
                    <ChevronRight size={16} color={colors.muted} />
                  </Pressable>
                </View>

                {/* Danger zone */}
                <View style={gi2.settingsSection}>
                  {canLeave && (
                    <Pressable style={gi2.settingsRow} onPress={() => { setShowGroupInfo(false); handleLeave(); }} accessibilityRole="button">
                      <LogOut size={16} color={colors.red} />
                      <Text style={[gi2.settingsLabel, { color: colors.red }]}>Leave Group</Text>
                    </Pressable>
                  )}
                  <Pressable style={gi2.settingsRow} onPress={() => toast.show('Report group — coming soon', 'info')} accessibilityRole="button">
                    <Text style={[gi2.settingsLabel, { color: colors.red }]}>Report Group</Text>
                  </Pressable>
                  {canDelete && (
                    <Pressable style={gi2.settingsRow} onPress={() => { setShowGroupInfo(false); handleDelete(); }} accessibilityRole="button">
                      <Trash2 size={16} color={colors.red} />
                      <Text style={[gi2.settingsLabel, { color: colors.red }]}>Delete Group</Text>
                    </Pressable>
                  )}
                </View>

                {/* Footer */}
                {activeRoom.createdBy && (
                  <Text style={gi2.settingsFooter}>
                    {'Created by '}{activeRoom.createdBy.name || 'Unknown'}
                  </Text>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ── Role assignment bottom sheet (long-press on member row) ── */}
      <Modal visible={!!roleSheetMember} transparent animationType="slide" onRequestClose={() => setRoleSheetMember(null)}>
        <Pressable style={gi2.roleOverlay} onPress={() => setRoleSheetMember(null)}>
          <Pressable style={gi2.roleSheet} onPress={() => {}}>
            <Text style={gi2.roleSheetTitle}>{roleSheetMember?.name}</Text>
            {/* Previously an inline list that sent 'picker_site_visit'; the backend enum is
                'picker/site_visit', so Picker always 400'd. Now one shared list. */}
            {GROUP_ROLE_OPTIONS.map(opt => (
              <Pressable key={opt.role} style={gi2.roleOption} onPress={() => handleAssignGroupRole(roleSheetMember!.id, opt.role)} accessibilityRole="button">
                <Text style={gi2.roleOptionText}>{opt.label}</Text>
              </Pressable>
            ))}
            <Pressable style={gi2.roleOption} onPress={() => handleAssignGroupRole(roleSheetMember!.id, null)} accessibilityRole="button">
              <Text style={[gi2.roleOptionText, { color: colors.muted2 }]}>Remove Role</Text>
            </Pressable>
            <Pressable style={[gi2.roleOption, { borderTopWidth: 1, borderTopColor: colors.line }]} onPress={() => setRoleSheetMember(null)} accessibilityRole="button">
              <Text style={[gi2.roleOptionText, { color: colors.muted2 }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Site Visit bottom sheet (from Group Info 4-action row, Part 3) ── */}
      <Modal visible={showGroupInfoSiteVisit} transparent animationType="slide" onRequestClose={() => setShowGroupInfoSiteVisit(false)}>
        <Pressable style={gi2.roleOverlay} onPress={() => setShowGroupInfoSiteVisit(false)}>
          <Pressable style={gi2.siteVisitSheet} onPress={() => {}}>
            <View style={gi2.siteVisitHeader}>
              <CalendarIcon size={18} color={colors.brand} />
              <Text style={gi2.siteVisitTitle}>Schedule Site Visit</Text>
              <Pressable onPress={() => setShowGroupInfoSiteVisit(false)} hitSlop={8}><X size={18} color={colors.ink} /></Pressable>
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20, gap: 10 }} keyboardShouldPersistTaps="handled">
              <Text style={gi2.siteVisitLabel}>Date</Text>
              {/* Previously a free-typed YYYY-MM-DD box (typos, past dates); now the native picker. */}
              <DateField value={siteVisitForm.date} onChange={v => setSiteVisitForm(f => ({ ...f, date: v }))} style={gi2.siteVisitInput} />
              <Text style={gi2.siteVisitLabel}>Time</Text>
              <TextInput style={gi2.siteVisitInput} value={siteVisitForm.time} onChangeText={v => setSiteVisitForm(f => ({ ...f, time: v }))} placeholder="e.g. 11:00 AM" placeholderTextColor={colors.muted} />
              <Text style={gi2.siteVisitLabel}>Address</Text>
              <TextInput style={gi2.siteVisitInput} value={siteVisitForm.address} onChangeText={v => setSiteVisitForm(f => ({ ...f, address: v }))} placeholder="Site address" placeholderTextColor={colors.muted} />
              <Text style={gi2.siteVisitLabel}>Notes</Text>
              <TextInput style={[gi2.siteVisitInput, { height: 72, textAlignVertical: 'top' }]} value={siteVisitForm.notes} onChangeText={v => setSiteVisitForm(f => ({ ...f, notes: v }))} placeholder="Any notes…" placeholderTextColor={colors.muted} multiline />
              <Pressable style={[gi2.siteVisitBtn, savingSiteVisit && { opacity: 0.6 }]} onPress={handleGroupInfoSiteVisit} disabled={savingSiteVisit} accessibilityRole="button">
                {savingSiteVisit ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={gi2.siteVisitBtnText}>Schedule Visit</Text>}
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Support Team bottom sheet (Part 4) ── */}
      <Modal visible={showSupportTeam} transparent animationType="slide" onRequestClose={() => setShowSupportTeam(false)}>
        <Pressable style={gi2.roleOverlay} onPress={() => setShowSupportTeam(false)}>
          <Pressable style={gi2.supportSheet} onPress={() => {}}>
            <View style={gi2.siteVisitHeader}>
              <Phone size={18} color={colors.blue} />
              <Text style={gi2.siteVisitTitle}>Support Team</Text>
              <Pressable onPress={() => setShowSupportTeam(false)} hitSlop={8}><X size={18} color={colors.ink} /></Pressable>
            </View>
            {(() => {
              const supportMembers = infoMembers.filter(m => {
                const resolved = memberRoles[m.user.id] !== undefined ? memberRoles[m.user.id] : m.groupRole || null;
                return resolved === 'support_team';
              });
              if (supportMembers.length === 0) {
                return <Text style={[gi.emptyText, { padding: 20, textAlign: 'center' }]}>No support team members assigned yet.</Text>;
              }
              return supportMembers.map((m, i) => (
                <View key={`${m.user.id}-${i}`} style={gi2.supportRow}>
                  <View style={gi.memberAvatar}>
                    <Text style={gi.memberInitial}>{(m.user.name || '?').charAt(0).toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={gi2.memberName} numberOfLines={1}>{m.user.name || 'Member'}</Text>
                  </View>
                  {!!m.user.phone && (
                    <>
                      <Pressable onPress={() => handleMemberWhatsApp(m.user.phone)} style={[gi.contactBtn, gi.contactBtnWa]} hitSlop={6} accessibilityRole="button" accessibilityLabel="WhatsApp">
                        <MessageCircle size={13} color={colors.greenText} />
                      </Pressable>
                      <Pressable onPress={() => handleMemberCall(m.user.phone)} style={gi.contactBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Call">
                        <Phone size={13} color={colors.brand} />
                      </Pressable>
                    </>
                  )}
                </View>
              ));
            })()}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Legal Team bottom sheet: members whose groupRole is 'legal_team'. Separate from Support Team. ── */}
      <Modal visible={teamSheetRole !== null} transparent animationType="slide" onRequestClose={() => setTeamSheetRole(null)}>
        <Pressable style={gi2.roleOverlay} onPress={() => setTeamSheetRole(null)}>
          <Pressable style={gi2.supportSheet} onPress={() => {}}>
            <View style={gi2.siteVisitHeader}>
              {teamSheetRole === 'banking_team' ? <Landmark size={18} color={colors.brand} /> : <Phone size={18} color={colors.brand} />}
              <Text style={gi2.siteVisitTitle}>{teamSheetRole ? groupRoleLabel(teamSheetRole) : ''}</Text>
              <Pressable onPress={() => setTeamSheetRole(null)} hitSlop={8}><X size={18} color={colors.ink} /></Pressable>
            </View>
            {(() => {
              const legalMembers = teamSheetRole ? membersWithRole(infoMembers, memberRoles, teamSheetRole) : [];
              if (legalMembers.length === 0) {
                return <Text style={[gi.emptyText, { padding: 20, textAlign: 'center' }]}>No {teamSheetRole ? groupRoleLabel(teamSheetRole).toLowerCase() : 'team'} members assigned yet.</Text>;
              }
              return legalMembers.map((m, i) => (
                <View key={`-${i}`} style={gi2.supportRow}>
                  <View style={gi.memberAvatar}>
                    <Text style={gi.memberInitial}>{(m.user.name || '?').charAt(0).toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={gi2.memberName} numberOfLines={1}>{m.user.name || 'Member'}</Text>
                  </View>
                  {!!m.user.phone && (
                    <>
                      <Pressable onPress={() => handleMemberWhatsApp(m.user.phone)} style={[gi.contactBtn, gi.contactBtnWa]} hitSlop={6} accessibilityRole="button" accessibilityLabel="WhatsApp">
                        <MessageCircle size={13} color={colors.greenText} />
                      </Pressable>
                      <Pressable onPress={() => handleMemberCall(m.user.phone)} style={gi.contactBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Call">
                        <Phone size={13} color={colors.brand} />
                      </Pressable>
                    </>
                  )}
                </View>
              ));
            })()}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Builder room: pick the property for Site Visit ── */}
      <Modal visible={showVisitPicker && activeRoom?.roomType === 'builder'} transparent animationType="slide" onRequestClose={() => setShowVisitPicker(false)}>
        <Pressable style={gi2.roleOverlay} onPress={() => setShowVisitPicker(false)}>
          <Pressable style={gi2.supportSheet} onPress={() => {}}>
            <View style={gi2.siteVisitHeader}>
              <CalendarIcon size={18} color={colors.brand} />
              <Text style={gi2.siteVisitTitle}>Select property</Text>
              <Pressable onPress={() => setShowVisitPicker(false)} hitSlop={8}><X size={18} color={colors.ink} /></Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {builderProjects.map(project => (
                <Pressable
                  key={project.id}
                  style={gi2.supportRow}
                  onPress={() => { setSiteVisitTarget({ id: project.id, name: project.name }); setShowVisitPicker(false); setShowBookVisit(true); }}
                  accessibilityRole="button"
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={gi2.memberName} numberOfLines={1}>{project.name}</Text>
                    {!!(project.location || project.city) && (
                      <Text style={gi2.memberMeta} numberOfLines={1}>{[project.location, project.city].filter(Boolean).join(', ')}</Text>
                    )}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── QR Code Modal (Part 5) ── */}
      <Modal visible={showQrModal} transparent animationType="fade" onRequestClose={() => setShowQrModal(false)}>
        <View style={gi2.qrOverlay}>
          <View style={gi2.qrSheet}>
            <Pressable style={gi2.qrClose} onPress={() => setShowQrModal(false)} hitSlop={8}><X size={22} color={colors.ink} /></Pressable>
            <Text style={gi2.qrHeading}>Scan to join</Text>
            {loadingInvite ? (
              <ActivityIndicator color={colors.brand} style={{ marginVertical: 40 }} />
            ) : groupInvite?.inviteUrl ? (
              <>
                <View style={gi2.qrBox}>
                  <QRCode value={groupInvite.inviteUrl} size={200} color={colors.night} backgroundColor={colors.white} quietZone={12} />
                </View>
              </>
            ) : (
              <Text style={gi2.qrFallback}>{groupInvite?.inviteUrl || 'Could not load invite link'}</Text>
            )}
            <Text style={gi2.qrGroupName} numberOfLines={1}>{roomDisplayName(activeRoom)}</Text>
            <Text style={gi2.qrMemberCount}>{infoMembers.length} {infoMembers.length === 1 ? 'member' : 'members'}</Text>
            <View style={gi2.qrActions}>
              <Pressable style={gi2.qrBtn} onPress={async () => { if (!groupInvite?.inviteUrl) return; try { await Share.share({ message: groupInvite.inviteUrl, url: groupInvite.inviteUrl }); } catch { await Clipboard.setStringAsync(groupInvite.inviteUrl); toast.show('Link copied', 'success'); } }} accessibilityRole="button">
                <Share2 size={16} color={colors.white} />
                <Text style={gi2.qrBtnText}>Share Link</Text>
              </Pressable>
              <Pressable style={[gi2.qrBtn, gi2.qrBtnOutline]} onPress={async () => { if (!groupInvite?.inviteUrl) return; await Clipboard.setStringAsync(groupInvite.inviteUrl); toast.show('Link copied', 'success'); }} accessibilityRole="button">
                <LinkIcon size={16} color={colors.brand} />
                <Text style={[gi2.qrBtnText, { color: colors.brand }]}>Copy Link</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Share sheet (tracked link, QR, brochure) for a builder's property —
          opened from the card's Share icon or the detail sheet's Share button.
          Join Group button appears only in property groups (roomType === 'project'),
          not in builder or area rooms, because property groups are the discussion space
          for a specific property's interested buyers. */}
      {/* Join Group page (opened by tapping a card for a group not yet joined). */}
      <JoinGroupPage
        visible={!!propertyGroupSheet}
        inv={propertyGroupSheet?.inv ?? null}
        room={propertyGroupSheet
          ? (roomByProjectId.get(propertyGroupSheet.projectId)
            ?? discoverRooms.find(r => String(r.project?.id || '') === propertyGroupSheet.projectId)
            ?? null)
          : null}
        requestSent={false}
        joining={!!propertyGroupSheet?.joining}
        onRequest={handleSheetJoin}
        onCancel={() => setPropertyGroupSheet(null)}
      />

      {/* Property Group Info screen (View Group). Direct join only, no request step. */}
      <PropertyGroupInfo
        visible={!!groupInfoScreen}
        onClose={() => setGroupInfoScreen(null)}
        inv={groupInfoScreen?.inv ?? null}
        projectId={groupInfoScreen?.projectId ?? ''}
        room={groupInfoScreen
          ? roomByProjectId.get(groupInfoScreen.projectId)
            ?? discoverRooms.find(r => String(r.project?.id || '') === groupInfoScreen.projectId)
            ?? null
          : null}
        joinState={groupInfoScreen && roomByProjectId.has(groupInfoScreen.projectId) ? 'member' : 'none'}
        isPrivate={false}
        joining={!!groupInfoScreen?.joining}
        onJoin={handleInfoJoin}
        onRequestJoin={handleInfoJoin}
        onOpenChat={handleInfoOpenChat}
      />

      {shareProject && (
        <ShareModal
          project={shareProject}
          onClose={() => setShareProject(null)}
          showJoinGroup={activeRoom?.roomType === 'project'}
          onJoinGroup={() => {
            if (shareProject?.id) {
              handleJoinPropertyGroup(shareProject.id);
            }
          }}
        />
      )}
      {/* "Visiting Card bhejo" confirm sheet. Gated on cardActionsAllowed as
          well as the flag, so it can never open over an area or AI room. */}
      <VisitingCardSendSheet
        visible={showCardSend && !!activeRoom && cardActionsAllowed}
        sending={sendingCard}
        onClose={() => setShowCardSend(false)}
        onConfirm={sendVisitingCard}
        onEditCard={openMyCardFromSheet}
      />

      {/* "Schedule site visit" sheet. Same gate as the attach entry, so it can never
          open over a builder, area or AI room. */}
      {/* Builder rooms reuse this sheet for the property picked in the Site Visit pill;
          previously it could only open in a project room. */}
      <ScheduleSiteVisitSheet
        visible={showScheduleVisit && !!activeRoom && (scheduleVisitAllowed || (activeRoom.roomType === 'builder' && !!siteVisitTarget))}
        projectId={activeRoom?.roomType === 'builder' ? siteVisitTarget?.id : activeRoom?.project?.id}
        projectName={activeRoom?.roomType === 'builder' ? siteVisitTarget?.name : (activeRoom?.project as any)?.name || (activeRoom?.project as any)?.projectName}
        onClose={() => { setShowScheduleVisit(false); setSiteVisitTarget(null); }}
      />
      <BookSiteVisitSheet
        visible={showBookVisit && !!activeRoom && (scheduleVisitAllowed || (activeRoom.roomType === 'builder' && !!siteVisitTarget))}
        projectId={activeRoom?.roomType === 'builder' ? siteVisitTarget?.id : activeRoom?.project?.id}
        projectName={activeRoom?.roomType === 'builder' ? siteVisitTarget?.name : (activeRoom?.project as any)?.name || (activeRoom?.project as any)?.projectName}
        onClose={() => { setShowBookVisit(false); setSiteVisitTarget(null); }}
        // Agents, builders and admins can still schedule a visit for one of their CRM leads.
        onUseCrmLead={['agent', 'builder', 'admin'].includes(user?.role || '')
          ? () => { setShowBookVisit(false); setShowScheduleVisit(true); }
          : undefined}
      />


      {/* ── Disappearing messages options (WhatsApp-style) ── */}
      <Modal visible={showDisappear} transparent animationType="slide" onRequestClose={() => setShowDisappear(false)}>
        <Pressable style={pd.overlay} onPress={() => setShowDisappear(false)}>
          <Pressable style={pd.sheet} onPress={() => {}}>
            <View style={pd.head}>
              <Clock size={18} color={colors.brand} />
              <View style={{ flex: 1 }}>
                <Text style={pd.headTitle}>Disappearing messages</Text>
                <Text style={pd.headSub}>AI Assist ke messages chosen time ke baad apne aap gayab honge</Text>
              </View>
              <Pressable onPress={() => setShowDisappear(false)} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
            </View>
            <View style={{ gap: 2 }}>
              {DISAPPEAR_OPTIONS.map(opt => (
                <Pressable
                  key={opt.ms}
                  style={dp.optRow}
                  onPress={async () => {
                    setDisappearMs(opt.ms);
                    await disappearStorage.set(opt.ms);
                    setShowDisappear(false);
                    toast.show(opt.ms ? `Messages disappear after ${opt.label}` : 'Disappearing off', 'success');
                  }}
                >
                  <Text style={dp.optLabel}>{opt.label}</Text>
                  {disappearMs === opt.ms && <Check size={17} color={colors.brand} />}
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Property DETAILS Drawer (Bottom Sheet) ──
          The dedicated property surface for a project room: identity, the full
          details table and the read-only unit grid. Opened by the building icon
          in the thread header.

          This content used to live inside the ⋮ drawer together with the share
          rows. Why that was wrong: the user reported the property's details
          being hidden in a 3-dot menu and asked for a separate drawer for them.
          The pd.drawer* styles are REUSED rather than forked, so the two drawers
          cannot drift apart visually — including the pd.drawerScroll
          `flexShrink: 1`, which is the documented fix for a scroller inside a
          content-sized sheet (flex: 1 lays it out at height 0).

          `visible` is gated on activeRoom as well: the JSX below dereferences
          activeRoom.name with no optional chaining, and closeRoom() can race an
          open drawer (another member deleting the group does exactly that). */}
      <Modal
        visible={propertyDetailsVisible && !!activeRoom}
        transparent
        animationType="slide"
        onRequestClose={() => setPropertyDetailsVisible(false)}
      >
        <Pressable style={pd.drawerOverlay} onPress={() => setPropertyDetailsVisible(false)}>
          <Pressable style={pd.drawerSheet} onPress={() => {}}>
            <View style={pd.drawerHeader}>
              <Text style={pd.drawerTitle}>Property Details</Text>
              <Pressable onPress={() => setPropertyDetailsVisible(false)} hitSlop={8}>
                <X size={20} color={colors.ink} />
              </Pressable>
            </View>

            <ScrollView
              style={pd.drawerScroll}
              contentContainerStyle={pd.drawerContent}
              // The unit grid contains horizontal ScrollViews, so the vertical
              // parent has to allow nesting on Android.
              nestedScrollEnabled
              // Was false in the old single drawer. An invisible scrollbar is
              // what made a sheet that DID have more content below read as
              // "cut off".
              showsVerticalScrollIndicator
            >
              {/* Identity. Read from `proj` (the room projection), not from the
                  fetched project, so it paints on the FIRST frame — the fetch
                  below only fills the table and the grid.
                  This used to be wrapped in `{(proj || activeRoom.project) && (() => {
                  const property = proj || (activeRoom.project as any); … })()}` — a
                  tautology, because `proj` IS `activeRoom.project` (see its
                  declaration). One source of truth instead. */}
              {proj && (
                <View style={pd.drawerPropertyHeader}>
                  {proj.media?.coverImage?.url ? (
                    <Image 
                      source={{ uri: proj.media.coverImage.url }} 
                      style={pd.drawerThumb} 
                      resizeMode="cover" 
                    />
                  ) : (
                    <View style={pd.drawerIconBox}>
                      <Building2 size={24} color={colors.brand} />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={pd.drawerPropertyName} numberOfLines={2}>
                      {proj.projectName || activeRoom.name}
                    </Text>
                    {!![proj.location, proj.city].filter(Boolean).length && (
                      <Text style={pd.drawerPropertyMeta} numberOfLines={1}>
                        📍 {[proj.location, proj.city].filter(Boolean).join(', ')}
                      </Text>
                    )}
                    {proj.pricing?.startingPrice && (
                      <Text style={pd.drawerPropertyPrice}>
                        {fmtPrice(proj.pricing.startingPrice)}+
                      </Text>
                    )}
                  </View>
                </View>
              )}

              {/* ── Action buttons row ──────────────────────────────────────────
                  5 quick-action pills just below the cover/name and above the
                  details table: Quotation, Share, QR, Map, Brochure.
                  Uses drawerProject for slug/lat/lng/brochure once loaded;
                  falls back to proj (room projection) for name/price if null.
                  Previous behaviour: none — these buttons did not exist in this
                  drawer at all; the user had to leave the group to find them. */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={pd.drawerActionBtnRow}
                style={{ marginBottom: 12 }}
              >
                {/* Quotation */}
                <Pressable
                  style={pd.drawerActionBtn}
                  onPress={() => {
                    const pName = drawerProject?.name || (proj?.projectName) || activeRoom.name;
                    const pId   = drawerProject?.id || drawerProjectId || '';
                    setPropertyDetailsVisible(false);
                    router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: pId } } as any);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Quotation"
                >
                  <FileText size={18} color={colors.brand} />
                  <Text style={pd.drawerActionBtnLabel}>Quotation</Text>
                </Pressable>

                {/* Share Link */}
                <Pressable
                  style={pd.drawerActionBtn}
                  onPress={() => {
                    const slug = drawerProject?.slug;
                    const pName = drawerProject?.name || (proj?.projectName) || activeRoom.name;
                    Share.share({ message: slug ? `https://homeintown.in/projects/${slug}` : pName });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Share link"
                >
                  <Share2 size={18} color={colors.brand} />
                  <Text style={pd.drawerActionBtnLabel}>Share</Text>
                </Pressable>

                {/* QR */}
                <Pressable
                  style={pd.drawerActionBtn}
                  onPress={() => setDetailDrawerQrVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="QR code"
                >
                  <QrCode size={18} color={colors.brand} />
                  <Text style={pd.drawerActionBtnLabel}>QR</Text>
                </Pressable>

                {/* Map */}
                <Pressable
                  style={pd.drawerActionBtn}
                  onPress={() => {
                    const lat = drawerProject?.latitude;
                    const lng = drawerProject?.longitude;
                    const mapLink = drawerProject?.googleMapLink || (proj as any)?.googleMapLink;
                    if (lat && lng) {
                      Linking.openURL(`geo:${lat},${lng}?q=${lat},${lng}`).catch(() => {});
                    } else if (mapLink) {
                      Linking.openURL(mapLink).catch(() => {});
                    } else {
                      toast.show('Location not available', 'info');
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Open in map"
                >
                  <MapPin size={18} color={colors.brand} />
                  <Text style={pd.drawerActionBtnLabel}>Map</Text>
                </Pressable>

                {/* Brochure */}
                <Pressable
                  style={pd.drawerActionBtn}
                  onPress={() => {
                    const brochureUrl: string | null = dBrochure ?? null;
                    const pName = drawerProject?.name || (proj?.projectName) || activeRoom.name;
                    if (brochureUrl) {
                      Share.share({ message: `Brochure: ${pName}`, url: brochureUrl });
                      Linking.openURL(brochureUrl).catch(() => {});
                    } else {
                      toast.show('No brochure', 'info');
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Brochure"
                >
                  <FileText size={18} color={colors.brand} />
                  <Text style={pd.drawerActionBtnLabel}>Brochure</Text>
                </Pressable>
              </ScrollView>

              {/* Details — the structured replacement for the suppressed `📋`
                  server dump.

                  FOUR honest states, where there used to be effectively one.
                  Previous behaviour: `loading && !project ? spinner : rows.length
                  ? rows : null` — so "no project id on this room" (the fetch
                  effect early-returns, so not even the spinner ran) and "the
                  fetch rejected" (swallowed by `.catch(() => {})`) both rendered
                  null, identical to a property that genuinely had nothing. That
                  is the "Details section vanishes" defect: the user could not
                  tell a failure from an empty property, and had no way to retry.
                  A loaded project is never empty here — transformProject defaults
                  type and projectStatus, so Type and Possession always exist.

                  The error is a BANNER ABOVE the rows, not a branch that replaces
                  them. It used to be tested before `dDetails.length > 0`, which
                  put this drawer back in the business of lying, only in the other
                  direction: `drawerProject` survives until `drawerProjectId`
                  changes while the fetch effect re-runs on EVERY drawer open, so
                  a refresh that failed after a good load (a 429 past getById's
                  TTL is the recurring case in this app) replaced the whole table
                  while the identity block above and the unit grid below —
                  `dUnits`, read off that same `drawerProject` — kept rendering
                  the project. A failed REFRESH must not hide data still in
                  state; only a failed FIRST load may show nothing, and that
                  still happens for free because `dDetails` is [] until a project
                  lands. */}
              <View style={pd.drawerSection}>
                <Text style={pd.drawerSectionTitle}>Details</Text>
                {!drawerProjectId ? (
                  <Text style={pd.drawerNote}>No property linked to this group</Text>
                ) : (drawerLoading && !drawerProject) ? (
                  <ActivityIndicator color={colors.brand} style={{ paddingVertical: 10 }} />
                ) : (
                  <>
                    {!!drawerError && (
                      <View style={pd.drawerErrorBlock}>
                        <Text style={pd.drawerErrorText}>{drawerError}</Text>
                        <Pressable
                          style={pd.drawerRetryBtn}
                          onPress={retryDrawerFetch}
                          disabled={drawerLoading}
                          accessibilityRole="button"
                          accessibilityLabel="Retry loading property details"
                        >
                          <Text style={pd.drawerRetryText}>{drawerLoading ? 'Retrying…' : 'Retry'}</Text>
                        </Pressable>
                      </View>
                    )}
                    {dDetails.map(row => (
                      <View key={row.label} style={pd.drawerDetailRow}>
                        <Text style={pd.drawerDetailLabel}>{row.label}</Text>
                        <Text
                          style={pd.drawerDetailValue}
                          numberOfLines={row.label === 'Amenities' ? 2 : undefined}
                        >
                          {row.value}
                        </Text>
                      </View>
                    ))}
                  </>
                )}
              </View>

              {/* Unit availability — READ-ONLY, deliberately (canEdit={false}).
                  The user asked for availability, not editing; owner editing stays
                  in the viewProperty sheet's grid + UnitSetupForm, reached via
                  builder group → property card → View Details. Freshness comes
                  from the setDrawerProject patch in the onProjectUnitsUpdated
                  effect, which is the drawer's ONLY unit write path.

                  Units come from `dUnits` (the fetched project), never from the
                  room projection: `units` is not in ROOM_PROJECT_FIELDS, so the
                  previous `activeRoom.project.units` guard could never pass.

                  No pd.drawerSectionTitle here: UnitGrid renders its OWN header
                  ("Unit Availability" + "N/M vacant"), so a wrapper title printed
                  the label twice. The length guard is belt-and-braces — UnitGrid
                  already returns null for an empty array — and keeps the empty
                  section wrapper and its margin out of the tree. */}
              {/* Plot Map entry (thread header building icon -> this drawer). Same
                  gate as the property sheet: plot project and E1 200. */}
              {!!drawerProject?.slug && (
                <View style={pd.drawerSection}>
                  <PlotMapEntry
                    slug={drawerProject.slug}
                    projectId={drawerProject.id}
                    propertyType={drawerProject.propertyType}
                    projectType={drawerProject.type}
                    onBeforeNavigate={() => setPropertyDetailsVisible(false)}
                  />
                  <PlotBookingStatusRow
                    slug={drawerProject.slug}
                    propertyType={drawerProject.propertyType}
                    projectType={drawerProject.type}
                    style={{ paddingHorizontal: 0, paddingBottom: 0, marginTop: 8 }}
                  />
                </View>
              )}
              {dUnits.length > 0 && (
                <View style={pd.drawerSection}>
                  <UnitGrid
                    units={dUnits}
                    canEdit={false}
                    onChangeStatus={async () => {}}
                    busyUnitId={null}
                  />
                </View>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Builder card Share & Open popup. Centered over the chat, same rows as the
          property header's Share & Open list, for the tapped card's property. */}
      <Modal visible={!!shareOpenFor} transparent animationType="fade" onRequestClose={closeShareOpen}>
        <Pressable style={pd.drawerQrOverlay} onPress={closeShareOpen}>
          <Pressable style={pd.shareOpenCard} onPress={() => {}}>
            <Text style={pd.drawerQrTitle} numberOfLines={1}>{shareOpenFor?.name || ''}</Text>
            {shareOpenLoading || !shareOpenProject ? (
              <ActivityIndicator color={colors.brand} style={{ marginVertical: 24 }} />
            ) : shareOpenMode === 'qr' ? (
              <>
                {shareOpenProject.slug ? (
                  <View style={pd.drawerQrBox}>
                    <QRCode value={`https://homeintown.in/projects/${shareOpenProject.slug}`} size={200} />
                  </View>
                ) : (
                  <Text style={pd.drawerQrUnavailable}>Link not available</Text>
                )}
                <Pressable style={pd.shareOpenBack} onPress={() => setShareOpenMode('list')} accessibilityRole="button">
                  <Text style={pd.drawerActionLabel}>Back</Text>
                </Pressable>
              </>
            ) : (
              <View style={{ alignSelf: 'stretch', marginTop: 12 }}>
                {buildShareOpenItems({
                  brochureUrl: oneUrl(shareOpenProject.brochureUrl),
                  galleryImages: mediaUrls(shareOpenProject.galleryImages),
                  videos: mediaUrls(shareOpenProject.videos),
                  googleMapLink: shareOpenProject.googleMapLink,
                  latitude: shareOpenProject.latitude,
                  longitude: shareOpenProject.longitude,
                }).map(item => (
                  <Pressable key={item.key} style={pd.drawerActionRow} onPress={() => runShareOpenItem(item.key)}>
                    <Text style={pd.drawerActionLabel}>{item.label}</Text>
                    <Text style={ph.rowChevron}>›</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* QR code modal — opened from the action buttons row in the property
          details drawer. Slug comes from drawerProject when loaded; proj
          (room projection) has no slug field. */}
      <Modal
        visible={detailDrawerQrVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDetailDrawerQrVisible(false)}
      >
        <Pressable style={pd.drawerQrOverlay} onPress={() => setDetailDrawerQrVisible(false)}>
          <Pressable style={pd.drawerQrSheet} onPress={() => {}}>
            <Text style={pd.drawerQrTitle}>Property QR Code</Text>
            <Text style={pd.drawerQrSub} numberOfLines={1}>
              {drawerProject?.name || (proj?.projectName) || activeRoom?.name || ''}
            </Text>
            {drawerProject?.slug ? (
              <View style={pd.drawerQrBox}>
                <QRCode
                  value={`https://homeintown.in/projects/${drawerProject.slug}`}
                  size={200}
                />
              </View>
            ) : (
              <Text style={pd.drawerQrUnavailable}>Link not available</Text>
            )}
            <Pressable style={pd.drawerQrClose} onPress={() => setDetailDrawerQrVisible(false)}>
              <X size={18} color={colors.ink} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Property ACTIONS Drawer (Bottom Sheet) ──
          Opened by the ⋮ in the thread header. It used to also carry the
          identity block, the Details table and the unit grid; all three MOVED to
          the dedicated details drawer above, because burying the property's
          details behind a 3-dot menu is exactly what the user objected to. What
          is left is the seven share/open rows and nothing else.

          Same activeRoom gate as the details drawer, for the same reason. */}
      <Modal 
        visible={propertyDrawerVisible && !!activeRoom} 
        transparent 
        animationType="slide" 
        onRequestClose={() => setPropertyDrawerVisible(false)}
      >
        <Pressable style={pd.drawerOverlay} onPress={() => setPropertyDrawerVisible(false)}>
          <Pressable style={pd.drawerSheet} onPress={() => {}}>
            {/* Header with close button. Retitled from 'Property Details' to
                'Actions': the details are no longer in here, so the old title
                promised content this sheet does not have. */}
            <View style={pd.drawerHeader}>
              <Text style={pd.drawerTitle}>Actions</Text>
              <Pressable onPress={() => setPropertyDrawerVisible(false)} hitSlop={8}>
                <X size={20} color={colors.ink} />
              </Pressable>
            </View>

            <ScrollView 
              style={pd.drawerScroll} 
              contentContainerStyle={pd.drawerContent} 
              nestedScrollEnabled
              // Was false. An invisible scrollbar is what made a sheet that DID
              // have more content below read as "cut off".
              showsVerticalScrollIndicator
            >
              {/* Actions — the seven rows the user listed, in their order.
                  A row whose asset does not exist is NOT RENDERED: not rendered
                  and disabled, and not rendered-then-toasting. Open in Map used to
                  do the latter ("No map location available"), which is a dead
                  button that only admits it on tap. */}
              {/* A `pd.drawerSectionTitle` reading "ACTIONS" used to open this
                  block. It is gone because the sheet's own header now says
                  Actions — it was only needed back when this section sat below
                  Details and the unit grid and had to label itself. The View
                  stays: it carries the section's horizontal padding. */}
              <View style={pd.drawerSection}>
                {/* Group card actions (decision 1c): this drawer IS the project
                    room's ⋮ menu. They do not depend on the project fetch, so
                    they sit above its error banner and always render. */}
                {cardActionsAllowed && (
                  <>
                    <Pressable style={pd.drawerActionRow} onPress={openCardSend} accessibilityRole="button">
                      <IdCard size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Visiting Card bhejo</Text>
                      <ChevronLeft size={16} color={colors.muted} style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} />
                    </Pressable>
                    <Pressable style={pd.drawerActionRow} onPress={openQuotationForRoom} accessibilityRole="button">
                      <FileText size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Quotation banao</Text>
                      <ChevronLeft size={16} color={colors.muted} style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} />
                    </Pressable>
                  </>
                )}
                {/* Previously only builders could upload properties and have them appear in groups;
                    now all roles can upload properties from within any group via the standard
                    property upload form. The backend auto-creates the property's group on upload. */}
                <Pressable style={pd.drawerActionRow} onPress={() => { setPropertyDrawerVisible(false); router.push('/(dashboard)/add-project' as any); }} accessibilityRole="button">
                  <Plus size={20} color={colors.brand} />
                  <Text style={pd.drawerActionLabel}>Upload Properties</Text>
                  <ChevronLeft size={16} color={colors.muted} style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} />
                </Pressable>
                {/* Failed fetch, said out loud — the same banner-over-the-rows
                    treatment the Details section got, for the same reason.
                    Previous behaviour: `drawerError` is set for EITHER drawer by
                    the shared fetch effect, but only Details rendered it, so a
                    rejected getById here collapsed this sheet to Share Property
                    Link + Share QR Code (those two hang off hasProjectMedia,
                    which needs only the room projection) with nothing to say why
                    the brochure, gallery and video rows were gone. It looked
                    exactly like a property with no assets.

                    A banner, not a branch: the rows below come from
                    `drawerProject`, which survives a failed REFRESH, so replacing
                    them would hide assets that are still usable. And the
                    "genuinely nothing to share" case can never wear this banner,
                    because it renders only when drawerError is set — it is the
                    presence of this block that separates "could not load" from
                    "nothing here". */}
                {!!drawerError && (
                  <View style={pd.drawerErrorBlock}>
                    <Text style={pd.drawerErrorText}>{drawerError}</Text>
                    <Pressable
                      style={pd.drawerRetryBtn}
                      onPress={retryDrawerFetch}
                      disabled={drawerLoading}
                      accessibilityRole="button"
                      accessibilityLabel="Retry loading property actions"
                    >
                      <Text style={pd.drawerRetryText}>{drawerLoading ? 'Retrying…' : 'Retry'}</Text>
                    </Pressable>
                  </View>
                )}

                {/* Share PDF and Share Brochure are BOTH shipped on purpose and
                    share one guard, so they appear together or not at all. The
                    user listed "share pdf" and "share brochure" as separate items
                    in their spec, was shown that media.brochurePdf is a SINGLE
                    file, and chose to keep both labels rather than merge them.
                    Without this note the next reader will "fix" it into one row.
                    Both call the same handler with the same resolved URL — there
                    is no second download path. The arrow matters: a bare
                    `onPress={handleDownloadPdf}` would pass the press event
                    object in as the URL. */}
                {!!dBrochure && (
                  <>
                    <Pressable style={pd.drawerActionRow} onPress={() => handleDownloadPdf(dBrochure)}>
                      <FileText size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Share PDF</Text>
                      <ChevronLeft 
                        size={16} 
                        color={colors.muted} 
                        style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                      />
                    </Pressable>

                    <Pressable style={pd.drawerActionRow} onPress={() => handleDownloadPdf(dBrochure)}>
                      <FileText size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Share Brochure</Text>
                      <ChevronLeft 
                        size={16} 
                        color={colors.muted} 
                        style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                      />
                    </Pressable>
                  </>
                )}

                {/* The label used to read `Share Gallery (N photos)` with
                    N = dGallery.length. That number could LIE: it counts the
                    project's media.galleryImages as this client sees them, while
                    handleDownloadGallery goes through shareApi.galleryDownload(pid)
                    and the SERVER decides what ends up in the zip. Sourcing both
                    from one place would need a second request, so the count is
                    dropped rather than guessed. dGallery.length > 0 stays as the
                    render guard — that is a presence check, not a count claim. */}
                {dGallery.length > 0 && (
                  <Pressable style={pd.drawerActionRow} onPress={handleDownloadGallery}>
                    <ImageIcon size={20} color={colors.brand} />
                    <Text style={pd.drawerActionLabel}>Share Gallery</Text>
                    <ChevronLeft 
                      size={16} 
                      color={colors.muted} 
                      style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                    />
                  </Pressable>
                )}

                {/* Videos are links, not files — see handleShareVideos. The count
                    is appended only when it adds something. */}
                {dVideos.length > 0 && (
                  <Pressable style={pd.drawerActionRow} onPress={() => handleShareVideos(dVideos)}>
                    <Share2 size={20} color={colors.brand} />
                    <Text style={pd.drawerActionLabel}>
                      {dVideos.length > 1 ? `Share Videos (${dVideos.length})` : 'Share Videos'}
                    </Text>
                    <ChevronLeft 
                      size={16} 
                      color={colors.muted} 
                      style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                    />
                  </Pressable>
                )}

                {hasProjectMedia && (
                  <>
                    <Pressable style={pd.drawerActionRow} onPress={handleShareLink}>
                      <LinkIcon size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Share Property Link</Text>
                      <ChevronLeft 
                        size={16} 
                        color={colors.muted} 
                        style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                      />
                    </Pressable>

                    <Pressable style={pd.drawerActionRow} onPress={handleDownloadQr}>
                      <QrCode size={20} color={colors.brand} />
                      <Text style={pd.drawerActionLabel}>Share QR Code</Text>
                      <ChevronLeft 
                        size={16} 
                        color={colors.muted} 
                        style={{ transform: [{ rotate: '180deg' }], marginLeft: 'auto' }} 
                      />
                    </Pressable>
                  </>
                )}

                {!!dMapUrl && (
                  <Pressable 
                    style={pd.drawerActionRow}
                    onPress={() => {
                      Linking.openURL(dMapUrl).catch(() => toast.show('Could not open map', 'error'));
                    }}
                  >
                    <MapPin size={20} color={colors.brand} />
                    <Text style={pd.drawerActionLabel}>Open in Map</Text>
                    <ExternalLink size={16} color={colors.muted} style={{ marginLeft: 'auto' }} />
                  </Pressable>
                )}

                {/* A 'View Full Details' row used to sit here, opening
                    handlePropertyViewDetails. It is deleted: it was the one place
                    the drawer was a doorway into a SECOND property surface, and
                    everything it showed is now the Details section above.
                    Accepted navigation (design review #6): Unit Setup, Edit
                    Project and Layout Plan are reached via builder group →
                    property card → View Details → those actions. No doorway back
                    into viewProperty is to be re-added from inside a project
                    room. */}

                {/* A "No shareable files for this property yet." fallback used
                    to close this block, guarded by a has-any-action constant.
                    The line, the constant and the muted empty-state style in
                    `pd` are all DELETED, because the state they covered cannot
                    happen: that constant ORed in `hasProjectMedia`, which is
                    `!!(proj?.slug || proj?.id || proj?._id)` and so true in every
                    project room. This drawer therefore always renders at least
                    the Share Property Link and Share QR Code rows, which makes
                    the fallback unreachable correctly rather than by accident. */}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Off-screen QR renderer used only by Download QR. It is deliberately
          not a modal, so choosing a specific menu action never opens the generic
          Share bottom sheet shown in the bug screenshot. */}
      {qrExport && (
        <View pointerEvents="none" style={s.qrExporter}>
          <QRCode
            value={qrExport.url}
            size={320}
            color={colors.night}
            backgroundColor={colors.white}
            quietZone={16}
            getRef={(node: any) => { qrRef.current = node; }}
          />
        </View>
      )}

      {/* ── Lead detected from a free-text message (like the website) ──
          Shows the parsed requirement; confirming runs matching + saves the lead. */}
      <Modal visible={!!leadDetect} transparent animationType="slide" onRequestClose={() => setLeadDetect(null)}>
        <Pressable style={ld.overlay} onPress={() => setLeadDetect(null)}>
          <Pressable style={ld.sheet} onPress={() => {}}>
            <View style={ld.head}>
              <Sparkles size={18} color={colors.brand} />
              <View style={{ flex: 1 }}>
                <Text style={ld.title}>Requirement detected</Text>
                <Text style={ld.sub}>Aapke message se ye detail mili — confirm karke match dekhein</Text>
              </View>
              <Pressable onPress={() => setLeadDetect(null)} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
            </View>

            {(() => {
              const p = leadDetect?.extraction?.params || {};
              const intent = leadDetect?.extraction?.intent || 'requirement';
              const rows: { label: string; value: string }[] = [];
              const push = (label: string, v: any) => { if (v != null && String(v).trim()) rows.push({ label, value: String(v) }); };
              push('Looking to', intent === 'inventory' ? 'Sell / List' : 'Buy / Rent');
              push('Property type', p.propertyType);
              push('BHK', p.bhkType);
              push('Location', p.location || p.locationRaw);
              push('City', p.city);
              push('Budget', p.budget ? `₹${p.budget}L${p.budgetMax ? ` – ₹${p.budgetMax}L` : ''}` : '');
              push('Possession', p.possessionNeeded);
              return (
                <View style={ld.card}>
                  {rows.length ? rows.map((r, i) => (
                    <View key={i} style={ld.row}>
                      <Text style={ld.rowLabel}>{r.label}</Text>
                      <Text style={ld.rowValue} numberOfLines={1}>{r.value}</Text>
                    </View>
                  )) : <Text style={ld.rowValue}>Basic requirement detected.</Text>}
                </View>
              );
            })()}

            <View style={ld.actions}>
              <Pressable onPress={() => setLeadDetect(null)} style={ld.dismissBtn}>
                <Text style={ld.dismissText}>Dismiss</Text>
              </Pressable>
              <Pressable onPress={confirmDetectedLead} disabled={confirmingLead} style={[ld.findBtn, confirmingLead && { opacity: 0.6 }]}>
                {confirmingLead
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <><Search size={14} color="#fff" /><Text style={ld.findText}>Find Matches</Text></>}
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Your Matches ──
          Opened by the hub's Matching pill. Rows are MatchResultCard, the SAME
          card the AI Assist results bubble renders, imported rather than
          re-implemented: this sheet used to draw its own `mts` lookalike that had
          already drifted (no cover image, no score pill, no Join Group) and was
          fed fabricated demo rows. Join Group runs through
          handleJoinPropertyGroup, so it works from here exactly as it does in
          the chat — wrapped to dismiss this sheet first, see the call site. ── */}
      {/* A bare `{console.log(...)}` debug child used to sit here. It returned
          `void`, which is not a valid ReactNode, so it was the source of the
          file's only TypeScript error (TS2769 reported on the enclosing
          KeyboardAvoidingView) and it logged on every single render. */}
      {matchingSheet}

      {/* ── Profile Picture Upload Modal ────────────────────────────────────────── */}
      <Modal visible={showProfilePicModal} transparent animationType="slide" onRequestClose={() => setShowProfilePicModal(false)}>
        <Pressable style={pd.overlay} onPress={() => setShowProfilePicModal(false)}>
          <Pressable style={pd.sheet} onPress={() => {}}>
            <View style={pd.header}>
              <Text style={pd.title}>Update Profile Picture</Text>
              <Pressable onPress={() => setShowProfilePicModal(false)} hitSlop={8}>
                <X size={20} color={colors.ink} />
              </Pressable>
            </View>

            <View style={{ padding: 20, gap: 24 }}>
              {/* Upload Options */}
              <View style={{ gap: 12 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>Upload Photo</Text>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <Pressable 
                    style={[pd.optButton, updatingProfilePic && { opacity: 0.6 }]}
                    onPress={() => !updatingProfilePic && handleProfilePicUpload('gallery')}
                    disabled={updatingProfilePic}
                  >
                    <ImageIcon size={20} color={colors.brand} />
                    <Text style={pd.optText}>Gallery</Text>
                  </Pressable>
                  <Pressable 
                    style={[pd.optButton, updatingProfilePic && { opacity: 0.6 }]}
                    onPress={() => !updatingProfilePic && handleProfilePicUpload('camera')}
                    disabled={updatingProfilePic}
                  >
                    <Camera size={20} color={colors.brand} />
                    <Text style={pd.optText}>Camera</Text>
                  </Pressable>
                </View>
              </View>

              {/* Property Icons */}
              <View style={{ gap: 12 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>Choose Icon</Text>
                <View style={{ 
                  flexDirection: 'row', 
                  flexWrap: 'wrap', 
                  gap: 12,
                  justifyContent: 'space-between'
                }}>
                  {PROPERTY_ICONS.map((icon, index) => (
                    <Pressable
                      key={index}
                      style={[
                        pd.iconButton,
                        updatingProfilePic && { opacity: 0.6 }
                      ]}
                      onPress={() => !updatingProfilePic && handleIconSelect(icon)}
                      disabled={updatingProfilePic}
                    >
                      <Text style={{ fontSize: 24 }}>{icon}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Remove photo. The picker only ever offered REPLACEMENTS before,
                  so once a group had a picture there was no way back to its
                  default room-type icon — DELETE /rooms/:roomId/avatar existed
                  on the server with nothing calling it.

                  Shown only when there is something to remove (activeRoom.avatar,
                  i.e. the SERVER has one — a stale local cache entry is not worth
                  offering a server delete for) and only to a caller who may
                  manage it. It is red rather than brand-orange because it is
                  destructive; the two upload buttons above keep the brand
                  treatment. */}
              {!!activeRoom?.avatar && canManageRoomAvatar && (
                <Pressable
                  style={[pd.removeRow, updatingProfilePic && { opacity: 0.6 }]}
                  onPress={() => !updatingProfilePic && handleClearAvatar()}
                  disabled={updatingProfilePic}
                  accessibilityRole="button"
                  accessibilityLabel="Remove group photo"
                >
                  <Trash2 size={18} color={colors.red} />
                  <Text style={pd.removeText}>Remove photo</Text>
                </Pressable>
              )}

              {updatingProfilePic && (
                <View style={{ alignItems: 'center', paddingVertical: 12 }}>
                  <ActivityIndicator color={colors.brand} />
                  <Text style={{ color: colors.muted, marginTop: 8 }}>Updating profile picture...</Text>
                </View>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

    </KeyboardWrapper>
    {createGroupModal}
    </>
  );
}

// ═══════════ Requirement composer (bottom sheet) ═══════════
function RequirementSheet({ visible, form, setForm, onClose, onSubmit }: {
  visible: boolean; form: any; setForm: (fn: any) => void; onClose: () => void; onSubmit: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={sh.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={sh.sheet}>
          <View style={[sh.head, { backgroundColor: colors.brand }]}>
            <Search size={18} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={sh.headTitle}>Post Client Requirement</Text>
              <Text style={sh.headSub}>Auto-match with available inventory</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8}><X size={20} color="#fff" /></Pressable>
          </View>

          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
            <Field label="Configuration" required>
              <View style={sh.chipsWrap}>
                {BHK_TYPES.map(o => (
                  <Pressable key={o} onPress={() => setForm((f: any) => ({ ...f, bhkType: o }))} style={[sh.chip, form.bhkType === o && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
                    <Text style={[sh.chipText, form.bhkType === o && { color: '#fff' }]}>{o}</Text>
                  </Pressable>
                ))}
              </View>
            </Field>

            <View style={sh.row2}>
              <Field label="Budget (Lakhs)" required flex>
                <TextInput style={sh.input} keyboardType="numeric" placeholder="e.g. 85" placeholderTextColor={colors.muted} value={form.budget} onChangeText={(v: string) => setForm((f: any) => ({ ...f, budget: v }))} />
              </Field>
              <Field label="City" flex>
                <TextInput style={sh.input} placeholder="e.g. Nagpur" placeholderTextColor={colors.muted} value={form.city} onChangeText={(v: string) => setForm((f: any) => ({ ...f, city: v }))} />
              </Field>
            </View>

            <Field label="Area / Locality" required>
              <TextInput style={sh.input} placeholder="e.g. Manish Nagar" placeholderTextColor={colors.muted} value={form.area} onChangeText={(v: string) => setForm((f: any) => ({ ...f, area: v }))} />
            </Field>

            <Field label="Possession">
              <View style={sh.chipsWrap}>
                {POSSESSION_NEEDED.map(o => (
                  <Pressable key={o.v} onPress={() => setForm((f: any) => ({ ...f, possessionNeeded: o.v }))} style={[sh.chip, form.possessionNeeded === o.v && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
                    <Text style={[sh.chipText, form.possessionNeeded === o.v && { color: '#fff' }]}>{o.l}</Text>
                  </Pressable>
                ))}
              </View>
            </Field>

            <Field label="Urgency">
              <View style={sh.chipsWrap}>
                {URGENCY.map(o => (
                  <Pressable key={o.v} onPress={() => setForm((f: any) => ({ ...f, urgency: o.v }))} style={[sh.chip, form.urgency === o.v && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
                    <Text style={[sh.chipText, form.urgency === o.v && { color: '#fff' }]}>{o.l}</Text>
                  </Pressable>
                ))}
              </View>
            </Field>

            <View style={sh.switchRow}>
              <Text style={sh.switchLabel}>Loan Required</Text>
              <Switch value={form.loanRequired} onValueChange={(v: boolean) => setForm((f: any) => ({ ...f, loanRequired: v }))} trackColor={{ true: colors.brand }} thumbColor="#fff" />
            </View>

            <Field label="Client Notes">
              <TextInput style={[sh.input, { height: 66, textAlignVertical: 'top' }]} multiline placeholder="Any extra details…" placeholderTextColor={colors.muted} value={form.clientNotes} onChangeText={(v: string) => setForm((f: any) => ({ ...f, clientNotes: v }))} />
            </Field>
          </ScrollView>

          <View style={sh.footer}>
            <Pressable onPress={onSubmit} style={[sh.submitBtn, { backgroundColor: colors.brand }]}>
              <Text style={sh.submitText}>Post & Auto-Match 🚀</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ═══════════ Inventory composer (bottom sheet) ═══════════
function InventorySheet({ visible, form, setForm, onClose, onSubmit }: {
  visible: boolean; form: any; setForm: (fn: any) => void; onClose: () => void; onSubmit: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={sh.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={sh.sheet}>
          <View style={[sh.head, { backgroundColor: colors.green }]}>
            <Building2 size={18} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={sh.headTitle}>Post Inventory Card</Text>
              <Text style={sh.headSub}>Share what you have available</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8}><X size={20} color="#fff" /></Pressable>
          </View>

          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
            <Field label="BHK Options" required>
              <TextInput style={sh.input} placeholder="e.g. 2BHK, 3BHK" placeholderTextColor={colors.muted} value={form.bhkOptions} onChangeText={(v: string) => setForm((f: any) => ({ ...f, bhkOptions: v }))} />
            </Field>

            <View style={sh.row2}>
              <Field label="Min Price (L)" required flex>
                <TextInput style={sh.input} keyboardType="numeric" placeholder="e.g. 50" placeholderTextColor={colors.muted} value={form.min} onChangeText={(v: string) => setForm((f: any) => ({ ...f, min: v }))} />
              </Field>
              <Field label="Max Price (L)" flex>
                <TextInput style={sh.input} keyboardType="numeric" placeholder="e.g. 90" placeholderTextColor={colors.muted} value={form.max} onChangeText={(v: string) => setForm((f: any) => ({ ...f, max: v }))} />
              </Field>
            </View>

            <View style={sh.row2}>
              <Field label="Area / Location" required flex>
                <TextInput style={sh.input} placeholder="e.g. Baner" placeholderTextColor={colors.muted} value={form.area} onChangeText={(v: string) => setForm((f: any) => ({ ...f, area: v }))} />
              </Field>
              <Field label="City" flex>
                <TextInput style={sh.input} placeholder="e.g. Pune" placeholderTextColor={colors.muted} value={form.city} onChangeText={(v: string) => setForm((f: any) => ({ ...f, city: v }))} />
              </Field>
            </View>

            <Field label="Possession Status">
              <View style={sh.chipsWrap}>
                {POSSESSION_STATUS.map(o => (
                  <Pressable key={o.v} onPress={() => setForm((f: any) => ({ ...f, possessionStatus: o.v }))} style={[sh.chip, form.possessionStatus === o.v && { backgroundColor: colors.green, borderColor: colors.green }]}>
                    <Text style={[sh.chipText, form.possessionStatus === o.v && { color: '#fff' }]}>{o.l}</Text>
                  </Pressable>
                ))}
              </View>
            </Field>

            <View style={sh.row2}>
              <View style={[sh.switchRow, { flex: 1, marginTop: 0 }]}>
                <Text style={sh.switchLabel}>Bank Loan</Text>
                <Switch value={form.bankLoanAvailable} onValueChange={(v: boolean) => setForm((f: any) => ({ ...f, bankLoanAvailable: v }))} trackColor={{ true: colors.green }} thumbColor="#fff" />
              </View>
              <Field label="Commission %" flex>
                <TextInput style={sh.input} keyboardType="numeric" placeholder="e.g. 2" placeholderTextColor={colors.muted} value={form.commissionPercent} onChangeText={(v: string) => setForm((f: any) => ({ ...f, commissionPercent: v }))} />
              </Field>
            </View>

            <Field label="Description">
              <TextInput style={[sh.input, { height: 66, textAlignVertical: 'top' }]} multiline placeholder="Highlights, offers…" placeholderTextColor={colors.muted} value={form.description} onChangeText={(v: string) => setForm((f: any) => ({ ...f, description: v }))} />
            </Field>
          </ScrollView>

          <View style={sh.footer}>
            <Pressable onPress={onSubmit} style={[sh.submitBtn, { backgroundColor: colors.green }]}>
              <Text style={sh.submitText}>Post Inventory 📢</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, marginBottom: 6, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  searchInput: { flex: 1, fontSize: 13, color: colors.ink },
  // Inline (expanded) search that fills the header row when the magnifier is tapped.
  searchInline: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 },
  listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 8, minHeight: 46 },
  newBtn: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1, borderColor: colors.brand, backgroundColor: colors.brandTint },
  newBtnText: { fontSize: 12, fontWeight: '800', color: colors.brand },
  // Column wrapper around the search+New row and the filter chips. listHeader
  // itself stays the row it always was, so nothing about the search field or the
  // New button moved.
  listHeaderWrap: { paddingBottom: 2 },
  // Chip row. The shape is lifted from the proven filter pills on the Projects
  // screen so the two screens do not drift apart: white fill with a neutral
  // border when inactive, brand fill when active.
  filterBar: { flexGrow: 0 },
  filterContent: { gap: 10, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, alignItems: 'center' },
  // Transparent icon buttons (no fill); the active one is a bolder icon and an
  // underlined label instead of a solid orange pill.
  filterPill: { width: 40, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  filterPillActive: { backgroundColor: 'transparent' },
  // Rounded translucent floating pill holding all the buttons (same look as the
  // floating footer); the buttons inside have no boxes of their own.
  filterRowEven: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 12, marginTop: 6, marginBottom: 4, paddingHorizontal: 4, paddingTop: 7, paddingBottom: 6, borderRadius: 30, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(49,85,231,0.10)' },
  filterItem: { flex: 1, alignItems: 'center', gap: 4 },
  filterLabel: { fontSize: 9.5, fontWeight: '700', color: colors.brand, textAlign: 'center' },
  filterLabelActive: { fontWeight: '800', textDecorationLine: 'underline' },
  filterDivider: { width: 1, height: 24, backgroundColor: colors.line, marginHorizontal: 2 },
  filterPillText: { fontSize: 11.5, fontWeight: '700', color: colors.muted2 },
  filterPillTextActive: { color: '#fff' },
  pinBadge: { backgroundColor: colors.brandTint, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  pinText: { fontSize: 9, fontWeight: '800', color: colors.brand },
  empty: { alignItems: 'center', paddingVertical: 50, gap: 10 },
  emptyText: { fontSize: 13, color: colors.muted },
  emptyHint: { fontSize: 11.5, color: colors.muted2, textAlign: 'center', paddingHorizontal: 32, lineHeight: 17 },
  joinBtn: { paddingHorizontal: 16, paddingVertical: 9, backgroundColor: colors.brand, borderRadius: 12, marginTop: 4 },
  joinBtnText: { color: '#fff', fontWeight: '700', fontSize: 12 },

  // Section headers for the single room SectionList (My Groups / Discover Groups).
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6, backgroundColor: colors.cream },
  sectionTitle: { fontSize: 12.5, fontWeight: '800', color: colors.brand, letterSpacing: 0.3 },
  sectionCountPill: { backgroundColor: colors.primaryLight, paddingHorizontal: 7, paddingVertical: 1, borderRadius: 8 },
  sectionCountText: { fontSize: 10, fontWeight: '800', color: colors.brand },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line },
  modalTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: colors.ink },
  fieldInput: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  primaryBtn: { backgroundColor: colors.brand, paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginTop: 4 },
  primaryBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },

  // Create Group modal — group-type selector pills. Same shape as the
  // existing filter pills (neutral border / white fill → active gets brand
  // fill). Two pills side-by-side, equal flex.
  createKindRow: { flexDirection: 'row', gap: 10, marginBottom: 4 },
  createKindPill: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center', borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.white },
  createKindPillActive: { borderColor: colors.brand, backgroundColor: colors.brand },
  createKindText: { fontSize: 13, fontWeight: '700', color: colors.muted2 },
  createKindTextActive: { color: '#fff' },

  // Property picker rows. ~72 px high, white card with neutral border;
  // brand-tinted background + brand border when selected.
  createProjectRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, minHeight: 72 },
  createProjectRowSelected: { borderColor: colors.brand, backgroundColor: colors.brandTint },
  createProjectThumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 },
  createProjectThumbImg: { width: 48, height: 48, borderRadius: 8 },
  createProjectName: { fontSize: 13, fontWeight: '700', color: colors.ink },
  createProjectLocation: { fontSize: 11.5, color: colors.muted, marginTop: 2 },
  createPickerEmpty: { fontSize: 13, color: colors.muted, textAlign: 'center', paddingVertical: 24 },
  // "✓ Selected: …" confirmation below the picker list.
  createPickerConfirm: { fontSize: 12, fontWeight: '700', color: colors.brand, marginTop: 4 },

  // Warm-port: floating cream header card (was a flat white bar with a bottom border).
  threadHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginTop: 8, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: 'transparent', borderRadius: 18, borderWidth: 1, borderColor: colors.line, zIndex: 20 },
  // Avatar + title/subtitle as ONE tap target that opens group info. It carries
  // the row layout the header itself used to provide for these two children.
  threadIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  threadAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  threadTitle: { fontSize: 14.5, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 },
  threadSub: { fontSize: 10.5, color: colors.muted, marginTop: 1 },
  // AI 3-dot row in the group header. `headerAiBtn` / `headerAiBtnText` (the
  // rounded pill used for the old Post · Matching buttons) were dropped with
  // those buttons — the hub's tab row renders both as plain tabs now.
  headerAiRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerAiDots: { padding: 4 },
  // Standalone AI row used in headerless mode (the AI Leads hub supplies its own
  // navigation above). It used to hold the Post / Matching pills as well; now it
  // only carries the 3-dot, whose dropdown is anchored to this component.
  aiActionBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6,
    paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line,
    zIndex: 20,
  },

  // Floating Action Buttons (FABs)
  fabContainer: {
    position: 'absolute',
    right: 16,
    bottom: 80, // Above the composer/input area
    gap: 12,
    zIndex: 100,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 28,
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  fabMyPost: {
    backgroundColor: colors.greenBg,
    borderColor: colors.greenBorder,
  },
  fabMatching: {
    backgroundColor: colors.brandTint,
    borderColor: `${colors.brand}88`,
  },
  fabText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.2,
  },

  // Still live: both AI dropdowns (End Chat / Exit Chat / Disappearing) use
  // these three. The deleted project-room dropdown shared them, which is why
  // they are NOT orphans despite that deletion.
  menu: { position: 'absolute', right: 8, top: 52, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingVertical: 4, minWidth: 180, zIndex: 30, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  menuText: { fontSize: 12.5, fontWeight: '600', color: colors.muted2 },
  // `banner`, `bannerIcon`, `bannerThumb`, `bannerName`, `bannerMeta` and
  // `bannerMenuBtn` used to sit here. They styled the blue property banner under
  // the thread header, which the user asked to be removed; the JSX went first and
  // left six keys with no consumer anywhere in the file. The drawer (pd.drawer*)
  // carries that information now.
  // Kept mounted but visually outside the viewport only while exporting a QR.
  // opacity:0 is not used because some native SVG renderers skip rasterisation
  // for fully transparent trees.
  qrExporter: { position: 'absolute', left: -1000, top: -1000, width: 352, height: 352, padding: 16, backgroundColor: '#fff' },

  composerTop: { backgroundColor: colors.cream, paddingHorizontal: 12, paddingTop: 8 },
  composer: { backgroundColor: colors.cream, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12, gap: 10 },
  quickRow: { flexDirection: 'row', gap: 8 },
  aiInlineBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.brandTint, borderBottomWidth: 1, borderBottomColor: `${colors.brand}33` },
  aiBackBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}33` },
  aiBackText: { fontSize: 11.5, fontWeight: '800', color: colors.brand },
  aiPrivatePill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}44`, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
  aiPrivateText: { fontSize: 10, fontWeight: '800', color: colors.brand, letterSpacing: 0.2 },
  aiMenuBtn: { padding: 6, borderRadius: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}33` },
  // Small floating 3-dot menu button (top-right) after removing the banner bar.
  aiMenuFloat: { position: 'absolute', right: 10, top: 8, zIndex: 40, padding: 6, borderRadius: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}33`, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 3 },
  aiMenu: { position: 'absolute', right: 10, top: 40, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingVertical: 4, minWidth: 190, zIndex: 40, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 10 },
  aiMenuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  aiMenuText: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  // AI Assist overlay (covers the message area while AI mode is active)
  aiOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.cream },
  // Universal-room date separator ("Today" / "Yesterday" / "12 Dec 2026").
  datePillRow: { alignItems: 'center', marginVertical: 8 },
  datePill: { fontSize: 11, color: colors.muted2, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  quickChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, borderWidth: 1 },
  quickChipText: { fontSize: 11.5, fontWeight: '800' },
  modeRow: { flexDirection: 'row', gap: 6 },
  modeBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  modeBtnActive: { backgroundColor: colors.night, borderColor: colors.night },
  modeText: { fontSize: 10.5, fontWeight: '800', color: colors.muted2 },
  modeTextActive: { color: '#fff' },
  textRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  attachBtn: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, borderColor: colors.slateBorder, backgroundColor: colors.slateBg, alignItems: 'center', justifyContent: 'center' },
  attachRow: { flexDirection: 'row', gap: 10, paddingBottom: 8, paddingHorizontal: 2 },
  actionBar: { flexDirection: 'row', gap: 8 },
  actionPill: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  actionPillText: { fontSize: 12, fontWeight: '700', color: colors.brand },
  attachOpt: { alignItems: 'center', gap: 4 },
  attachIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  attachLabel: { fontSize: 10, fontWeight: '700', color: colors.muted2 },
  textInput: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 23, paddingHorizontal: 18, paddingVertical: 11, fontSize: 14, color: colors.ink, backgroundColor: '#FFFFFF', maxHeight: 100, minHeight: 46 },
  sendBtn: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  cardBox: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 9 },
  cardTitle: { fontSize: 12, fontWeight: '800' },
  grid2: { flexDirection: 'row', gap: 8 },
  miniInput: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 12, color: colors.ink, backgroundColor: colors.white },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 2 },
  switchLabel: { fontSize: 12, fontWeight: '700', color: colors.ink },
  postBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 2 },
  postBtnText: { color: '#fff', fontWeight: '800', fontSize: 12.5 },
});

const ld = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 28, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 15, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 10.5, color: colors.muted2, marginTop: 1 },
  card: { backgroundColor: colors.cream, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 7 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowLabel: { fontSize: 11, fontWeight: '700', color: colors.muted2 },
  rowValue: { fontSize: 12.5, fontWeight: '700', color: colors.ink, flexShrink: 1, textAlign: 'right' },
  actions: { flexDirection: 'row', gap: 10 },
  dismissBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  dismissText: { fontSize: 13, fontWeight: '700', color: colors.muted2 },
  findBtn: { flex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.brand },
  findText: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
});

// Sell / Buy / Rent starter chips shown above the composer.
// Builder property cards — the horizontal strip inside a company group.
const bp = StyleSheet.create({
  strip: { backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.line, paddingTop: 10, paddingBottom: 10 },
  stripHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, marginBottom: 8 },
  stripTitle: { fontSize: 10, fontWeight: '800', color: colors.muted, letterSpacing: 0.4, textTransform: 'uppercase' },
  stripCount: { fontSize: 9.5, fontWeight: '800', color: colors.brand },
  stripRow: { paddingHorizontal: 14, gap: CARD_GAP },
  stripEmpty: { paddingHorizontal: 14, fontSize: 11.5, color: colors.muted },
  actions: { flexDirection: 'row', gap: 6, paddingHorizontal: 9, paddingVertical: 8 },
  btn: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 7,
    borderRadius: 8,
  },
  btnGhost: { backgroundColor: colors.white, borderWidth: 1, borderColor: `${colors.brand}55` },
  btnSolid: { backgroundColor: colors.brand },
  btnText: { fontSize: 9, fontWeight: '800' },
  // Fixed width, no flex: the two labelled buttons keep their share of the 186 dp
  // card and this one takes only what an icon needs, so nothing clips.
  btnIcon: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: `${colors.brand}55`,
  },
});

const ip = StyleSheet.create({
  // Warm-port: the strip is a cream band holding the three Buy/Sell/Rent option
  // cards. The promo banner (banner/bannerIcon/bannerTitle/bannerSub keys) used
  // to sit above them and was removed with the banner JSX — see the strip JSX
  // comment. The card subtitles (optSub) went with it, so optText now centres the
  // lone title instead of top-aligning a title + subtitle pair.
  stripWrap: { backgroundColor: colors.cream, paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4, gap: 8 },
  optRow: { flexDirection: 'row', gap: 6 },
  optCard: {
    flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: 5, paddingVertical: 9,
  },
  optIcon: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  // Wrapper for the title. `justifyContent: center` keeps the single line
  // vertically centred now that the subtitle is gone.
  optText: { flex: 1, minWidth: 0, justifyContent: 'center' },
  optLabel: { fontSize: 10, fontWeight: '700', color: colors.ink, lineHeight: 13 },
});

const dp = StyleSheet.create({
  optRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.line },
  optLabel: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
});

const pd = StyleSheet.create({
  unitSetupBox: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12, gap: 10 },
  unitSetupTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  unitSetupActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  unitBtn: { backgroundColor: colors.brand, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8, minWidth: 72, alignItems: 'center' },
  unitBtnText: { color: colors.white, fontSize: 13, fontWeight: '700' },
  unitBtnGhost: { borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 },
  unitBtnGhostText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 28, gap: 14, maxHeight: '88%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },
  headSub: { fontSize: 10.5, color: colors.muted2, marginTop: 1 },
  detailList: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8, gap: 6 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  detailLabel: { fontSize: 11, fontWeight: '700', color: colors.muted2 },
  detailValue: { fontSize: 12, fontWeight: '700', color: colors.ink, flexShrink: 1, textAlign: 'right' },
  detailHero: { width: '100%', height: 170, borderRadius: 14, backgroundColor: colors.line },
  // Labelled group of fields in the full-project detail view. Same weight/size
  // family as mediaTitle, so Overview / Pricing / Media read as one hierarchy.
  section: { gap: 6 },
  sectionTitle: { fontSize: 12, fontWeight: '800', color: colors.ink },
  shareBtn: { padding: 7, borderRadius: 9, backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}33` },
  mediaSection: { gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 },
  mediaTitle: { fontSize: 12, fontWeight: '800', color: colors.ink },
  mediaThumb: { width: 100, height: 72, borderRadius: 10, backgroundColor: colors.line },
  mediaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  mediaBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 7, borderRadius: 9, backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}33` },
  mediaBtnText: { fontSize: 10.5, fontWeight: '700', color: colors.brand },
  // Action section styles — clean button-list view replacing text detail sections.
  // Previous: text dumps (Overview / Pricing / Configuration / Amenities) with ~20
  // label-value rows, most empty. New: one action button per resource, each opens
  // or downloads its target. White background, brand-orange icons, muted trailing
  // icon. Sectioned: gallery gets its own titled block, everything else in one list.
  actionSection: { gap: 0, paddingTop: 0 },
  actionSectionTitle: { fontSize: 12, fontWeight: '800', color: colors.ink, marginBottom: 10 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 12,
    backgroundColor: colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 8,
  },
  actionLabel: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.ink },
  empty: { fontSize: 12, color: colors.muted2, textAlign: 'center', paddingVertical: 28, paddingHorizontal: 10, lineHeight: 18 },
  // Profile picture modal styles
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
  title: { fontSize: 16, fontWeight: '800', color: colors.ink },
  optButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16, backgroundColor: colors.brandTint, borderRadius: 12, borderWidth: 1, borderColor: `${colors.brand}33` },
  optText: { fontSize: 14, fontWeight: '700', color: colors.brand },
  iconButton: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream, borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  // Remove photo: the same geometry as optButton above, in the red tokens rather
  // than the brand ones, because it destroys something and the two buttons above
  // do not.
  removeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, backgroundColor: colors.redBg, borderRadius: 12, borderWidth: 1, borderColor: colors.redBorder },
  removeText: { fontSize: 14, fontWeight: '700', color: colors.redText },
  // Property drawers (bottom sheet modals) — they replace the removed blue
  // banner, and ONE set of styles serves BOTH of them so they cannot drift:
  // the Details drawer (building icon in a project room's header — identity,
  // the details table, the read-only unit grid) and the Actions drawer (⋮ —
  // Share PDF/Brochure/Gallery/Videos/Link/QR and Open in Map). It used to be a
  // single drawer carrying all of that at once.
  drawerOverlay: { 
    flex: 1, 
    backgroundColor: 'rgba(0,0,0,0.5)', 
    justifyContent: 'flex-end' 
  },
  drawerSheet: { 
    backgroundColor: colors.white, 
    borderTopLeftRadius: 20, 
    borderTopRightRadius: 20, 
    // Valid as-is: the overlay's height IS definite (flex:1 inside the Modal),
    // so a percentage maxHeight resolves. Keeping it is what lets a long drawer
    // stop at 85% and scroll.
    maxHeight: '85%',
    // So the rounded top corners clip the scroll content, matching sh.sheet.
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  drawerHeader: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'space-between', 
    paddingHorizontal: 16, 
    paddingVertical: 14, 
    borderBottomWidth: 1, 
    borderBottomColor: colors.line 
  },
  drawerTitle: { 
    fontSize: 17, 
    fontWeight: '800', 
    color: colors.ink 
  },
  // DEFECT FIX, and the reason the drawer looked EMPTY: this was `flex: 1`
  // inside `drawerSheet`, which sets no height and no flexGrow — only
  // maxHeight. Yoga content-sizes such a parent from what its children consume,
  // and `flex: 1` expands to `flexBasis: 0%`, so the ScrollView consumed nothing
  // in the basis pass, had no free space to receive, and was laid out at
  // HEIGHT 0. All the user saw was the title row and the X, in a sheet collapsed
  // into the bottom few percent of the screen.
  //
  // `flexShrink: 1` is the fix: RN defaults children to flexShrink 0, so with
  // shrink allowed the ScrollView is content-sized, the sheet grows to fit, and
  // maxHeight: '85%' takes over and scrolls beyond that. This is the same bug and
  // the same fix already documented in this file for the My Posts list and the
  // group-info list.
  drawerScroll: { 
    flexShrink: 1 
  },
  // `gap: 16` became a margin on each section (see drawerSection /
  // drawerPropertyHeader): `gap` has produced a width-0 / height-0 layout bug in
  // this component before, so it is not used in the drawer or pill subtrees.
  drawerContent: { 
    paddingBottom: 24 
  },
  drawerPropertyHeader: { 
    flexDirection: 'row', 
    alignItems: 'flex-start', 
    gap: 12, 
    paddingHorizontal: 16, 
    paddingTop: 16,
    marginBottom: 16,
  },
  drawerThumb: { 
    width: 64, 
    height: 64, 
    borderRadius: 12, 
    backgroundColor: colors.cream 
  },
  drawerIconBox: { 
    width: 64, 
    height: 64, 
    borderRadius: 12, 
    backgroundColor: colors.brandTint, 
    alignItems: 'center', 
    justifyContent: 'center' 
  },
  drawerPropertyName: { 
    fontSize: 16, 
    fontWeight: '800', 
    color: colors.ink, 
    lineHeight: 22 
  },
  drawerPropertyMeta: { 
    fontSize: 12, 
    color: colors.muted2, 
    marginTop: 3 
  },
  drawerPropertyPrice: { 
    fontSize: 15, 
    fontWeight: '700', 
    color: colors.brand, 
    marginTop: 4 
  },
  // Was `gap: 10`; the spacing between a section's rows is a margin on the rows
  // themselves now (drawerActionRow / drawerDetailRow), and the spacing BETWEEN
  // sections is this marginBottom.
  drawerSection: { 
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  drawerSectionTitle: { 
    fontSize: 13, 
    fontWeight: '800', 
    color: colors.muted2, 
    letterSpacing: 0.3, 
    textTransform: 'uppercase', 
    marginBottom: 4 
  },
  drawerActionRow: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    gap: 12, 
    paddingVertical: 14, 
    paddingHorizontal: 12, 
    backgroundColor: colors.white, 
    borderWidth: 1, 
    borderColor: colors.line, 
    borderRadius: 12,
    marginBottom: 10,
  },
  drawerActionLabel: { 
    fontSize: 14, 
    fontWeight: '600', 
    color: colors.ink, 
    flex: 1 
  },
  // Details rows: label on the left at a fixed-ish width, value taking the rest,
  // so a column of them reads as a table without a nested layout per row.
  drawerDetailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  drawerDetailLabel: {
    width: 120,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.muted2,
  },
  drawerDetailValue: {
    flex: 1,
    fontSize: 12.5,
    color: colors.ink,
  },
  // A muted centred empty-state style used to sit here, used by exactly one
  // line: the Actions drawer's unreachable "No shareable files" fallback. Both
  // the line and the style are deleted — see the comment at the end of the
  // Actions drawer's row list for why that state could never render.
  //
  // The three below replace it, and they are the Details section's two silent
  // states made visible: drawerNote for "this room has no linked project" and
  // the error pair for a rejected fetch with a working Retry. Same shape as
  // apm.retryBtn / apm.retryText in app/(dashboard)/projects.tsx, so the two
  // retry affordances in this app read the same.
  drawerNote: {
    fontSize: 12.5,
    color: colors.muted,
    paddingVertical: 10,
  },
  drawerErrorText: {
    fontSize: 12.5,
    color: colors.redText,
    paddingVertical: 10,
  },
  // The error text + Retry now sit ABOVE the detail rows instead of replacing
  // them, so the pair needs its own bottom gap; without it the Retry button
  // touched the first row's label.
  drawerErrorBlock: {
    marginBottom: 10,
  },
  drawerRetryBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.brand,
  },
  drawerRetryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brand,
  },
  // ── Action buttons row (property details drawer) ──────────────────────────
  // 5 vertical pill buttons in a horizontal ScrollView. Same visual language as
  // the action buttons in ProjectDetailsModal — icon + label below, branded.
  drawerActionBtnRow: { paddingHorizontal: 16, gap: 10, flexDirection: 'row' },
  drawerActionBtn: {
    width: 68,
    alignItems: 'center',
    backgroundColor: colors.brandTint,
    borderWidth: 1,
    borderColor: `${colors.brand}33`,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 4,
    gap: 4,
  },
  drawerActionBtnLabel: { fontSize: 10, fontWeight: '700', color: colors.brand, textAlign: 'center' },
  // ── QR modal (property details drawer) ────────────────────────────────────
  drawerQrOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  drawerQrSheet: { backgroundColor: colors.white, borderRadius: 24, padding: 24, alignItems: 'center', width: 280, position: 'relative' },
  drawerQrTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 4 },
  drawerQrSub: { fontSize: 12, color: colors.muted2, marginBottom: 20, maxWidth: 220, textAlign: 'center' },
  drawerQrBox: { padding: 12, backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line },
  drawerQrUnavailable: { fontSize: 14, color: colors.muted, paddingVertical: 20 },
  shareOpenCard: { backgroundColor: colors.white, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.line, padding: 16, alignItems: 'center', width: '88%', maxWidth: 340 },
  shareOpenBack: { alignSelf: 'stretch', marginTop: 12, paddingVertical: 12, alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  drawerQrClose: { position: 'absolute', top: 12, right: 12, width: 32, height: 32, borderRadius: 16, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
});

// ── Collapsible property info header (project rooms) ─────────────────────────
// Plain StyleSheet with theme tokens only (NativeWind crashes production
// builds). The action pills reuse pd.drawerActionBtn / pd.drawerActionBtnLabel
// directly above, so the header's pills and the details drawer's pills cannot
// drift apart — only the row wrapper and the header-specific surfaces live here.
const ph = StyleSheet.create({
  header: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 10,
    marginBottom: 12,
  },
  // Same geometry as ProjectDetailsModal's green-variant gallery tiles
  // (m.galleryFull, eca7ee0): 280×180, radius 12, cream placeholder colour.
  // Spacing is a marginRight on the tile, not a container `gap`, matching how
  // that modal's row is built.
  infoRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  infoText: { fontSize: 12, fontWeight: '600', color: colors.muted2 },
  price: { fontSize: 12.5, fontWeight: '800', color: colors.brand },
  badge: { backgroundColor: colors.brandTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 9.5, fontWeight: '800', color: colors.brand },
  // Same pill row shape as pd.drawerActionBtnRow, minus its paddingHorizontal:
  // the header card already provides its own padding, so 16 more would double it.
  pillRow: { gap: 10, flexDirection: 'row', marginTop: 10 },
  collapseBtn: { alignSelf: 'center', marginTop: 8, minWidth: 44, height: 26, borderRadius: 13, backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  collapseText: { fontSize: 14, lineHeight: 18, color: colors.muted2, fontWeight: '800' },
  // Collapsed strip: one ~64px row so the thread keeps essentially all of its
  // height until the user expands the header again.
  collapsedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 12 },
  collapsedThumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: colors.cream },
  collapsedThumbBox: { width: 48, height: 48, borderRadius: 10, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  collapsedName: { fontSize: 13.5, fontWeight: '800', color: colors.ink },
  collapsedPrice: { fontSize: 12, fontWeight: '700', color: colors.brand, marginTop: 2 },
  // New sections added to the expanded header (videos, plot layout, unit grid,
  // share list). sectionBlock wraps each section with top margin and horizontal
  // padding matching the card's own padding, so content aligns with the info row
  // above. galleryScroll matches the existing gallery ScrollView above the info
  // row — no extra wrapper needed.
  sectionBlock: {
    marginTop: 12,
    paddingHorizontal: 12,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: colors.muted,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  sectionNote: {
    fontSize: 12,
    color: colors.muted,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: 12,
  },
  layoutImage: {
    width: '100%' as any,
    height: 200,
    borderRadius: 12,
    marginTop: 4,
  },
  rowChevron: {
    fontSize: 18,
    color: colors.muted,
  },
});

// Group info sheet — avatar / counts / admins / media / member rows / actions.
// Plain StyleSheet with theme tokens only (NativeWind crashes production builds).
const gi = StyleSheet.create({
  header: { gap: 10, paddingBottom: 6 },
  avatar: { alignSelf: 'center', width: 72, height: 72, borderRadius: 36, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  name: { fontSize: 16, fontWeight: '800', color: colors.ink, textAlign: 'center', flexShrink: 1 },
  counts: { fontSize: 11.5, color: colors.muted2, textAlign: 'center', fontWeight: '700' },
  block: { gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 },
  blockTitle: { fontSize: 10, fontWeight: '800', color: colors.muted, letterSpacing: 0.4, textTransform: 'uppercase' },
  adminLine: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  emptyText: { fontSize: 11.5, color: colors.muted, paddingVertical: 4 },
  linkList: { gap: 5 },
  linkText: { fontSize: 11.5, fontWeight: '700', color: colors.brand },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.line },
  memberAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  memberInitial: { fontSize: 13, fontWeight: '800', color: colors.brand },
  memberName: { fontSize: 13, fontWeight: '800', color: colors.ink },
  memberMeta: { fontSize: 10.5, color: colors.muted2, textTransform: 'capitalize' },
  adminPill: { backgroundColor: colors.brandTint, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  adminPillText: { fontSize: 9, fontWeight: '800', color: colors.brand, letterSpacing: 0.2 },
  contactBtn: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brandTint, borderWidth: 1, borderColor: `${colors.brand}33` },
  contactBtnWa: { backgroundColor: colors.greenBg, borderColor: colors.greenBorder },
  actions: { paddingTop: 12, gap: 2 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  actionText: { fontSize: 13, fontWeight: '800', color: colors.muted2 },
});

// gi2: Group Info redesign styles (Group Info UI, Oct 2026).
// Full-screen WhatsApp-style sheet with top bar, header, action buttons, and tabs.
const gi2 = StyleSheet.create({
  // Full-screen container — fills the whole Modal.
  fullScreen: { flex: 1, backgroundColor: colors.white },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingTop: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white },
  topBarTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.ink, textAlign: 'center', marginHorizontal: 4 },
  topBarBtn: { padding: 8 },
  topBarRight: { flexDirection: 'row', alignItems: 'center' },
  // 3-dot dropdown inside the full-screen sheet.
  infoMenu: { position: 'absolute', right: 12, top: 52, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingVertical: 4, minWidth: 160, zIndex: 50, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 10 },
  infoMenuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  infoMenuText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  // Header section.
  headerSection: { alignItems: 'center', paddingVertical: 24, paddingHorizontal: 16, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.line },
  avatarWrap: { width: 80, height: 80, borderRadius: 40, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  avatarEditBadge: { position: 'absolute', bottom: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.white },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  groupName: { fontSize: 18, fontWeight: '800', color: colors.ink, textAlign: 'center', flexShrink: 1 },
  groupSubtitle: { fontSize: 12, color: colors.muted2, fontWeight: '600' },
  descRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  descText: { fontSize: 12.5, color: colors.muted, fontStyle: 'italic' },
  // 4-action-button row.
  actionRow: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 16, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  actionBtn: { alignItems: 'center', gap: 6, minWidth: 64 },
  actionIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: `${colors.brand}33` },
  actionLabel: { fontSize: 11, fontWeight: '700', color: colors.ink },
  // 3-tab row.
  tabRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.white },
  tabBtn: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabBtnActive: { borderBottomWidth: 2, borderBottomColor: colors.brand },
  tabLabel: { fontSize: 13, fontWeight: '700', color: colors.muted2 },
  tabLabelActive: { color: colors.brand },
  tabContent: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 24 },
  // Members tab.
  memberSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 10 },
  memberSearchInput: { flex: 1, fontSize: 13, color: colors.ink },
  addMemberBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: colors.brandTint, borderRadius: 10, borderWidth: 1, borderColor: `${colors.brand}33`, marginBottom: 10 },
  addMemberText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  memberAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  memberInitial: { fontSize: 14, fontWeight: '800', color: colors.brand },
  memberName: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  memberMeta: { fontSize: 11, color: colors.muted2, textTransform: 'capitalize' },
  memberRole: { fontSize: 11, color: colors.brand, fontWeight: '700', textTransform: 'capitalize' },
  // Settings tab.
  settingsSection: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, overflow: 'hidden', marginBottom: 14 },
  settingsSectionTitle: { fontSize: 11, fontWeight: '800', color: colors.muted2, letterSpacing: 0.4, textTransform: 'uppercase', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 },
  settingsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13, borderTopWidth: 1, borderTopColor: colors.line },
  settingsLabel: { flex: 1, fontSize: 13.5, fontWeight: '600', color: colors.ink },
  settingsFooter: { fontSize: 11, color: colors.muted, textAlign: 'center', paddingTop: 8, paddingBottom: 4 },
  // Role assignment bottom sheet.
  roleOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  roleSheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 24 },
  roleSheetTitle: { fontSize: 15, fontWeight: '800', color: colors.ink, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  roleOption: { paddingHorizontal: 18, paddingVertical: 14 },
  roleOptionText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  // Site Visit bottom sheet.
  siteVisitSheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '90%', paddingBottom: 8 },
  siteVisitHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  siteVisitTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.ink },
  siteVisitLabel: { fontSize: 11.5, fontWeight: '700', color: colors.muted2, marginTop: 6 },
  siteVisitInput: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  siteVisitBtn: { backgroundColor: colors.brand, borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 10 },
  siteVisitBtnText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  // Support Team bottom sheet.
  supportSheet: { backgroundColor: colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '70%', paddingBottom: 16 },
  supportRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
  // QR modal.
  qrOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', alignItems: 'center', justifyContent: 'center' },
  qrSheet: { backgroundColor: colors.white, borderRadius: 20, padding: 24, alignItems: 'center', width: '85%', gap: 10 },
  qrClose: { alignSelf: 'flex-end', padding: 4 },
  qrHeading: { fontSize: 18, fontWeight: '800', color: colors.ink },
  qrBox: { padding: 12, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.line, marginVertical: 8 },
  qrFallback: { fontSize: 12, color: colors.muted2, textAlign: 'center' },
  qrGroupName: { fontSize: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  qrMemberCount: { fontSize: 12, color: colors.muted2 },
  qrActions: { flexDirection: 'row', gap: 10, marginTop: 8, width: '100%' },
  qrBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.brand, borderRadius: 12, paddingVertical: 12 },
  qrBtnOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.brand },
  qrBtnText: { fontSize: 13, fontWeight: '700', color: colors.white },
});

const sh = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16 },
  headTitle: { fontSize: 15, fontWeight: '800', color: '#fff' },
  headSub: { fontSize: 10, color: 'rgba(255,255,255,0.75)', marginTop: 1 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 13.5, color: colors.ink, backgroundColor: colors.cream },
  row2: { flexDirection: 'row', gap: 12 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.muted2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  switchLabel: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  footer: { padding: 14, borderTopWidth: 1, borderTopColor: colors.line },
  submitBtn: { paddingVertical: 15, borderRadius: 14, alignItems: 'center' },
  submitText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
