// Pure date helpers for the site-visit forms. Previously the visit date was a
// free-typed YYYY-MM-DD string, which allowed typos and past dates.

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * YYYY-MM-DD from LOCAL calendar fields. Never toISOString(): it converts to UTC,
 * so a pick of 1 Nov at 00:00 in IST would come out as 31 Oct.
 */
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Strict YYYY-MM-DD -> local Date at midnight, or null (also for 2025-02-30). */
export function parseIsoDate(s: string | null | undefined): Date | null {
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || '').trim());
  if (!mt) return null;
  const y = Number(mt[1]), mo = Number(mt[2]), da = Number(mt[3]);
  const d = new Date(y, mo - 1, da);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da ? d : null;
}

/** Local midnight today: the earliest selectable visit date. */
export function startOfToday(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}