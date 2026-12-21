// Pulls a referral code out of whatever carried it into the app:
//  - the Play Install Referrer string:  "ref=HIT-ABC234&utm_source=..."
//  - an App Link URL:                   "https://www.homeintown.in/join?ref=HIT-ABC234"
//  - a code the user typed:             " hit-abc234 "
// Codes look like HIT-XXXXXX (backend User.generateUniqueReferralCode, with a
// longer timestamp fallback). Anything else returns '' so junk never reaches the
// sign-up form or the backend.

const CODE_RE = /^HIT-[A-Z0-9]{4,16}$/;

export function normalizeReferralCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : '';
}

function refFromQuery(query: string): string {
  for (const part of query.replace(/^[?#]/, '').split('&')) {
    const [k, ...rest] = part.split('=');
    if (decodeURIComponent((k || '').trim()).toLowerCase() === 'ref') {
      try { return decodeURIComponent(rest.join('=')); } catch { return rest.join('='); }
    }
  }
  return '';
}

export function extractReferralCode(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) return '';
  const s = input.trim();

  // A bare code.
  const direct = normalizeReferralCode(s);
  if (direct) return direct;

  // A URL or a query string ("ref=...&..."). The Play referrer is often
  // URL-encoded once more ("ref%3DHIT-...%26utm_source..."), so try both.
  const candidates = [s];
  try { const dec = decodeURIComponent(s); if (dec !== s) candidates.push(dec); } catch { /* keep raw */ }
  for (const c of candidates) {
    const q = c.includes('?') ? c.slice(c.indexOf('?') + 1) : c;
    const code = normalizeReferralCode(refFromQuery(q));
    if (code) return code;
  }
  return '';
}
