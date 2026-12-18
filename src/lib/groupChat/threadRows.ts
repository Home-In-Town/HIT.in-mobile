// Turns the flat message array into the rows the universal-room chat renders:
// date separators plus messages carrying run-grouping flags. Pure, built once in
// a useMemo in GroupChatEmbedded, so a bubble only receives primitives. The
// alternative (each bubble inspecting its neighbours) is the O(n^2) pattern the
// unit-summary code already documents avoiding. Types only from api.ts, which
// imports expo-constants at module scope.
import type { GroupMessage } from '../api';
import { MONTH_SHORT } from './formatting';
import { localDateKey } from './unitSummaries';

export type ThreadRow =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'msg'; key: string; msg: GroupMessage; isMe: boolean; showHeader: boolean; isLastInRun: boolean };

// Only these draw as a chat bubble/card with an avatar + name. Everything else
// (system pill, unit/site-visit/announcement cards, requirement and visiting
// cards) is its own centred or self-aligned block, so it ends a run instead of
// joining one.
const RUN_TYPES = new Set(['text', 'image', 'file', 'inventory_card']);

export function dateLabelFor(d: Date, now: Date): string {
  const key = localDateKey(d);
  if (key === localDateKey(now)) return 'Today';
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === localDateKey(y)) return 'Yesterday';
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * `isHidden` lists messages MessageBubble renders as nothing (the pinned project
 * summary, a unit_update that is not its day's first). They are dropped here so
 * they neither leave a blank row nor split a run.
 * A message with an unparseable createdAt gets no date separator of its own and
 * keeps the previous day, rather than printing "NaN undefined".
 */
export function buildThreadRows(
  messages: GroupMessage[],
  meId: string,
  now: Date,
  isHidden?: (m: GroupMessage) => boolean,
): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let lastDay = '';
  let prev: { senderId: string; day: string; run: boolean } | null = null;
  let prevRowIdx = -1;

  for (const msg of messages) {
    if (isHidden && isHidden(msg)) continue;
    const d = new Date(msg.createdAt);
    const valid = !isNaN(d.getTime());
    const day = valid ? localDateKey(d) : lastDay;
    if (valid && day !== lastDay) {
      rows.push({ kind: 'date', key: `d:${day}`, label: dateLabelFor(d, now) });
      lastDay = day;
    }
    const run = RUN_TYPES.has(msg.messageType);
    const senderId = msg.sender?.id || '';
    const continues = !!prev && prev.run && run && prev.senderId === senderId && prev.day === day;
    // The previous message stops being last-in-run when this one continues it.
    if (continues && prevRowIdx >= 0) {
      const p = rows[prevRowIdx];
      if (p.kind === 'msg') rows[prevRowIdx] = { ...p, isLastInRun: false };
    }
    rows.push({ kind: 'msg', key: `m:${msg.id}`, msg, isMe: !!meId && senderId === meId, showHeader: !continues, isLastInRun: true });
    prevRowIdx = rows.length - 1;
    prev = { senderId, day, run };
  }
  return rows;
}

/** Row index holding a message, or -1. Used by the "scroll to source message" lookup. */
export function rowIndexOfMessage(rows: ThreadRow[], messageId: string): number {
  return rows.findIndex(r => r.kind === 'msg' && r.msg.id === messageId);
}
