// View-model for the 'site_visit_request' group card, plus the time helpers the booking sheet uses.
// Pure: no network, no React. The card is built by the server (GroupMessage.siteVisitRequest), so it
// cannot be forged, and it stays readable if the user or property is renamed.
import type { GroupMessage } from '../api';

type Snapshot = NonNullable<GroupMessage['siteVisitRequest']>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-30T00:00:00.000Z" or "2026-12-30" -> "30 Dec 2026"; anything else -> ''. */
export function formatRequestDay(raw?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw ?? ''));
  if (!m) return '';
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return '';
  return `${Number(m[3])} ${MONTHS[mon - 1]} ${m[1]}`;
}

/** A Date from the native time picker -> "11:00 AM" (what the server expects). */
export function formatClockTime(d: Date): string {
  const h24 = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${suffix}`;
}

/** "11:00 AM" -> a Date on today with that time, for opening the picker at the current value. Null if unparseable. */
export function parseClockTime(s: string | null | undefined, base: Date = new Date()): Date | null {
  const m = /^(\d{1,2}):(\d{2})\s?(AM|PM)$/i.exec(String(s ?? '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  const d = new Date(base);
  d.setHours(h, Number(m[2]), 0, 0);
  return d;
}

export interface SiteVisitRequestView {
  requestId: string;
  projectId: string;
  /** Status pill text. */
  tag: string;
  accepted: boolean;
  project: string;
  /** "Ravi booked a site visit" */
  headline: string;
  /** "30 Dec 2026, 11:00 AM" */
  when: string;
  /** "Accepted by Pooja" or '' while pending. */
  acceptedLine: string;
  /** A Picker sees the Accept button only while the request is still open. */
  showAccept: boolean;
  accessibility: string;
}

/**
 * What the card draws. `viewerIsPicker` decides whether the Accept button shows; the server still
 * checks the role on accept. Returns null for a payload without a request id, so the message falls
 * back to the plain text bubble.
 */
export function siteVisitRequestView(
  s: Snapshot | null | undefined,
  viewerIsPicker: boolean,
  viewerId?: string,
): SiteVisitRequestView | null {
  if (!s || !s.request) return null;
  const accepted = s.status === 'accepted';
  const project = s.projectName || 'the property';
  const who = viewerId && s.requesterId && viewerId === s.requesterId ? 'You' : (s.requesterName || 'A member');
  const when = [formatRequestDay(s.scheduledFor), s.scheduledTime].filter(Boolean).join(', ');
  const own = !!viewerId && !!s.requesterId && viewerId === s.requesterId;
  return {
    requestId: s.request,
    projectId: s.project || '',
    tag: accepted ? 'Site visit accepted' : s.audience === 'project' ? 'Site visit request' : 'Site visit booked',
    accepted,
    project,
    headline: `${who} booked a site visit`,
    when,
    acceptedLine: accepted ? `Accepted by ${s.acceptedByName || 'a Picker'}` : '',
    // A requester cannot accept their own request (the server refuses it too).
    showAccept: !accepted && viewerIsPicker && !own,
    accessibility: `${who} booked a site visit for ${project}${when ? ` on ${when}` : ''}. ${accepted ? `Accepted by ${s.acceptedByName || 'a Picker'}.` : 'Waiting for a Picker.'}`,
  };
}

/** True when this user holds the Picker role in the room (a role override from this session wins). */
export function isRoomPicker(
  members: Array<{ user: { id: string }; groupRole?: string | null }> | undefined,
  meId: string | undefined,
  overrides: Record<string, string | null | undefined> = {},
): boolean {
  if (!meId) return false;
  const override = overrides[meId];
  if (override !== undefined) return override === 'picker/site_visit';
  return (members || []).some(m => m.user.id === meId && m.groupRole === 'picker/site_visit');
}
