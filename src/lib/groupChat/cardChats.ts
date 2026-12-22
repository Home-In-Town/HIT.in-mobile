// Pure helpers for the "Chats" action on Posted property cards.
// No React / RN imports so they stay unit-testable under the node jest env.

export type CardChatMode = 'none' | 'start' | 'list';

/**
 * Which Chats action a card gets. PREVIOUS BEHAVIOUR: a Posted card had only
 * "View Details". 'none' keeps that for the classic variant, Uploaded cards,
 * and cards whose sender was deleted (normalizeMsg gives sender.id === '', so
 * there is nobody to chat with).
 */
export function cardChatMode(a: {
  chatVariant: boolean;
  kind: string;
  senderId: string;
  meId: string;
  hasHandler: boolean;
}): CardChatMode {
  if (!a.chatVariant || a.kind !== 'posted' || !a.senderId || !a.hasHandler) return 'none';
  return a.meId && a.senderId === a.meId ? 'list' : 'start';
}

/** 'Chats' for someone else's card; 'Chats (N)' on your own once the count is known. */
export function cardChatsLabel(mode: CardChatMode, count?: number): string {
  if (mode === 'list' && typeof count === 'number') return `Chats (${count})`;
  return 'Chats';
}

/** Context strip text for a card chat; empty parts are dropped. */
export function cardChatContextLine(ctx?: { title?: string; location?: string; priceLabel?: string } | null): string {
  if (!ctx) return '';
  const head = [ctx.title, ctx.location].filter(Boolean).join(' - ');
  const full = [head, ctx.priceLabel].filter(Boolean).join(', ');
  return full ? `Is property ke baare mein: ${full}` : '';
}

const CHUNK = 100;
const TTL_MS = 30_000;

/**
 * Batches poster-side counts. N cards mounting in one tick would otherwise be
 * N requests; here ids requested in the same tick go out as one call (chunked
 * at the backend's 100 limit) and results are cached for 30 s.
 */
export function createCardChatCountStore(fetchCounts: (ids: string[]) => Promise<Record<string, number>>) {
  const cache = new Map<string, { value: number; at: number }>();
  const inflight = new Map<string, Promise<number | undefined>>();
  const waiting = new Map<string, { resolve: (n: number | undefined) => void }[]>();
  const subs = new Set<() => void>();
  let scheduled = false;

  const notify = () => subs.forEach((fn) => { try { fn(); } catch { /* a bad subscriber must not break others */ } });

  async function flush() {
    scheduled = false;
    const batch = new Map(waiting);
    waiting.clear();
    const ids = Array.from(batch.keys());
    let anyOk = false;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      let counts: Record<string, number> = {};
      let ok = true;
      try {
        counts = await fetchCounts(chunk);
      } catch {
        ok = false;
      }
      if (ok) anyOk = true;
      for (const id of chunk) {
        // PREVIOUS BEHAVIOUR: a failed fetch resolved 0 and still notified, so the
        // card showed Chats (0) and its subscriber re-pulled forever. Now a failure
        // resolves undefined (label stays Chats) and does not notify.
        const value = ok ? Number(counts[id] ?? 0) || 0 : undefined;
        if (ok && value !== undefined) cache.set(id, { value, at: Date.now() });
        inflight.delete(id);
        (batch.get(id) || []).forEach((w) => w.resolve(value));
      }
    }
    if (anyOk) notify();
  }

  return {
    get(id: string): Promise<number | undefined> {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.value);
      const pending = inflight.get(id);
      if (pending) return pending;
      const p = new Promise<number | undefined>((resolve) => {
        const list = waiting.get(id) || [];
        list.push({ resolve });
        waiting.set(id, list);
      });
      inflight.set(id, p);
      if (!scheduled) {
        scheduled = true;
        setTimeout(() => { void flush(); }, 0);
      }
      return p;
    },
    peek(id: string): number | undefined {
      return cache.get(id)?.value;
    },
    invalidate(ids?: string[]) {
      if (!ids) cache.clear();
      else ids.forEach((id) => cache.delete(id));
      notify();
    },
    subscribe(fn: () => void) {
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
  };
}
