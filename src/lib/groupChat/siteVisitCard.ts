// View-model helpers for 'site_visit' group cards and the "Schedule site visit"
// action in a project group. Pure: no network, no React.
//
// Scope (decisions.md 1 and 2): the card is a normal group message, so only members
// of that project room see it. The client shows the first name only; the server
// already stores first names on new cards and old cards keep their stored name.
// Create needs access to the lead; arrive / complete / cancel belong to the performer
// or an admin (the server decides, the client only reports).
import type { GroupMessage } from '../api';

type SiteVisitSnapshot = NonNullable<GroupMessage['siteVisit']>;

export type SiteVisitTone = 'info' | 'progress' | 'done' | 'cancelled';

export interface SiteVisitCardView {
  kind: SiteVisitSnapshot['kind'];
  /** Status pill text. Pills keep their own colours; they carry meaning. */
  tag: string;
  tone: SiteVisitTone;
  project: string;
  /** "with Ravi · by Amit" */
  sub: string;
  /** "12 Nov 2026 · 11:00 AM" for a scheduled card, otherwise ''. */
  when: string;
  /** "42 min on site" for a completed card with a measured dwell, otherwise ''. */
  dwell: string;
  accessibility: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** First name only, so a client's full name never reaches the group. */
export function firstNameOnly(name?: string | null): string {
  const first = String(name ?? '').trim().split(/\s+/)[0];
  return first || 'a client';
}

/** "2026-11-12T00:00:00.000Z" or "2026-11-12" -> "12 Nov 2026"; anything else -> ''. */
export function formatVisitDay(raw?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw ?? ''));
  if (!m) return '';
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return '';
  return `${Number(m[3])} ${MONTHS[mon - 1]} ${m[1]}`;
}

/**
 * What a site_visit card draws, or null for a kind this build does not know. A null
 * makes the bubble fall back to the message `content` text, so a newer server kind
 * is readable instead of crashing or vanishing.
 */
export function siteVisitCardView(sv: SiteVisitSnapshot | null | undefined): SiteVisitCardView | null {
  if (!sv) return null;
  const project = sv.projectName || 'the site';
  const subParts = [`with ${firstNameOnly(sv.leadName)}`];
  if (sv.performedByName) subParts.push(`by ${sv.performedByName}`);
  const sub = subParts.join(' · ');
  const base = { kind: sv.kind, project, sub, when: '', dwell: '' };
  switch (sv.kind) {
    case 'scheduled': {
      const when = [formatVisitDay(sv.scheduledFor), sv.scheduledTime].filter(Boolean).join(' · ');
      return { ...base, tag: 'Site visit scheduled', tone: 'info', when, accessibility: `Site visit scheduled at ${project}${when ? ` on ${when}` : ''}. Tap to open the project.` };
    }
    case 'arrived':
      return { ...base, tag: 'Arrived on site', tone: 'progress', accessibility: `Arrived at ${project}. Tap to open the project.` };
    case 'completed': {
      // dwellMinutes is undefined when never measured; that is not a 0-minute visit.
      const dwell = typeof sv.dwellMinutes === 'number' ? `${sv.dwellMinutes} min on site` : '';
      return { ...base, tag: 'Site visit completed', tone: 'done', dwell, accessibility: `Site visit completed at ${project}. Tap to open the project.` };
    }
    case 'cancelled':
      return { ...base, tag: 'Site visit cancelled', tone: 'cancelled', accessibility: `Site visit at ${project} cancelled. Tap to open the project.` };
    default:
      return null;
  }
}

export interface GroupCardResult { posted?: boolean; reason?: string | null }

/**
 * The toast after scheduling a visit. A visit is always recorded; the group card is
 * posted only when the performer is a member of the project room, and the performer
 * is never auto-added. Previous behaviour: nothing told the user why no card showed.
 */
export function scheduleOutcomeNotice(
  r: { created?: boolean; groupCard?: GroupCardResult | null } | null | undefined,
): { text: string; type: 'success' | 'info' } {
  const g = r?.groupCard;
  if (r && r.created === false) return { text: 'A visit for this client is already open. No new card was posted.', type: 'info' };
  if (!g || g.posted) return { text: 'Site visit scheduled in the group', type: 'success' };
  switch (g.reason) {
    case 'NOT_MEMBER': return { text: 'Visit saved, but you are not a member of this project group, so no card was posted. Join the group first.', type: 'info' };
    case 'NO_PROJECT_ROOM': return { text: 'Visit saved, but this project has no group, so no card was posted.', type: 'info' };
    default: return { text: 'Visit saved, but the group card could not be posted.', type: 'info' };
  }
}

/** Date YYYY-MM-DD (a real calendar day) and a non-empty time. Returns an error text or null. */
export function validateVisitSchedule(date: string, time: string): string | null {
  const d = String(date ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return 'Date YYYY-MM-DD format me daalo';
  const y = Number(m[1]); const mo = Number(m[2]); const da = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, da));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== da) return 'Ye date sahi nahi hai';
  if (!String(time ?? '').trim()) return 'Visit ka time daalo (e.g. 11:00 AM)';
  return null;
}
