import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet,
  RefreshControl, TextInput, FlatList, Share, Modal, Linking, Alert, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Building2, Plus, Search,
  Pencil, LayoutTemplate, BarChart3, Link as LinkIcon, ExternalLink, Trash2, X, UserPlus,
  Users, UserMinus, FileText, MapIcon, Share2, MoreVertical,
} from '../../src/icons';
import { useRouter } from 'expo-router';
import { projectsApiExtended, Project } from '../../src/lib/api';
import { useAuth } from '../../src/lib/authContext';
import { can, projectCtx } from '../../src/lib/permissions';
import { isPlotPropertyType } from '../../src/lib/plotMap';
import { useToast } from '../../src/components/Toast';
import { SkeletonCard } from '../../src/components/Skeleton';
import EmptyState from '../../src/components/EmptyState';
import MenuButton from '../../src/components/MenuButton';
import ProjectDetailsModal from '../../src/components/ProjectDetailsModal';
import { PropertyCard, CardIconButton } from '../../src/components/PropertiesHome';
import { ShareModal } from '../../src/components/ShareActions';
import { colors, radius, spacing } from '../../src/theme';
import { PageBackdrop } from '../../src/components/AuthDecor';
import { matchesStatusFilter } from '../../src/lib/projectStatus';

const SITE_ORIGIN = 'https://homeintown.in';
// Web dashboard host (the "Advanced" web app). Only Edit Details still opens a web
// route here; Layout Editor and per-project Analytics were moved into the app.
// Was 'https://sales.homeintown.in' — that domain now shows an unrelated
// "PreSold CRM" landing page. The dashboard lives on www.homeintown.in.
const WEB_DASHBOARD = 'https://www.homeintown.in';
const visitUrlOf = (p: Project) => `${SITE_ORIGIN}${p.slug ? `/visit/${p.slug}` : ''}`;

// (projectToListing removed: the cards no longer go through ListingCard.)
// ── Project 3-dot menu rows. Options mirror the website exactly. ──
// This is now a plain CONTENT component: it renders no RN Modal and no overlay of
// its own. PREVIOUS BEHAVIOUR / WHY it was wrong: it owned an RN Modal, and so
// did the picker (then AssignmentPickerModal), so tapping "Assign Captain" ran
// `onClose(); setTimeout(it.onPress, 60)` — the menu's modal unmounted
// synchronously while its slide-out animation was still running and the picker's
// separate modal was mounted 60 ms later, on top of a dismissing dialog. On
// Android a modal opened out of a dismissing modal does not reliably appear,
// which is exactly why the two assignment rows looked like dead buttons while
// every other row worked (the others open a native Alert or leave the app, so
// this was the screen's only modal-from-modal path). Both bodies now live inside
// one host Modal in ProjectsScreen and simply swap in place.
function ProjectMenuBody({ project, user, onClose, onEdit, onLayout, onPlotMap, onAnalytics, onQuotation, onCopyLink, onVisit, onDelete, onAssignCaptain, onAssignCoCaptain, onAssignAgent }: {
  project: Project;
  user: { id?: string; role?: string } | null;
  onClose: () => void;
  onEdit: (p: Project) => void;
  onLayout: (p: Project) => void;
  onPlotMap: (p: Project) => void;
  onAnalytics: (p: Project) => void;
  onQuotation: (p: Project) => void;
  onCopyLink: (p: Project) => void;
  onVisit: (p: Project) => void;
  onDelete: (p: Project) => void;
  onAssignCaptain: (p: Project) => void;
  onAssignCoCaptain: (p: Project) => void;
  onAssignAgent: (p: Project) => void;
}) {
  // Role gate — the record of WHY, corrected. An earlier comment here claimed the
  // assignment rows were invisible because of role CASING ('Admin' vs 'admin'),
  // and commit c1f266c added .toLowerCase() on that theory. That was a no-op:
  // HIT_Backend/models/User.js:15 declares the role enum
  // ['admin','builder','agent','unassigned','user','employee','captain'] — already
  // all lowercase — which is precisely why it fixed nothing. The normalisation is
  // kept only as cheap defence against stray whitespace/casing from storage.
  // What the gate really does: a `builder` (the role that can create projects) sees
  // NEITHER row, and that is correct — GET /projects/captains is restrictTo('admin')
  // and GET /projects/my-agents is restrictTo('captain'), so a builder has nothing
  // to pick from. This gate is PRESENTATION ONLY; restrictTo in
  // HIT_Backend/middleware/auth.js is the actual boundary.
  // Now decided by can() (src/lib/permissions.ts); previously three inline role
  // comparisons here. Same rows, same roles: assign captain / co-captain = admin,
  // assign agent = captain.
  const isAdmin = can(user, 'project.assignCaptain');
  const isCaptain = can(user, 'project.assignAgent');
  // Owner side = admin, project owner or co-captain. The assigned agent is NOT owner
  // side, so this row stays hidden for them. The server decides anyway.
  const canPlotMap = isPlotPropertyType(project.propertyType, project.type)
    && can(user, 'plotmap.decide', projectCtx(user, project));
  // "Known" non-plot = a type string exists and is not a plot type.
  const knownNonPlot = !!(project.propertyType || project.type)
    && !isPlotPropertyType(project.propertyType, project.type);

  // Visibility mirrors the website (ProjectTable kebab): Analytics + Visit only
  // appear for a published project; Visit also needs a slug.
  // Assignment is role-gated: admin sees "Assign Captain", captain sees "Assign Agent".
  // The .filter(show) leaves a non-admin/non-captain with no row at all, not a
  // disabled one.
  // The two assignment labels carry the CURRENT assignment when there is one, so the
  // result of an assignment is observable with no reload (handleAssignSubmit patches
  // `projects` state). ListingCard was deliberately NOT changed: it is shared with the
  // marketplace, AI and CRM surfaces, so an assignee line there would alter four
  // screens for one feature — and the 3-dot menu is where the user looks right after
  // assigning anyway.
  //
  // The role check on `owner` is load-bearing, not defensive. Server-side `owner`
  // means "creator OR assigned captain": ProjectController.create (:202) sets
  // `owner = user.id` for any builder/agent/admin/captain creator, and only
  // ProjectService.assignCaptainToProject (:188) overwrites it with the captain.
  // An admin's getAll returns EVERY project, and admin is the only role this row is
  // shown to, so reading `owner.name` unconditionally — which is what this line did
  // first — printed `Captain: <builder name> · Change` on projects that have never
  // had a captain, asserting an assignment the database does not contain. `role` is
  // already on the populated owner (ProjectRepository.js:17 populates
  // 'name role companyName phone') so the gate costs no extra request. `assignedAgent`
  // needs no equivalent: nothing but assign-agent ever writes it.
  const captainName = project.owner?.role === 'captain' ? project.owner.name : undefined;
  const agentName = project.assignedAgent?.name;
  // Co-captain count comes from `coCaptains` (ids), NOT coCaptainDetails: the ids
  // are present on every response shape, while the populated details are only
  // there when the payload came from getAll/getById. A count that is always right
  // beats a name list that is sometimes empty.
  const coCaptainCount = project.coCaptains?.length ?? 0;
  const items = [
    // Edit has no native form yet, so the label says it leaves the app.
    { key: 'edit', label: 'Edit Details · website par khulega', icon: <Pencil size={22} color={colors.ink} />, onPress: () => onEdit(project), show: true },
    // Native Layout Editor. Previous behaviour: row was always shown and opened the
    // website. Now owner side/admin only (the server rejects anyone else anyway), and
    // hidden for a project KNOWN not to be a plot project. A missing type still shows
    // the row, because older projects have no type and hiding them would remove the editor.
    { key: 'layout', label: 'Layout Editor', icon: <LayoutTemplate size={22} color={colors.ink} />, onPress: () => onLayout(project), show: can(user, 'layout.edit', projectCtx(user, project)) && !knownNonPlot },
    // Booking requests and plot status live in the native plot map screen (owner
    // view); before this the owner had no way to reach them from the project list.
    { key: 'plotmap', label: 'Plot Map & Requests', icon: <MapIcon size={22} color={colors.ink} />, onPress: () => onPlotMap(project), show: canPlotMap },
    { key: 'analytics', label: 'View Analytics', icon: <BarChart3 size={22} color={colors.ink} />, onPress: () => onAnalytics(project), show: can(user, 'project.analytics', projectCtx(user, project)) && !!project.isPublished },
    // Shown for drafts too: a quotation can be prepared before the project is
    // published. DECISION 8: we keep our 'Create Quotation' row (the friend's
    // re-skin had no such row) — only the icon size is bumped to match.
    { key: 'quotation', label: 'Create Quotation', icon: <FileText size={22} color={colors.ink} />, onPress: () => onQuotation(project), show: true },
    { key: 'assign-captain', label: captainName ? `Captain: ${captainName} · Change` : 'Assign Captain', icon: <UserPlus size={22} color={colors.ink} />, onPress: () => onAssignCaptain(project), show: isAdmin },
    // Co-captains are a LIST, not a single slot, so this row manages the list
    // (add + remove) instead of picking one person. Icon is `Users` rather than
    // UserPlus because both existing assignment rows already use UserPlus and
    // "additional people" is exactly what this is. Admin-only, matching
    // HIT_Backend/routes/project.routes.js where assign-co-captain is
    // restrictTo('admin') — and that server gate, not this .filter(show), is the
    // actual security boundary; hiding a row only keeps the UI honest.
    { key: 'assign-co-captain', label: coCaptainCount > 0 ? `Co-Captains: ${coCaptainCount} · Manage` : 'Assign Co-Captain', icon: <Users size={22} color={colors.ink} />, onPress: () => onAssignCoCaptain(project), show: isAdmin },
    { key: 'assign-agent', label: agentName ? `Agent: ${agentName} · Change` : 'Assign Agent', icon: <UserPlus size={22} color={colors.ink} />, onPress: () => onAssignAgent(project), show: isCaptain },
    { key: 'copy', label: 'Copy Project Link', icon: <LinkIcon size={22} color={colors.ink} />, onPress: () => onCopyLink(project), show: true },
    { key: 'visit', label: 'Visit Project ↗', icon: <ExternalLink size={22} color={colors.ink} />, onPress: () => onVisit(project), show: !!project.isPublished && !!project.slug },
    { key: 'delete', label: 'Delete Project', icon: <Trash2 size={22} color={colors.redText} />, danger: true, onPress: () => onDelete(project), show: true },
  ].filter(it => it.show);
  return (
    <>
      <View style={km.handle} />
      <View style={km.head}>
        <Text style={km.headTitle} numberOfLines={1}>{project.name}</Text>
        <Pressable onPress={onClose} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
      </View>
      {items.map((it) => (
        // Direct call, no onClose() + setTimeout: the rows that leave the screen
        // close the sheet themselves (see handleEdit/.../handleDelete) and the two
        // assignment rows swap this body for the picker inside the same modal.
        <Pressable key={it.key} style={km.row} onPress={it.onPress}>
          <View style={km.rowIcon}>{it.icon}</View>
          <Text style={[km.rowLabel, it.danger && { color: colors.redText }]} numberOfLines={1}>{it.label}</Text>
        </Pressable>
      ))}
    </>
  );
}

const km = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FDF8F1', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 14, paddingBottom: 28, paddingTop: 10 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, paddingBottom: 6 },
  headTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: colors.ink, marginRight: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 16, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: '#ECE5D8' },
  rowIcon: { width: 30, alignItems: 'center' },
  // flex: 1 so the longer "Captain: <name> · Change" label truncates inside the
  // row instead of pushing the row wider than the sheet.
  rowLabel: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
});

// A candidate for assignment. getCaptains() carries companyName, getMyAgents()
// does not — HIT_Backend ProjectController.getMyAgents (:779) selects only
// `_id name phone` on role 'employee' users, so a captain's assignable "agents"
// are employees and they have no company to show.
type AssignCandidate = { id: string; name: string; companyName?: string };

// The rows for "Current co-captains". The IDS are authoritative — coCaptains is on
// every project payload — while the names only arrive when the payload came from a
// populated path (ProjectRepository getAll/getById populate 'name role companyName
// phone'; update() does not populate at all). So this walks the ids and merges a
// name in when there is one. An id with no name degrades to an honest placeholder:
// never an invented name, and never a raw ObjectId on screen. Removal still works
// in that state because it only needs the id, which is exactly why the list is
// built from ids rather than from coCaptainDetails alone — doing the latter would
// have shown "No co-captains yet" under a menu row that said "Co-Captains: 2".
function coCaptainRows(p: Project): AssignCandidate[] {
  const details = p.coCaptainDetails ?? [];
  return (p.coCaptains ?? []).map(id => {
    const d = details.find(x => x.id === id);
    return { id, name: d?.name || 'Captain (name unavailable)', companyName: d?.companyName };
  });
}

// ── Assignment picker body (Captain or Agent) ──
// Role-based assignment picker: admin assigns captain, captain assigns agent.
// API endpoints were already present (/projects/:id/assign-captain and assign-agent)
// but had no mobile UI until now. Previous behavior: assignments could only be
// done via the web dashboard.
// Like ProjectMenuBody this is now a plain content component — no RN Modal, no
// overlay — because the two stacked modals were what broke the whole path.
// The third mode, 'co-captain', manages a LIST rather than filling one slot, so it
// gets three extra props. They are optional because captain/agent mode has no use
// for them: `current` is the already-assigned co-captains to list and offer removal
// for, `excludeIds` the ids that must not appear as candidates, `onRemove` the
// un-assign call.
function AssignmentPickerBody({ mode, current = [], excludeIds = [], onClose, onAssign, onRemove }: {
  mode: 'captain' | 'agent' | 'co-captain';
  current?: AssignCandidate[];
  excludeIds?: string[];
  onClose: () => void;
  onAssign: (u: AssignCandidate) => Promise<void>;
  onRemove?: (u: AssignCandidate) => Promise<void>;
}) {
  const [users, setUsers] = useState<AssignCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Per-row busy state. Previously the sheet was closed before the PUT was even
  // sent (`onAssign(u.id); onClose();`), so a slow network looked like yet another
  // dead tap; now the row shows a spinner and the list is disabled until it lands.
  const [assigning, setAssigning] = useState<string | null>(null);
  const toast = useToast();

  // Explicit states instead of the old "toast on failure, then a body that says
  // 'No captains available'" — which lied, because the list was empty only
  // because the request had failed. Now: loading / error+Retry / empty / no match.
  const fetchCandidates = useCallback(() => {
    setLoading(true);
    setError(null);
    // Co-captain mode reuses the captain list — co-captains ARE captains
    // (ProjectService.assignCoCaptainToProject rejects any user whose role is not
    // 'captain'), so there is no new endpoint and no second fetch here.
    (mode === 'agent' ? projectsApiExtended.getMyAgents() : projectsApiExtended.getCaptains())
      .then(data => { setUsers(data); setError(null); })
      .catch(e => {
        // The user initiated this, so the rejection is never swallowed: a toast for
        // immediacy plus an in-sheet message with Retry so it stays actionable.
        const msg = e?.message || 'Failed to load';
        setUsers([]);
        setError(msg);
        toast.show(msg, 'error');
      })
      .finally(() => setLoading(false));
  }, [mode]);

  useEffect(() => { setSearch(''); fetchCandidates(); }, [fetchCandidates]);

  // Hide the ids that cannot usefully be added. WHY this is not cosmetic: the
  // server no-ops an add for a captain who is ALREADY a co-captain (silently, with
  // no notification) and it THROWS 'This captain is already the primary captain of
  // the project' for the project owner. Offering those rows would mean taps that
  // either change nothing or fail with an error the user cannot act on — i.e. the
  // picker would look broken. captain/agent mode passes nothing, so this is a
  // no-op there.
  const excluded = new Set(excludeIds);
  const candidates = users.filter(u => !excluded.has(u.id));

  const filtered = candidates.filter(u =>
    u.name.toLowerCase().includes(search.toLowerCase()) ||
    (u.companyName && u.companyName.toLowerCase().includes(search.toLowerCase()))
  );

  // Who dismisses the sheet differs by mode, deliberately. captain/agent fill ONE
  // slot, so a successful pick is the end of the job and the parent closes the
  // sheet (unchanged behaviour). co-captain manages an ARRAY: adding or removing
  // several people in one visit is the normal flow, so neither add nor remove
  // dismisses — the current list updating in place IS the feedback, alongside the
  // toast. Closing after each one would force the user to re-open the menu and the
  // picker for every single change.
  const pick = async (u: AssignCandidate) => {
    if (assigning) return;
    setAssigning(u.id);
    // onAssign resolves either way (it toasts its own failure) and closes the sheet
    // only on success, so clearing here just re-enables the rows for a retry.
    try { await onAssign(u); } finally { setAssigning(null); }
  };

  // Remove shares the single `assigning` busy id with add, so one spinner marks the
  // row being worked on and every other row in BOTH lists is disabled meanwhile —
  // the lists re-render from the parent's merged state, and two overlapping writes
  // would race that merge.
  const drop = async (u: AssignCandidate) => {
    if (assigning || !onRemove) return;
    setAssigning(u.id);
    try { await onRemove(u); } finally { setAssigning(null); }
  };

  return (
    <>
      <View style={km.handle} />
      <View style={km.head}>
        <Text style={km.headTitle}>
          {mode === 'captain' ? 'Assign Captain' : mode === 'agent' ? 'Assign Agent' : 'Manage Co-Captains'}
        </Text>
        <Pressable onPress={onClose} hitSlop={8}><X size={20} color={colors.ink} /></Pressable>
      </View>

      {/* Who is already assigned, above the search box — the user needs to see the
          current list before deciding what to add or remove. Rendered from the
          parent's merged project state, so an add/remove shows up here with no
          reload. An empty list says so plainly instead of rendering nothing, which
          would read as "still loading". */}
      {mode === 'co-captain' ? (
        <View style={apm.currentWrap}>
          <Text style={apm.currentLabel}>Current co-captains</Text>
          {current.length === 0 ? (
            <Text style={apm.currentEmpty}>No co-captains yet</Text>
          ) : (
            // Capped height + its own scroll: a project with several co-captains
            // must not push the candidate list out of the sheet's 70% clamp (the
            // same cropping problem the FlatList's flexShrink note below records).
            <ScrollView style={apm.currentList} nestedScrollEnabled>
              {current.map(u => {
                const busy = assigning === u.id;
                return (
                  <View key={u.id} style={[apm.currentRow, !!assigning && !busy && { opacity: 0.45 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={apm.userName} numberOfLines={1}>{u.name}</Text>
                      {u.companyName ? <Text style={apm.userCompany} numberOfLines={1}>{u.companyName}</Text> : null}
                    </View>
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Pressable
                        style={apm.removeBtn}
                        disabled={!!assigning}
                        onPress={() => drop(u)}
                        hitSlop={6}
                      >
                        <UserMinus size={16} color={colors.redText} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Search input */}
      <View style={apm.searchWrap}>
        <Search size={22} color={colors.muted2} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search by name..."
          placeholderTextColor={colors.muted}
          style={apm.searchInput}
        />
        {search ? (
          <Pressable onPress={() => setSearch('')} hitSlop={8}>
            <Text style={{ color: colors.muted, fontSize: 17 }}>×</Text>
          </Pressable>
        ) : null}
      </View>

      {/* User list */}
      {loading ? (
        <View style={apm.emptyWrap}>
          <ActivityIndicator size="small" color={colors.brand} />
        </View>
      ) : error ? (
        <View style={apm.emptyWrap}>
          <Text style={apm.emptyText}>{error}</Text>
          <Pressable style={apm.retryBtn} onPress={fetchCandidates}>
            <Text style={apm.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : users.length === 0 ? (
        <View style={apm.emptyWrap}>
          <Text style={apm.emptyText}>
            {mode === 'agent' ? 'No agents in your team' : 'No captains available'}
          </Text>
        </View>
      ) : candidates.length === 0 ? (
        // There ARE captains, they are just all excluded (already co-captains, or
        // the project's own captain). Saying "No captains available" here would be
        // a lie about the account, so this state names the real reason.
        <View style={apm.emptyWrap}>
          <Text style={apm.emptyText}>Every captain is already assigned to this project</Text>
        </View>
      ) : filtered.length === 0 ? (
        <View style={apm.emptyWrap}>
          <Text style={apm.emptyText}>No matches</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={u => u.id}
          // flexShrink: 1 — the sheet is content-sized with maxHeight 70% and RN
          // defaults children to flexShrink: 0, so with no style at all this list
          // laid itself out at the full height of every row and the sheet's clamp
          // simply cropped the bottom off, unreachable. `flex: 1` would instead
          // lay it out at height 0. Same fix, same reason, as the three precedents
          // in src/components/GroupChatEmbedded.tsx: the group-info FlatList (~5480),
          // the My Posts ScrollView (~5148) and the Your Matches ScrollView (~6090).
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ paddingVertical: 8 }}
          extraData={assigning}
          renderItem={({ item: u }) => {
            const busy = assigning === u.id;
            return (
              <Pressable
                style={[apm.userRow, !!assigning && !busy && { opacity: 0.45 }]}
                disabled={!!assigning}
                onPress={() => pick(u)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={apm.userName}>{u.name}</Text>
                  {u.companyName ? <Text style={apm.userCompany}>{u.companyName}</Text> : null}
                </View>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : mode === 'co-captain' ? (
                  // The row's job is less obvious in this mode than in the other
                  // two: the sheet also contains removable rows, so the candidate
                  // rows say what a tap does.
                  <UserPlus size={16} color={colors.brand} />
                ) : null}
              </Pressable>
            );
          }}
        />
      )}
    </>
  );
}

const apm = StyleSheet.create({
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginHorizontal: 6,
    marginBottom: 8,
  },
  searchInput: { flex: 1, fontSize: 13, color: colors.ink },
  // "Current co-captains" block (co-captain mode only).
  currentWrap: { marginHorizontal: 6, marginBottom: spacing.sm },
  currentLabel: { fontSize: 11, fontWeight: '800', color: colors.muted2, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: spacing.xs },
  currentEmpty: { fontSize: 12.5, color: colors.muted, paddingVertical: spacing.sm },
  // maxHeight caps it at ~3 rows; flexShrink: 1 is the load-bearing half — RN
  // defaults children to flexShrink: 0, and inside the sheet's maxHeight 70%
  // clamp a non-shrinking scroll view is simply cropped at the bottom with no way
  // to reach the rest (the same Yoga mistake as the candidate FlatList below and
  // the three precedents in GroupChatEmbedded.tsx). With both set, this list
  // scrolls internally AND yields space to the candidate list when the sheet is
  // short.
  currentList: { maxHeight: 148, flexShrink: 1 },
  currentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 9,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    marginBottom: 6,
  },
  removeBtn: { padding: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.redBorder, backgroundColor: colors.redBg },
  emptyWrap: { paddingVertical: 40, alignItems: 'center', gap: 12 },
  emptyText: { fontSize: 13, color: colors.muted, textAlign: 'center', paddingHorizontal: 16 },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.brand },
  retryText: { fontSize: 12.5, fontWeight: '700', color: colors.brand },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  userName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  userCompany: { fontSize: 12, color: colors.muted, marginTop: 2 },
});

// Filter chip labels
const STATUS_LABEL: Record<string, string> = {
  All: 'All',
  'pre-launch': 'Pre Launch',
  'under-construction': 'Under Construction',
  ready: 'Ready',
};

// ── Main Screen ────────────────────────────────────────────
export default function ProjectsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [statusFilter, setStatusFilter] = useState('All');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [detailProject, setDetailProject] = useState<Project | null>(null);
  const [shareProject, setShareProject] = useState<Project | null>(null);
  const [menuProject, setMenuProject] = useState<Project | null>(null);
  const [matchCounts, setMatchCounts] = useState<Record<string, number>>({});
  const [assignProject, setAssignProject] = useState<Project | null>(null);
  const [assignMode, setAssignMode] = useState<'captain' | 'agent' | 'co-captain' | null>(null);

  const canCreate = can(user, 'project.create');

  // BUG-24: extracted so load() can call it directly after setProjects(data),
  // avoiding the extra render round-trip the old [projects] effect introduced.
  // projectsApiExtended.matchCounts already has its own in-flight+cache layer
  // in api.ts (lines 1766-2012) — no second wrapper is needed here.
  const fetchMatchCounts = useCallback((ids: string[]) => {
    if (!ids.length) return;
    projectsApiExtended.matchCounts(ids)
      .then((counts) => setMatchCounts((prev) => ({ ...prev, ...counts })))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await projectsApiExtended.getAll();
      setProjects(data);
      // BUG-24: fetch match counts in the same tick as the project list lands,
      // so card badges appear with the first render instead of after a second one.
      // Previously a standalone useEffect on [projects] caused a second render
      // before counts were available.
      fetchMatchCounts(data.map(p => p.id).filter(Boolean));
    } catch (e: any) {
      // BUG-11: toast was captured at definition time (deps []); on the first
      // render toast is a no-op stub until the context resolves, so errors
      // during the initial load were silently swallowed. Adding toast to deps
      // ensures the live toast reference is used.
      toast.show(e?.message || 'Failed to load projects', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast, fetchMatchCounts]);

  useEffect(() => { load(); }, [load]);

  // Delete confirmation — previously the delete was immediate with no safeguard,
  // which is dangerous for a destructive action that also deactivates the project's
  // group room. Now we show a native Alert dialog before proceeding.
  const handleDelete = (p: Project) => {
    setMenuProject(null);
    Alert.alert(
      'Delete Project?',
      `Delete "${p.name}"? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeleting(p.id);
            try {
              await projectsApiExtended.delete(p.id);
              setProjects(prev => prev.filter(x => x.id !== p.id));
              toast.show('Deleted', 'success');
            } catch (e: any) {
              toast.show(e?.message || 'Delete failed', 'error');
            } finally {
              setDeleting(null);
            }
          },
        },
      ]
    );
  };

  const handleCopyLink = async (p: Project) => {
    setMenuProject(null);
    const url = visitUrlOf(p);
    try {
      await Share.share({ message: url, url });
    } catch { /* user dismissed */ }
  };

  // ── 3-dot menu actions ──
  // Only Edit Details still opens the website: the edit form (publish draft → live
  // lives inside it) has no native screen yet, so openWeb stays for it alone and the
  // row is labelled "website par khulega". Previous behaviour: Layout Editor and
  // Analytics also went to the browser; both now open native screens
  // (layout-editor, project-analytics). Web dashboard host: https://www.homeintown.in
  const openWeb = async (path: string) => {
    try { await Linking.openURL(`${WEB_DASHBOARD}${path}`); }
    catch { toast.show('Could not open link', 'error'); }
  };
  // These six rows LEAVE the screen (browser, share sheet or a native dialog), so
  // each closes the sheet itself. Previously the menu row did `onClose()` for them
  // and then fired the action 60 ms later — the same stacking that killed the two
  // assignment rows.
  const handleEdit = (p: Project) => { setMenuProject(null); openWeb(`/dashboard/projects/${p.id}/edit`); };
  const handleLayout = (p: Project) => {
    setMenuProject(null);
    router.push({ pathname: '/(dashboard)/layout-editor', params: { projectId: p.id, name: p.name } } as any);
  };
  const handlePlotMap = (p: Project) => {
    setMenuProject(null);
    router.push({ pathname: '/(dashboard)/plot-map', params: { projectId: p.id, slug: p.slug ?? '' } } as any);
  };
  const handleAnalytics = (p: Project) => {
    setMenuProject(null);
    router.push({ pathname: '/(dashboard)/project-analytics', params: { projectId: p.id, name: p.name } } as any);
  };
  const handleQuotation = (p: Project) => {
    setMenuProject(null);
    router.push({ pathname: '/(dashboard)/quotation-new', params: { projectId: p.id } } as any);
  };
  const handleVisit = async (p: Project) => {
    setMenuProject(null);
    const url = visitUrlOf(p);
    try { await Linking.openURL(url); }
    catch { toast.show('Could not open link', 'error'); }
  };

  // ── Assignment handlers ──
  // Role-based assignment: admin assigns captain, captain assigns agent.
  // API endpoints were already present but had no mobile UI until now.
  // Clearing menuProject while setting assignProject in the same handler swaps the
  // host modal's body in place (React batches both, so the Modal never flips to
  // invisible and there is no second dialog to lose).
  // "Assign Captain" is an ownership TRANSFER, not an addition: the backend's
  // ProjectService.assignCaptainToProject writes `{ owner: captainId }`, replacing
  // project.owner outright. PREVIOUS BEHAVIOUR / WHY it was wrong: the row said only
  // "Assign Captain" and the picker opened straight away, so an admin could hand a
  // project away without being told that (a) the old owner loses it from their list
  // and loses unit-edit rights — canEditUnits in src/lib/units.ts keys off
  // owner/coCaptains/assignedAgent, (b) the project moves to the new owner's company
  // group because UniversalGroupService resolves it via ensureBuilderGroup(project.owner),
  // and (c) the property card's builder identity changes, since the announcement
  // snapshot reads owner.name / companyName / isVerifiedBuilder / rating.
  // Same treatment and same reason as Delete Project above: destructive, hard to
  // undo, so confirm first. The dialog is shown BEFORE the picker because the
  // consequence belongs to the whole flow, not to one candidate — confirming once
  // and then browsing the list beats a second dialog on every tap.
  const handleAssignCaptain = (p: Project) => {
    setMenuProject(null);
    Alert.alert(
      'Transfer project ownership?',
      'The captain you pick becomes the owner of this project. The current owner loses it from their list, loses unit-edit rights, and their company stops appearing on the property card.',
      [
        // Cancel leaves assignProject/assignMode untouched (still null), so there is
        // no half-open sheet and no stale picker state to clean up.
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: () => {
            setAssignProject(p);
            setAssignMode('captain');
          },
        },
      ]
    );
  };

  // Same in-place body swap as the other two rows — no setTimeout, no second Modal.
  const handleAssignCoCaptain = (p: Project) => {
    setMenuProject(null);
    setAssignProject(p);
    setAssignMode('co-captain');
  };

  const handleAssignAgent = (p: Project) => {
    setMenuProject(null);
    setAssignProject(p);
    setAssignMode('agent');
  };

  // Back out of the picker to the menu it was opened from (Android back + the X).
  const closePicker = () => {
    setMenuProject(assignProject);
    setAssignProject(null);
    setAssignMode(null);
  };

  // Dismiss the whole sheet, whichever body is showing (overlay tap).
  const dismissSheet = () => {
    setMenuProject(null);
    setAssignProject(null);
    setAssignMode(null);
  };

  const handleAssignSubmit = async (u: AssignCandidate) => {
    const project = assignProject;
    const mode = assignMode;
    if (!project || !mode) return;
    try {
      const updated = mode === 'captain'
        ? await projectsApiExtended.assignCaptain(project.id, u.id)
        : await projectsApiExtended.assignAgent(project.id, u.id);
      // Merge the candidate we PICKED, never the response's owner/assignedAgent.
      // WHY: HIT_Backend/repositories/ProjectRepository.js:71 update() is
      // findByIdAndUpdate(...).lean() with NO .populate() (unlike getAll/getById),
      // so those two fields come back as bare ObjectId strings. transformProject
      // then does `{ ...p.owner, id: String(...) }` on a string, which spreads it
      // character by character into { '0': '6', '1': '8', ... } with id: '' — and
      // that junk used to be written straight into `projects` state.
      setProjects(prev => prev.map(p => (p.id === updated.id ? {
        ...updated,
        // role is the known role of each endpoint's candidates: /projects/captains
        // lists captains, and getMyAgents selects role 'employee' users.
        owner: mode === 'captain'
          ? { id: u.id, name: u.name, role: 'captain', companyName: u.companyName }
          : p.owner,
        assignedAgent: mode === 'agent'
          ? { id: u.id, name: u.name, role: 'employee' }
          : p.assignedAgent,
      } : p)));
      toast.show(mode === 'captain' ? 'Captain assigned' : 'Agent assigned', 'success');
      setAssignProject(null);
      setAssignMode(null);
    } catch (e: any) {
      // Leave the sheet open so the user can retry or pick someone else.
      toast.show(e?.message || 'Assignment failed', 'error');
    }
  };

  // Add/remove one co-captain. Unlike handleAssignSubmit this does NOT clear
  // assignProject/assignMode: the sheet stays open so several changes can be made
  // in one visit (see the mode note in AssignmentPickerBody).
  const handleCoCaptainChange = async (u: AssignCandidate, action: 'add' | 'remove') => {
    const project = assignProject;
    if (!project) return;
    try {
      // The response is deliberately discarded. Same reason as handleAssignSubmit:
      // HIT_Backend/repositories/ProjectRepository.js:71 update() is
      // findByIdAndUpdate(...).lean() with NO .populate(), so the coCaptains it
      // returns are bare ObjectId strings — transformProject keeps them as ids and
      // yields an EMPTY coCaptainDetails, which would wipe the names already on
      // screen. The next list is computed from the project we already hold instead.
      await projectsApiExtended.assignCoCaptain(project.id, u.id, action);
      const merge = (p: Project): Project => {
        const ids = p.coCaptains ?? [];
        const details = p.coCaptainDetails ?? [];
        if (action === 'add') {
          // Guarded against duplicates because the server treats an add of an
          // existing co-captain as a silent no-op; appending twice here would
          // invent a second row and inflate the menu's count.
          return {
            ...p,
            coCaptains: ids.includes(u.id) ? ids : [...ids, u.id],
            coCaptainDetails: details.some(d => d.id === u.id)
              ? details
              // role is known, not guessed: /projects/captains only lists captains.
              : [...details, { id: u.id, name: u.name, role: 'captain', companyName: u.companyName }],
          };
        }
        return {
          ...p,
          coCaptains: ids.filter(id => id !== u.id),
          coCaptainDetails: details.filter(d => d.id !== u.id),
        };
      };
      // BOTH stores, not just `projects`. The picker body renders `current` from
      // the assignProject snapshot, so leaving that stale would show the old list
      // inside the open sheet, and closePicker's setMenuProject(assignProject)
      // would then re-show a stale "Co-Captains: n" count in the menu.
      setProjects(prev => prev.map(p => (p.id === project.id ? merge(p) : p)));
      setAssignProject(prev => (prev && prev.id === project.id ? merge(prev) : prev));
      toast.show(action === 'add' ? 'Co-captain added' : 'Co-captain removed', 'success');
    } catch (e: any) {
      toast.show(e?.message || (action === 'add' ? 'Could not add co-captain' : 'Could not remove co-captain'), 'error');
    }
  };

  const statuses = ['All', 'pre-launch', 'under-construction', 'ready'];

  const filtered = projects.filter(p => {
    const matchS = !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.city?.toLowerCase().includes(search.toLowerCase());
    // Was an exact `p.projectStatus === statusFilter`, so the Ready chip never
    // matched app-created projects (add-project writes 'ready-to-move').
    const matchSt = matchesStatusFilter(p.projectStatus, statusFilter);
    return matchS && matchSt;
  });

  // Search + filter chips — rendered as the scrollable list header so they
  // move together with the project cards.
  // Status tabs are boxless text (active = bold green + underline), with a
  // search icon on the right that opens the search field in their place. The
  // Total / Published / Draft counts that used to sit under the title were
  // dropped with the plain header (green restyle); the filter tabs still split
  // the list by status.
  const listHeader = (
    <View style={{ paddingTop: 8 }}>
      {showSearch ? (
        <View style={s.searchWrap}>
          <Search size={18} color={colors.muted2} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search name or city..."
            placeholderTextColor={colors.muted} style={s.searchInput} autoFocus returnKeyType="search" />
          <Pressable onPress={() => { setSearch(''); setShowSearch(false); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close search">
            <X size={18} color={colors.muted2} />
          </Pressable>
        </View>
      ) : (
        <View style={s.filterBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterContent} style={{ flex: 1 }}>
            {statuses.map(st => {
              const active = statusFilter === st;
              return (
                <Pressable key={st} onPress={() => setStatusFilter(st)} style={s.tab}
                  accessibilityRole="button" accessibilityState={{ selected: active }}>
                  <Text style={[s.tabText, active && s.tabTextActive]} numberOfLines={1}>
                    {STATUS_LABEL[st] ?? st}
                  </Text>
                  {active && <View style={s.tabUnderline} />}
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable onPress={() => setShowSearch(true)} style={s.searchIconBtn} hitSlop={6}
            accessibilityRole="button" accessibilityLabel="Search projects">
            <Search size={20} color={colors.brand} />
          </Pressable>
        </View>
      )}
    </View>
  );

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <PageBackdrop />
      {/* Header: plain (no photo), green round "+" instead of the "New" pill. */}
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
          <MenuButton color={colors.ink} />
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Projects</Text>
          </View>
        </View>
        {canCreate && (
          <Pressable style={s.addBtn} onPress={() => router.push('/(dashboard)/add-project' as any)}
            hitSlop={6} accessibilityRole="button" accessibilityLabel="Create new project">
            <Plus size={22} color="#fff" strokeWidth={2.6} />
          </Pressable>
        )}
      </View>

      {/* Search + Filters scroll WITH the list (ListHeaderComponent).
          Project cards use the same PropertyCard as the Home page. */}
      {loading ? (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
          {listHeader}
          {[0, 1, 2].map(i => <SkeletonCard key={i} />)}
        </ScrollView>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={p => p.id}
          ListHeaderComponent={listHeader}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 12 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brand} />}
          ListEmptyComponent={
            <EmptyState
              icon={<Building2 size={28} color={colors.muted} />}
              title="No projects found"
              subtitle="Try adjusting your search or filters."
              actionLabel={canCreate ? 'Create Project' : undefined}
              // EmptyState renders its button only when BOTH actionLabel and
              // onAction are set; onAction was missing, so "Create Project"
              // never appeared. Same route as the header "New" button.
              onAction={canCreate ? () => router.push('/(dashboard)/add-project' as any) : undefined}
            />
          }
          extraData={deleting}
          renderItem={({ item: p }) => (
            // `deleting` was set by handleDelete but never rendered, so during the
            // DELETE the card looked idle and could be re-opened / deleted again.
            // Dim + block touches on that one card until the request settles.
            <View
              style={deleting === p.id ? s.cardDeleting : undefined}
              pointerEvents={deleting === p.id ? 'none' : 'auto'}
            >
              {/* Same card as the Home page. No "View Project" button: the whole
                  card opens the details; share + menu are icons on the photo's
                  right side. The buyer-match count moved into the footer note. */}
              <PropertyCard
                project={p}
                onPress={() => setDetailProject(p)}
                tag={p.isPublished ? undefined : 'Draft'}
                footerNote={matchCounts[p.id] ? `${matchCounts[p.id]} buyer match${matchCounts[p.id] === 1 ? '' : 'es'}` : undefined}
                // View Project -> the property's landing page on the map.
                onViewProperty={() => (router as any).navigate({ pathname: '/(dashboard)/crm', params: { mapProject: p.id, mapNonce: String(Date.now()) } })}
                actions={
                  <>
                    <CardIconButton onPress={() => setShareProject(p)} label={`Share ${p.name}`}>
                      <Share2 size={17} color={colors.brand} />
                    </CardIconButton>
                    <CardIconButton onPress={() => setMenuProject(p)} label={`More options for ${p.name}`}>
                      <MoreVertical size={17} color={colors.brand} />
                    </CardIconButton>
                  </>
                }
              />
              {deleting === p.id ? (
                <View style={s.deletingOverlay}>
                  <ActivityIndicator size="small" color={colors.redText} />
                </View>
              ) : null}
            </View>
          )}
        />
      )}

      {/* Full project details popup */}
      <ProjectDetailsModal project={detailProject} onClose={() => setDetailProject(null)} variant="green" />

      {/* Share sheet (Copy link, QR, brochure/PDF) */}
      {shareProject && <ShareModal project={shareProject} onClose={() => setShareProject(null)} />}

      {/* ONE host modal for the 3-dot menu AND the assignment picker.
          There used to be two sibling RN Modals here and the picker was mounted
          60 ms after the menu was unmounted, which is why Assign Captain /
          Assign Agent did nothing on the device (see ProjectMenuBody). The body
          is chosen from the state that is already there: menu first, else picker. */}
      <Modal
        visible={!!menuProject || !!(assignProject && assignMode)}
        transparent
        animationType="slide"
        // Android back: out of the picker goes back to the menu it came from,
        // out of the menu dismisses.
        onRequestClose={menuProject ? dismissSheet : closePicker}
      >
        <Pressable style={km.overlay} onPress={dismissSheet}>
          <Pressable style={[km.sheet, !menuProject && { maxHeight: '70%' }]} onPress={() => {}}>
            {menuProject ? (
              <ProjectMenuBody
                project={menuProject}
                user={user}
                onClose={dismissSheet}
                onEdit={handleEdit}
                onLayout={handleLayout}
                onPlotMap={handlePlotMap}
                onAnalytics={handleAnalytics}
                onQuotation={handleQuotation}
                onCopyLink={handleCopyLink}
                onVisit={handleVisit}
                onDelete={handleDelete}
                onAssignCaptain={handleAssignCaptain}
                onAssignCoCaptain={handleAssignCoCaptain}
                onAssignAgent={handleAssignAgent}
              />
            ) : assignProject && assignMode ? (
              <AssignmentPickerBody
                // Remount on a mode change so the candidate fetch and the search
                // box never carry over from a captain list into an agent list.
                // The key deliberately does NOT include the co-captain list: a
                // merge must not remount the body, or the candidate fetch would
                // re-run and the typed search would be lost after every add.
                key={`${assignProject.id}:${assignMode}`}
                mode={assignMode}
                current={coCaptainRows(assignProject)}
                // The project's own captain cannot be a co-captain — the server
                // throws 'This captain is already the primary captain of the
                // project' — and an already-assigned co-captain would be a no-op.
                excludeIds={[...(assignProject.coCaptains ?? []), assignProject.owner?.id].filter(Boolean) as string[]}
                onClose={closePicker}
                onAssign={assignMode === 'co-captain' ? (u => handleCoCaptainChange(u, 'add')) : handleAssignSubmit}
                onRemove={u => handleCoCaptainChange(u, 'remove')}
              />
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#EAF8EE' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  title: { fontSize: 24, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12.5, color: colors.muted2, fontWeight: '600', marginTop: 1 },
  cardDeleting: { opacity: 0.5 },
  deletingOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  iconBtn: { padding: 9, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  // Green round "+" (was an orange-gradient "+ New" pill).
  addBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10, paddingHorizontal: 14, height: 42, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(31,77,58,0.10)' },
  searchInput: { flex: 1, fontSize: 15, color: colors.ink, padding: 0 },
  // Transparent floating-pill filter bar (same look as footer + My Group row).
  filterBar: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, paddingHorizontal: 4, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.62)', borderWidth: 1, borderColor: 'rgba(31,77,58,0.10)' },
  filterContent: { gap: 16, alignItems: 'center', paddingHorizontal: 8 },
  tab: { paddingVertical: 8, paddingHorizontal: 4, position: 'relative' },
  tabText: { fontSize: 13.5, fontWeight: '600', color: colors.muted },
  tabTextActive: { color: colors.brand, fontWeight: '800' },
  tabUnderline: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2.5, borderRadius: 2, backgroundColor: colors.brand },
  searchIconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
