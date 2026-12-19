// Decides whether a Buy / Sell / Rent quick-start can answer the visible
// conversation as-is, or must reset it to a fresh step-1 first.
//
// The quick-start must always begin a clean conversation. It used to answer
// whenever the latest template was the intent question, even when an older
// conversation (answers, results, an actions tray) was still visible above it,
// so the user saw the previous chat instead of a fresh start.

export interface IntentStartMsg {
  messageType?: string;
  template?: { slotId?: string; inputType?: string } | null;
}

const DONE_TYPES = new Set(['results', 'summary', 'actions']);

/** The template of the last system message that carries one. */
export function lastTemplate(msgs: readonly IntentStartMsg[]): IntentStartMsg['template'] | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m && m.messageType === 'system' && m.template) return m.template;
  }
  return undefined;
}

/**
 * True when the visible conversation is a clean, unanswered intent question:
 * the active question is `intent`, the user has not answered anything yet, and
 * no earlier lead's summary / results / actions tray is on screen.
 */
export function isCleanIntentStart(msgs: readonly IntentStartMsg[]): boolean {
  if (!msgs.length) return false;
  if (lastTemplate(msgs)?.slotId !== 'intent') return false;
  for (const m of msgs) {
    if (!m) continue;
    if (m.messageType !== 'system') return false; // a user answer is visible
    if (m.template?.inputType && DONE_TYPES.has(m.template.inputType)) return false;
  }
  return true;
}
