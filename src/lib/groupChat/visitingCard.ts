// View-model helpers for the 'visiting_card' group message. Pure apart from
// cardImage's publicCardUrl (its native imports are mocked in tests), so the
// bubble, the full-card sheet and the send path share one tested mapping.
import type { CardTemplate, GroupVisitingCard, VisitingCardData } from '../api';
import { publicCardUrl } from '../cardImage';
import { waUrl } from '../phone';
import { isSafeHttpUrl } from '../safeUrl';
import { sendFailureMessage } from '../sendFailure';

const TEMPLATES: CardTemplate[] = ['classic', 'dark', 'minimal'];

const str = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s : null;
};

/** `tel:` link with only digits and a leading +, or '' when there is no number. */
export function telUrl(phone?: string | null): string {
  const raw = String(phone ?? '').trim();
  const plus = raw.startsWith('+') ? '+' : '';
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? `tel:${plus}${digits}` : '';
}

/**
 * A complete VisitingCardData from a (possibly partial) server snapshot, so the
 * existing VisitingCard renderer and buildVCard/shareVCard are reused unchanged.
 * Unknown templates fall back to 'classic' instead of indexing an undefined
 * palette. `role` is not in the snapshot (the server leaves it out) and is not
 * drawn by the card, so it is ''.
 */
export function cardDataFromSnapshot(snap: GroupVisitingCard | null | undefined, fallbackName = ''): VisitingCardData {
  const s = snap || {};
  const template = TEMPLATES.includes(s.template as CardTemplate) ? (s.template as CardTemplate) : 'classic';
  const social = s.social || {};
  const address = s.address || {};
  return {
    code: str(s.code),
    published: s.published === true,
    template,
    name: str(s.name) || str(fallbackName) || '',
    phone: str(s.phone) || '',
    email: str(s.email),
    companyName: str(s.companyName),
    designation: str(s.designation),
    website: str(s.website),
    reraAgentNo: str(s.reraAgentNo),
    social: { instagram: str(social.instagram), facebook: str(social.facebook), youtube: str(social.youtube) },
    photoUrl: str(s.photoUrl),
    logoUrl: str(s.logoUrl),
    address: { line: str(address.line), city: str(address.city), state: str(address.state), pinCode: str(address.pinCode) },
    verified: s.verified === true,
    role: '',
  };
}

export interface VisitingCardView {
  name: string;
  initials: string;
  subtitle: string;
  phone: string;
  verified: boolean;
  imageUrl: string | null;
  publicUrl: string | null;
  telHref: string;
  waHref: string | null;
}

function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || '?').slice(0, 1);
  return letters.toUpperCase();
}

/**
 * What the compact bubble and the sheet's action rows draw. The public link is
 * only offered when the card was published at send time, because an
 * unpublished card's page answers 404. Image URLs go through isSafeHttpUrl:
 * they come from another user's profile and reach <Image>/openURL.
 */
export function visitingCardView(snap: GroupVisitingCard | null | undefined, senderName = ''): VisitingCardView {
  const card = cardDataFromSnapshot(snap, senderName);
  const name = card.name || 'Contact';
  const imageUrl = [card.logoUrl, card.photoUrl].find((u) => isSafeHttpUrl(u)) || null;
  return {
    name,
    initials: initialsOf(name),
    subtitle: [card.designation, card.companyName].filter(Boolean).join(' · '),
    phone: card.phone,
    verified: card.verified,
    imageUrl,
    publicUrl: card.published && card.code ? publicCardUrl(card.code) : null,
    telHref: telUrl(card.phone),
    waHref: card.phone ? waUrl(card.phone) : null,
  };
}

/** The confirm sheet nudges "Card edit karo" when the card would look bare. */
export function isCardIncomplete(card?: Pick<VisitingCardData, 'designation' | 'companyName'> | null): boolean {
  return !card?.designation?.trim() || !card?.companyName?.trim();
}

export const CARD_NOT_LIVE_MESSAGE = 'Server pe abhi live nahi hai — visiting card thodi der baad bhejo.';

/**
 * Toast text for a failed card send. Today's production backend has no
 * 'visiting_card' in its enum, so GroupMessage.create throws and the server
 * answers 500 "... `visiting_card` is not a valid enum value ...". Without this
 * mapping the user would see the generic "check your connection" line, which
 * is wrong — retrying will not help until the backend is deployed. A 404 means
 * the route or user lookup is missing on that server, treated the same way.
 * 400/403 carry the server's own reason (wrong room type, not a member).
 */
export function visitingCardSendError(err: unknown): string {
  const e = err as { status?: number; message?: unknown } | null;
  const status = typeof e?.status === 'number' ? e.status : 0;
  const message = typeof e?.message === 'string' ? e.message : '';
  if (status >= 500 && /not a valid enum value|visiting_card/i.test(message)) return CARD_NOT_LIVE_MESSAGE;
  if (status === 404) return CARD_NOT_LIVE_MESSAGE;
  return sendFailureMessage(err);
}
