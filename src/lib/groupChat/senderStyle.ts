// Per-sender colour + initials, shared by the chat avatar, the sender name above
// a bubble and the posted-property card. Pure (theme tokens only) so it is unit
// tested; MessageBubble used to hold the colour hash privately as `brokerColor`.
import { colors } from '../../theme';

// Stable per-user colour (djb2 hash over the id/name). Moved verbatim from
// MessageBubble so the posted-card broker colour is unchanged and the avatar, the
// name and the card all agree on one colour for a person.
export const SENDER_COLORS = ['#1A6B4A', '#2563EB', '#7C3AED', '#BE185D', '#D97706', '#0891B2', '#16A34A', colors.amberText];

export function senderColor(seed: string): string {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h) + seed.charCodeAt(i);
  return SENDER_COLORS[Math.abs(h) % SENDER_COLORS.length];
}

// Up to two letters: first letter of the first and last word. Iterates by code
// point (Array.from) so an emoji or other astral character is not cut in half
// into a lone surrogate. Empty / whitespace-only names give '?'.
export function initialsOf(name: string): string {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = Array.from(words[0])[0] || '';
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] || '') : '';
  return (first + last).toUpperCase() || '?';
}
