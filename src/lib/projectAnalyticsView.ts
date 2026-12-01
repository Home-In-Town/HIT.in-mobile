// Pure mapper for the native per-project Analytics screen (design 7.6).
// Input is the raw GET /analytics/projects/:id body: totals plus raw CtaClick and
// Visit documents. Anything malformed degrades to 0 / [] / '-' instead of throwing,
// because the screen must never crash on a document the server shaped differently.

export type CtaBar = { key: 'call' | 'whatsapp' | 'form' | 'other'; label: string; count: number; widthPct: number };
export type VisitRow = { key: string; when: string; duration: string };
export type ProjectAnalyticsView = {
  visits: number;
  uniqueLeads: number;
  timeSpent: string;
  ctaTotal: number;
  bars: CtaBar[];
  recent: VisitRow[];
  isEmpty: boolean;
};

const num = (v: unknown): number => (typeof v === 'number' && isFinite(v) ? v : 0);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Seconds -> 'Xm Ys' (same as the website). */
export function formatDuration(seconds: unknown): string {
  const t = Math.max(0, Math.floor(num(seconds)));
  return `${Math.floor(t / 60)}m ${t % 60}s`;
}

function formatWhen(ts: unknown): string {
  if (typeof ts !== 'string' || !ts) return '-';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const BAR_DEFS: Array<{ key: CtaBar['key']; label: string }> = [
  { key: 'call', label: 'Calls' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'form', label: 'Form' },
  { key: 'other', label: 'Other' },
];

export function buildProjectAnalyticsView(raw: unknown): ProjectAnalyticsView {
  const r: any = raw && typeof raw === 'object' ? raw : {};
  const counts: Record<CtaBar['key'], number> = { call: 0, whatsapp: 0, form: 0, other: 0 };
  for (const c of arr(r.ctaClicks)) {
    const t = c && typeof c === 'object' ? c.ctaType : undefined;
    if (t === 'call') counts.call += 1;
    else if (t === 'whatsapp') counts.whatsapp += 1;
    else if (t === 'form') counts.form += 1;
    else counts.other += 1;
  }
  const max = Math.max(counts.call, counts.whatsapp, counts.form, counts.other);
  const bars = BAR_DEFS.map((d) => ({
    key: d.key,
    label: d.label,
    count: counts[d.key],
    widthPct: max > 0 ? Math.round((counts[d.key] / max) * 100) : 0,
  }));
  const recent = arr(r.recentVisits).map((v, i) => {
    const o = v && typeof v === 'object' ? v : {};
    return {
      key: typeof o._id === 'string' && o._id ? o._id : `v${i}`,
      when: formatWhen(o.timestamp),
      duration: formatDuration(o.duration),
    };
  });
  const view = {
    visits: num(r.totalVisits),
    uniqueLeads: num(r.uniqueLeads),
    timeSpent: formatDuration(r.totalTimeSpent),
    ctaTotal: counts.call + counts.whatsapp + counts.form + counts.other,
    bars,
    recent,
  };
  return { ...view, isEmpty: view.visits === 0 && view.uniqueLeads === 0 && view.ctaTotal === 0 && recent.length === 0 };
}
