// API Service for HomeInTown Mobile (Expo)
// Ported from the web app's src/lib/api.ts.
// Key difference: web uses httpOnly cookies (credentials: 'include');
// mobile uses a JWT stored in SecureStore, sent via Authorization: Bearer.

import Constants from 'expo-constants';
import { tokenStorage } from './storage';
import { normalizeMsg } from './groupChat/messages';
import { classifySessionStatus } from './sessionRetry';
import type { PlotDetails } from './propertySchema';

const API_URL =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
  'https://sales-website-backend-624770114041.asia-south1.run.app/api';

export class ApiError extends Error {
  status: number;
  /**
   * Machine-readable error code from the response body, when the server sent
   * one (e.g. 'INCOMPLETE_REQUIREMENTS', 'NOT_QUALIFIED').
   */
  code?: string;
  /**
   * The full parsed response body. Needed for errors that carry structured
   * detail the UI must act on — e.g. the `missing` field list returned when a
   * lead cannot be qualified yet.
   */
  data?: any;
  /**
   * How long the caller should wait before retrying, in seconds. Only set on a
   * 429 — read from the server's Retry-After header so a screen can say "try
   * again in 45 seconds" instead of just failing.
   */
  retryAfterSeconds?: number;

  constructor(message: string | null | undefined, status: number, body?: any) {
    super(message ?? 'Unknown error');
    this.status = status;
    this.data = body ?? undefined;
    if (body && typeof body.error === 'string') this.code = body.error;
  }
}

export async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await tokenStorage.get();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(extra || {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

// Fallback wait used when a 429 arrives with no usable hint at all. One minute
// is the shortest window the backend limiters use, so it never under-promises.
const RATE_LIMIT_FALLBACK_SECONDS = 60;

// express-rate-limit sends Retry-After in SECONDS (measured against the live
// backend: 'retry-after: 60'), and with standardHeaders 'draft-7' it also sends
// a combined 'ratelimit: limit=1, remaining=0, reset=60' whose reset is seconds
// too. Prefer Retry-After, fall back to that reset hint, then to a constant, so
// a 429 can always name a wait.
function parseRetryAfterSeconds(response: Response): number {
  const header = response.headers.get('Retry-After');
  const parsed = header ? parseInt(header, 10) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  const reset = /reset\s*=\s*(\d+)/i.exec(response.headers.get('RateLimit') || '');
  const resetSeconds = reset ? parseInt(reset[1], 10) : NaN;
  if (Number.isFinite(resetSeconds) && resetSeconds > 0) return resetSeconds;

  return RATE_LIMIT_FALLBACK_SECONDS;
}

// Phrase a wait the way a person would say it. The general limiter's window is
// 15 minutes, and printing a bare "in 900 seconds" reads like a bug, so
// anything longer than a minute and a half is rounded to minutes.
function describeWait(seconds: number): string {
  if (seconds <= 90) return `in ${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? 'in about a minute' : `in about ${minutes} minutes`;
}

// D10: central "session expired" hook. authContext registers it (api.ts never
// imports authContext, so there is no cycle). PREVIOUS BEHAVIOUR: a 401 on a
// protected call was just another thrown ApiError, so a dead/expired token
// left the user inside a dashboard where every screen failed one by one and
// nothing sent them back to login.
let sessionExpiredHandler: (() => void) | null = null;
export function setSessionExpiredHandler(fn: (() => void) | null): () => void {
  sessionExpiredHandler = fn;
  return () => {
    if (sessionExpiredHandler === fn) sessionExpiredHandler = null;
  };
}

// `authFlow` marks login/register/verify-otp/forgot/reset calls: there a 401
// means "wrong MPIN/OTP", not "your session died", so it must never log out.
// `noSessionExpiry` (review F1) marks /crm-bridge/* calls: the backend passes
// LeadGen's own 4xx through as-is (crmBridgeController `err.status || 500`), so
// a 401 there can arrive with a perfectly valid HIT token. PREVIOUS BEHAVIOUR
// (D10 first cut): Overview's getAnalytics 401 logged the user out on every
// open, a login -> Overview -> logout loop.
export async function handleResponse<T>(
  response: Response,
  opts?: { authFlow?: boolean; noSessionExpiry?: boolean },
): Promise<T> {
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    // Rate limiting gets its own path. Previously a 429 fell through to the
    // generic throw below, so it was indistinguishable from any other failure:
    // a call site could not tell "wait a moment" from "this is broken", and the
    // user only saw the server's bare sentence with no idea retrying would work.
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(response);
      const err = new ApiError(
        `Too many requests. Please try again ${describeWait(retryAfterSeconds)}.`,
        429,
        body,
      );
      // The limiter's body is { error: 'Too many requests, please try again later.' },
      // so the inherited `code = body.error` would be that whole human sentence.
      // Force a stable code for 429 ONLY — every other status still takes code
      // from body.error, so checks like err.code === 'INCOMPLETE_REQUIREMENTS'
      // keep working untouched.
      err.code = 'RATE_LIMITED';
      err.retryAfterSeconds = retryAfterSeconds;
      throw err;
    }

    // Only 401 (middleware/auth.js: no/expired/invalid token, user gone). 403 is
    // a role/deactivation refusal and 429 returned above; neither logs out. The
    // ApiError is still thrown so every caller keeps its existing error path.
    if (response.status === 401 && !opts?.authFlow && !opts?.noSessionExpiry) {
      try { sessionExpiredHandler?.(); } catch { /* never mask the ApiError */ }
    }

    const message =
      typeof body?.message === 'string'
        ? body.message
        : typeof body?.error === 'string'
          ? body.error
          : `Request failed (${response.status})`;
    throw new ApiError(String(message), response.status, body);
  }
  return body as T;
}

// ── Auth types ──────────────────────────────────────────────
export interface AuthUser {
  id: string;
  _id?: string;
  name: string;
  email?: string;
  // DB migration (roles): captain→builder, employee→agent, unassigned→user.
  role: 'admin' | 'builder' | 'agent' | 'user';
  companyName?: string;
  phone: string;
  isActive: boolean;
  isVerified: boolean;
  isEmployerConfirmed?: boolean;
  businessLogoUrl?: string;
}

function transformUser(backendUser: any): AuthUser {
  return { ...backendUser, id: String(backendUser?.id || backendUser?._id || '') };
}

// D3: the session check gates the splash, and a fetch on a dead network can
// hang for a long time before failing, so each request gets a hard timeout.
const SESSION_TIMEOUT_MS = 15000;
async function fetchSessionWithTimeout(url: string, headers: Record<string, string>): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), SESSION_TIMEOUT_MS) : null;
  try {
    return await fetch(url, { headers, ...(controller ? { signal: controller.signal } : {}) });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ── Auth API ────────────────────────────────────────────────
export const authApi = {
  async login(phone: string, mpin: string): Promise<{ user: AuthUser; token?: string }> {
    const response = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, mpin }),
    });
    const data = await handleResponse<{ user: AuthUser; token?: string }>(response, { authFlow: true });
    if (data.token) await tokenStorage.set(data.token);
    return { ...data, user: transformUser(data.user) };
  },

  async register(data: {
    name: string;
    phone: string;
    mpin: string;
    email?: string;
    role?: string;
    companyName?: string;
    businessAddress?: string;
    businessCity?: string;
    businessState?: string;
    businessPinCode?: string;
    businessLogoUrl?: string;
    /** Optional. An unknown code makes the server answer 400. */
    referralCode?: string;
  }): Promise<{ message: string; bypassed?: boolean; token?: string }> {
    const response = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await handleResponse<{ message: string; bypassed?: boolean; token?: string }>(response, { authFlow: true });
    if (result.token) await tokenStorage.set(result.token);
    return result;
  },

  async verifyOtp(phone: string, code: string): Promise<{ user: AuthUser; token?: string }> {
    const response = await fetch(`${API_URL}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, code }),
    });
    const data = await handleResponse<{ user: AuthUser; token?: string }>(response, { authFlow: true });
    if (data.token) await tokenStorage.set(data.token);
    return { ...data, user: transformUser(data.user) };
  },

  async forgotMpin(phone: string): Promise<{ message: string }> {
    const response = await fetch(`${API_URL}/auth/forgot-mpin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone }),
    });
    return handleResponse(response, { authFlow: true });
  },

  async resetMpin(phone: string, code: string, newMpin: string): Promise<{ message: string }> {
    const response = await fetch(`${API_URL}/auth/reset-mpin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, code, newMpin }),
    });
    return handleResponse(response, { authFlow: true });
  },

  async logout(): Promise<void> {
    try {
      await fetch(`${API_URL}/auth/logout`, {
        method: 'POST',
        headers: await authHeaders(),
      });
    } catch {
      // ignore network errors on logout
    }
    await tokenStorage.clear();
  },

  // D10 confirm step (review F1/F2): does HIT's own auth middleware reject the
  // token stored RIGHT NOW? /users/me sits behind `protect`, so only a 401 here
  // means dead. Network/timeout/5xx/429 answer false: like D3, never log out
  // when we simply could not ask. Uses fetch directly, not handleResponse, so
  // the check can never re-trigger the session-expired hook.
  async isSessionRejected(): Promise<boolean> {
    const token = await tokenStorage.get();
    if (!token) return false;
    try {
      const res = await fetchSessionWithTimeout(`${API_URL}/users/me`, await authHeaders());
      return res.status === 401;
    } catch {
      return false;
    }
  },

  // Session check — sends token, falls back to /users/me.
  // `rateLimited` means "we could not ask, try again later" — NOT "logged out".
  async getSession(): Promise<{
    authenticated: boolean;
    user: AuthUser | null;
    rateLimited?: boolean;
    retryAfterSeconds?: number;
    // D3: "could not reach the server" (network error, timeout, 5xx). NOT
    // "logged out": the token is kept and authContext retries, then shows the
    // offline screen. PREVIOUS BEHAVIOUR: these returned authenticated: false
    // and the user was sent to /login with a perfectly valid stored token.
    transient?: boolean;
  }> {
    const token = await tokenStorage.get();
    if (!token) return { authenticated: false, user: null };
    try {
      const response = await fetchSessionWithTimeout(`${API_URL}/auth/session`, await authHeaders());
      if (!response.ok) {
        // A 429 means "ask again later", not "you are logged out". The old code
        // treated ANY !response.ok as a dead session: it fired a SECOND request
        // at /users/me — extra load on an already-exhausted bucket — and then
        // returned authenticated: false, which checkAuth turned into status
        // 'unauthenticated' and _layout.tsx turned into router.replace('/login').
        // That was the forced-logout symptom of the 429 bursts. Bail out before
        // the fallback and hand the wait back to the caller.
        if (response.status === 429) {
          return {
            authenticated: false,
            user: null,
            rateLimited: true,
            retryAfterSeconds: parseRetryAfterSeconds(response),
          };
        }
        // Fallback: try /users/me
        const meRes = await fetchSessionWithTimeout(`${API_URL}/users/me`, await authHeaders());
        if (!meRes.ok) {
          // /auth/session answers an invalid/expired token with 200
          // { authenticated: false }, so only a 4xx here is a real "logged out".
          const kind = classifySessionStatus(meRes.status);
          if (kind === 'rate_limited') {
            return { authenticated: false, user: null, rateLimited: true, retryAfterSeconds: parseRetryAfterSeconds(meRes) };
          }
          if (kind === 'transient') return { authenticated: false, user: null, transient: true };
          return { authenticated: false, user: null };
        }
        const me = await meRes.json();
        return { authenticated: true, user: transformUser(me) };
      }
      const data = await response.json();
      return {
        authenticated: !!data.authenticated,
        user: data.user ? transformUser(data.user) : null,
      };
    } catch {
      // Network failure, timeout abort or an unparsable body: we never got an
      // answer, so this is transient. tokenStorage is deliberately not touched.
      return { authenticated: false, user: null, transient: true };
    }
  },
};

// ── Users / Employee ────────────────────────────────────────
export const employeeApi = {
  async submitLocation(latitude: number, longitude: number, placeName?: string | null): Promise<any> {
    const response = await fetch(`${API_URL}/employee/location`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ latitude, longitude, placeName }),
    });
    return handleResponse(response);
  },

  // POST /employee/meeting (employee.routes.js, employeeController.logMeeting).
  // Field names are the controller's destructuring, verbatim. The Field screen's
  // "Log Meeting" used to call only submitLocation, so the form text was thrown
  // away and no MeetingLog was ever written.
  async logMeeting(body: {
    withWhom: string;
    description: string;
    latitude: number;
    longitude: number;
    placeName?: string | null;
    projectName?: string;
    projectLocation?: string;
    projectPrice?: string;
  }): Promise<any> {
    const response = await fetch(`${API_URL}/employee/meeting`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(body),
    });
    return handleResponse(response);
  },
};

// A shareable/downloadable project asset (photo, video or PDF)
export interface ProjectAsset {
  type: 'image' | 'video' | 'pdf';
  url: string;
  name: string;
}

export interface ProjectLite {
  id: string;
  name: string;
  assets: ProjectAsset[];
}

// Pull a usable URL out of a media entry that may be a string or { url, key }
function mediaUrl(m: any): string | null {
  if (!m) return null;
  if (typeof m === 'string') return m;
  return m.url || null;
}

// Collect all uploaded assets for a raw backend project into a flat list
function collectProjectAssets(p: any, name: string): ProjectAsset[] {
  const media = p.media || p;
  const assets: ProjectAsset[] = [];

  const cover = mediaUrl(media.coverImage);
  if (cover) assets.push({ type: 'image', url: cover, name: `${name} - Cover` });

  const gallery = media.galleryImages || [];
  gallery.forEach((g: any, i: number) => {
    const u = mediaUrl(g);
    if (u) assets.push({ type: 'image', url: u, name: `${name} - Photo ${i + 1}` });
  });

  const layout = mediaUrl(media.layoutImage);
  if (layout) assets.push({ type: 'image', url: layout, name: `${name} - Layout` });

  const videos = media.videos || [];
  videos.forEach((v: any, i: number) => {
    const u = mediaUrl(v);
    if (u) assets.push({ type: 'video', url: u, name: `${name} - Video ${i + 1}` });
  });

  const brochure = mediaUrl(media.brochurePdf);
  if (brochure) assets.push({ type: 'pdf', url: brochure, name: `${name} - Brochure` });

  return assets;
}

// ── Shared /public/projects cache ───────────────────────────
// Five screens load this list (PropertyReels, CRM, Marketplace in two places,
// HumanLeadManager) through TWO wrappers that shape it differently. Opening the
// dashboard fired four identical requests inside 700ms, each returning the whole
// project list.
// (PropertyReels, named above and in matchCounts below, has since been deleted
// as unused dead code; the remaining screens still share this cache.)
//
// Caching the RAW response — rather than either wrapper's output — is what lets
// both shapes share one network call. Every consumer maps the raw array into its
// own objects, so handing out the same array is safe.
const PUBLIC_PROJECTS_TTL_MS = 60_000;
let publicProjectsCache: { at: number; data: any[] } | null = null;
let publicProjectsInFlight: Promise<any[]> | null = null;
// Bumped by invalidatePublicProjects(). A request started before an
// invalidation (project write, logout) must not refill the cache when it
// lands: previously it did, so the list fetched just before a save — or under
// the previous account — was served as fresh for another 60 s.
let publicProjectsGen = 0;

export async function fetchPublicProjectsRaw(force = false): Promise<any[]> {
  if (!force) {
    if (publicProjectsCache && Date.now() - publicProjectsCache.at < PUBLIC_PROJECTS_TTL_MS) {
      return publicProjectsCache.data;
    }
    // Concurrent callers (the common case: several screens mounting together)
    // await the same request instead of starting their own.
    if (publicProjectsInFlight) return publicProjectsInFlight;
  }

  if (force && publicProjectsInFlight) {
    // BUG-02: a force call used to start a second request while the previous
    // one was still running. Await it first so exactly one request is in the
    // air; its error must not fail the force call.
    try { await publicProjectsInFlight; } catch { /* older failure is not ours */ }
  }

  const gen = publicProjectsGen;
  const request = (async () => {
    const response = await fetch(`${API_URL}/public/projects`, { headers: await authHeaders() });
    const data = await handleResponse<any[]>(response);
    if (gen === publicProjectsGen) publicProjectsCache = { at: Date.now(), data };
    return data;
  })();

  publicProjectsInFlight = request;
  try {
    return await request;
  } finally {
    // Cleared even on failure, so one error doesn't wedge every later caller.
    // Only our own: a force call finishing used to null out a different,
    // still-running request, so the next caller started a duplicate fetch.
    if (publicProjectsInFlight === request) publicProjectsInFlight = null;
  }
}

export function invalidatePublicProjects() {
  publicProjectsGen++;
  publicProjectsCache = null;
  publicProjectsInFlight = null;
}

// ── Projects (for lead form project dropdown + sales journey assets) ───────────────
export const projectsApi = {
  async getAllPublic(): Promise<ProjectLite[]> {
    const data = await fetchPublicProjectsRaw();
    return data.map((p) => {
      const name = p.projectName || p.name || 'Untitled';
      return {
        id: String(p.id || p._id || ''),
        name,
        assets: collectProjectAssets(p, name),
      };
    });
  },
};

// ── CRM Bridge types ────────────────────────────────────────
export interface CrmLead {
  id: string;
  first_name: string;
  last_name?: string;
  phone_number: string;
  email?: string;
  status: 'HOT' | 'WARM' | 'COLD' | 'CREATED';
  score: number;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmAnalytics {
  total: number;
  hot: number;
  warm: number;
  cold: number;
  engagementRate: number;
  avgScore: number;
  recentActivity: Array<Pick<CrmLead, 'id' | 'first_name' | 'last_name' | 'status' | 'score' | 'updatedAt'>>;
}

export interface CrmLeadsParams {
  page?: number;
  limit?: number;
  status?: string;
  search?: string;
}

export interface CrmLeadsResponse {
  leads: CrmLead[];
  total: number;
  page: number;
  pages: number;
}

export interface CrmStatus {
  linked: boolean;
  degraded?: boolean;
}

// ── CRM Bridge API ──────────────────────────────────────────
export const crmBridgeApi = {
  async getStatus(): Promise<CrmStatus> {
    const response = await fetch(`${API_URL}/crm-bridge/status`, { headers: await authHeaders() });
    return handleResponse<CrmStatus>(response, { noSessionExpiry: true });
  },

  async autoLink(): Promise<{ linked: boolean }> {
    const response = await fetch(`${API_URL}/crm-bridge/auto-link`, {
      method: 'POST',
      headers: await authHeaders(),
    });
    return handleResponse(response, { noSessionExpiry: true });
  },

  async getAnalytics(): Promise<CrmAnalytics> {
    const response = await fetch(`${API_URL}/crm-bridge/analytics`, { headers: await authHeaders() });
    return handleResponse<CrmAnalytics>(response, { noSessionExpiry: true });
  },

  async getLeads(params?: CrmLeadsParams): Promise<CrmLeadsResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const response = await fetch(`${API_URL}/crm-bridge/leads${qs}`, { headers: await authHeaders() });
    return handleResponse<CrmLeadsResponse>(response, { noSessionExpiry: true });
  },

  async getLeadById(leadId: string): Promise<CrmLead> {
    const response = await fetch(`${API_URL}/crm-bridge/leads/${encodeURIComponent(leadId)}`, {
      headers: await authHeaders(),
    });
    return handleResponse<CrmLead>(response, { noSessionExpiry: true });
  },

  async getJourney(leadId: string): Promise<any> {
    const response = await fetch(`${API_URL}/crm-bridge/journey/${encodeURIComponent(leadId)}`, {
      headers: await authHeaders(),
    });
    return handleResponse<any>(response, { noSessionExpiry: true });
  },

  async advanceStage(leadId: string, data: { stage: string; notes?: string }): Promise<any> {
    const response = await fetch(`${API_URL}/crm-bridge/journey/${encodeURIComponent(leadId)}/advance`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(data),
    });
    return handleResponse<any>(response, { noSessionExpiry: true });
  },
};

// ── Referrals ("Learn to Get Leads Faster" course unlock) ────────────
export interface ReferralEntry {
  id: string;
  name: string;
  phone: string;   // masked
  role: string;
  joined: boolean;
  joinedAt: string;
}

export interface ReferralInfo {
  referralCode: string;
  referralLink: string;
  goal: number;
  count: number;
  remaining: number;
  courseUnlocked: boolean;
  referrals: ReferralEntry[];
}

export const referralsApi = {
  async getMine(): Promise<ReferralInfo> {
    const response = await fetch(`${API_URL}/referrals/me`, { headers: await authHeaders() });
    return handleResponse<ReferralInfo>(response);
  },
};

// ── Human Lead Manager (team-scoped leads with ownership/assignment) ──────────
export interface LeadPerson {
  id: string;
  name: string;
  role: string;
}

/**
 * The CRM pipeline stages, mirroring HumanLead.STAGES on the backend.
 * Typed as a union rather than `string` so a stage typo is a compile error
 * instead of a silently failing request.
 */
export type LeadStage =
  | 'New Lead'
  | 'Contacted'
  | 'Qualified'
  | 'Site Visit Scheduled'
  | 'Site Visit Done'
  | 'Negotiation'
  | 'Booking'
  | 'Won'
  | 'Lost';

/** The stage at which a lead becomes eligible for property matching. */
export const QUALIFIED_STAGE: LeadStage = 'Qualified';

/**
 * Structured requirements used for real property matching.
 *
 * UNITS MATTER — these mirror the backend exactly:
 *   budget / budgetMax : LAKHS            (₹50,00,000 → 50)
 *   rentBudgetMonthly  : RUPEES PER MONTH (rent leads only)
 *   area               : SQFT (always, normalised server-side)
 *   areaInput          : the number the agent actually typed, in `areaUnit`
 *
 * The client may send a loose value (e.g. budget as "50-60L"); the server
 * normalises and is the source of truth for what gets stored.
 */
export interface LeadRequirements {
  transactionType?: 'buy' | 'rent';
  bhkType?: string | null;
  propertyType?: string | null;
  budget?: number | null;
  budgetMax?: number | null;
  rentBudgetMonthly?: number | null;
  area?: number | null;
  areaUnit?: 'sqft' | 'acres' | null;
  areaInput?: number | null;
  locationRaw?: string | null;
  city?: string | null;
  locationCanonical?: string | null;
  possessionNeeded?: 'immediate' | '6months' | '1year' | '2year' | 'ready' | 'under_construction' | null;
  loanRequired?: boolean;
}

/** What the client may send when writing requirements (accepts loose input). */
export interface LeadRequirementsInput
  extends Omit<LeadRequirements, 'budget' | 'budgetMax' | 'rentBudgetMonthly' | 'area'> {
  budget?: number | string | null;
  budgetMax?: number | string | null;
  rentBudgetMonthly?: number | string | null;
  area?: number | string | null;
}

/** Why matching did not run for a lead. */
export type MatchingSkippedReason = 'rent_not_supported' | 'incomplete_requirements';

/**
 * A real property matched to a lead. Every field comes from the Projects
 * collection — there is no mock data on this path.
 */
export interface MatchedProperty {
  /** LeadPropertyMatch row id — needed to dismiss this specific match. */
  matchId?: string;
  /** Stable Project id — the Lead → Property relationship. */
  projectId: string;
  projectName: string;
  slug: string;
  city: string;
  location: string;
  propertyType: string;
  projectStatus: string;

  startingPrice: number;
  bankLoanAvailable: boolean;
  bhkOptions: string[];
  carpetAreaRange: string;
  plotSizeRange: string;

  coverImageUrl: string;

  reraApproved: boolean;
  reraNumber: string;

  builderName: string;
  builderCompany: string;
  isVerifiedBuilder: boolean;
  builderRating: number;

  score: number;
  confidence?: number;
  matchedOn: string[];
  matchQuality?: 'exact' | 'close' | 'nearest';
  matchSource?: 'qualification' | 'project_published' | 'manual_rematch';
  firstMatchedAt?: string;
  lastScoredAt?: string;
  dismissed?: boolean;
}

/** Outcome of a match run, returned alongside a qualification or rematch. */
export interface MatchingRunResult {
  ran: boolean;
  skippedReason: MatchingSkippedReason | null;
  missing: string[];
  matches: MatchedProperty[];
  newCount: number;
  total: number;
  error: string | null;
}

/** Response of GET /human-leads/:id/matches */
export interface LeadMatchesResponse {
  matches: MatchedProperty[];
  total: number;
  qualified: boolean;
  matchingEnabled: boolean;
  matchingSkippedReason: MatchingSkippedReason | null;
  lastMatchRunAt: string | null;
  requirementsComplete: boolean;
  requirementsMissing: string[];
}

export interface HumanLead {
  id: string;
  name: string;
  phone: string;
  altPhone?: string;
  email?: string;
  /** Legacy free-text fields — display only. `requirements` is authoritative. */
  budget?: string;
  homeType?: string;
  buyingType?: string;
  location?: string;
  project: string;
  source: string;
  leadType: 'inbound' | 'outbound';
  stage: LeadStage;
  siteVisitDate?: string;
  siteVisitTime?: string;
  date: string;
  createdBy: LeadPerson | null;
  owningCaptain: LeadPerson | null;
  assignedAgent: LeadPerson | null;

  // ── Property matching ──
  requirements: LeadRequirements;
  /** False when the lead cannot be qualified yet. */
  requirementsComplete: boolean;
  /** Which requirement fields still need filling in. */
  requirementsMissing: string[];
  /** Requirement values inferred from the legacy free-text fields. */
  requirementsDerivedFrom: string[];
  qualifiedAt: string | null;
  matchingEnabled: boolean;
  matchingSkippedReason: MatchingSkippedReason | null;
  lastMatchRunAt: string | null;
  matchCount: number;
  bestMatchScore: number;
}

export interface CreateHumanLeadInput {
  name: string;
  phone: string;
  altPhone?: string;
  email?: string;
  budget?: string;
  homeType?: string;
  buyingType?: string;
  location?: string;
  projectName?: string;
  source?: string;
  leadType?: 'inbound' | 'outbound';
  stage?: LeadStage;
  assignedAgent?: string | null;
  requirements?: LeadRequirementsInput;
}

export const humanLeadsApi = {
  async list(params?: { stage?: string; search?: string }): Promise<HumanLead[]> {
    const query = new URLSearchParams();
    if (params?.stage) query.set('stage', params.stage);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const response = await fetch(`${API_URL}/human-leads${qs}`, { headers: await authHeaders() });
    const data = await handleResponse<{ leads: HumanLead[] }>(response);
    return data.leads;
  },

  async create(input: CreateHumanLeadInput): Promise<HumanLead> {
    const response = await fetch(`${API_URL}/human-leads`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await handleResponse<{ lead: HumanLead }>(response);
    return data.lead;
  },

  /**
   * Move a lead to a new stage.
   *
   * Moving to 'Qualified' runs real property matching server-side, so the
   * response carries a `matching` block with the matched properties. It returns
   * the full response (not just the lead) because those matches are currently
   * the only way an agent learns a match was found.
   *
   * Throws with `INCOMPLETE_REQUIREMENTS` if the lead cannot be qualified yet.
   */
  async updateStage(id: string, stage: LeadStage): Promise<{ lead: HumanLead; matching: MatchingRunResult | null }> {
    const response = await fetch(`${API_URL}/human-leads/${id}/stage`, {
      method: 'PUT',
      headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage }),
    });
    const data = await handleResponse<{ lead: HumanLead; matching: MatchingRunResult | null }>(response);
    return { lead: data.lead, matching: data.matching ?? null };
  },

  async update(
    id: string,
    patch: Partial<CreateHumanLeadInput & { siteVisitDate: string; siteVisitTime: string }>,
  ): Promise<{ lead: HumanLead; rematchRecommended: boolean }> {
    const response = await fetch(`${API_URL}/human-leads/${id}`, {
      method: 'PUT',
      headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await handleResponse<{ lead: HumanLead; rematchRecommended?: boolean }>(response);
    return { lead: data.lead, rematchRecommended: !!data.rematchRecommended };
  },

  async assign(id: string, agentId: string | null): Promise<HumanLead> {
    const response = await fetch(`${API_URL}/human-leads/${id}/assign`, {
      method: 'PUT',
      headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId }),
    });
    const data = await handleResponse<{ lead: HumanLead }>(response);
    return data.lead;
  },

  async teamAgents(): Promise<LeadPerson[]> {
    const response = await fetch(`${API_URL}/human-leads/team-agents`, { headers: await authHeaders() });
    const data = await handleResponse<{ agents: LeadPerson[] }>(response);
    return data.agents;
  },

  // ── Property matching ──────────────────────────────────────────────────────

  /**
   * Real matched properties for a lead, strongest first.
   * Also returns the context needed to explain an empty list (not qualified /
   * rent / missing requirement fields / genuinely nothing available yet).
   */
  async getMatches(id: string, opts?: { includeDismissed?: boolean }): Promise<LeadMatchesResponse> {
    const qs = opts?.includeDismissed ? '?includeDismissed=true' : '';
    const response = await fetch(`${API_URL}/human-leads/${id}/matches${qs}`, {
      headers: await authHeaders(),
    });
    return handleResponse<LeadMatchesResponse>(response);
  },

  /**
   * Re-run matching for an already-qualified lead, e.g. after editing its
   * requirements. Safe to call repeatedly — the server de-duplicates matches.
   */
  async rematch(id: string): Promise<{ lead: HumanLead; matching: MatchingRunResult | null }> {
    const response = await fetch(`${API_URL}/human-leads/${id}/rematch`, {
      method: 'POST',
      headers: await authHeaders(),
    });
    const data = await handleResponse<{ lead: HumanLead; matching: MatchingRunResult | null }>(response);
    return { lead: data.lead, matching: data.matching ?? null };
  },

  /** Hide a match the agent judged irrelevant. */
  async dismissMatch(id: string, matchId: string): Promise<{ matchCount: number; bestMatchScore: number }> {
    const response = await fetch(`${API_URL}/human-leads/${id}/matches/${matchId}/dismiss`, {
      method: 'PUT',
      headers: await authHeaders(),
    });
    return handleResponse<{ matchCount: number; bestMatchScore: number }>(response);
  },
};

// ── Site visits ─────────────────────────────────────────────
// A lead owns the SCHEDULE (siteVisitDate / siteVisitTime, set through
// humanLeadsApi.update above); a SiteVisit owns the EXECUTION — arrival,
// completion, the two coordinate pairs and the dwell. They are separate
// collections server-side for that reason, so the two clients sit side by side
// here rather than one wrapping the other.

/** Where a fix was taken. `accuracy` is whatever the OS reported, in metres. */
export interface SiteVisitCoords {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

/**
 * One field check-in. This is the server's flattened shape, ids as strings.
 *
 * `distanceMeters` / `dwellSeconds` are `number | null` and never undefined,
 * because the server normalises them — null means "not measured", which the UI
 * must be able to tell apart from zero.
 *
 * scheduledFor / scheduledTime are STRINGS copied off the lead, not Dates: the
 * lead stores them as free text the agent typed.
 */
export interface SiteVisit {
  id: string;
  lead: string;
  leadName: string;
  project: string;
  projectName: string;
  scheduledFor?: string;
  scheduledTime?: string;
  status: 'scheduled' | 'arrived' | 'completed' | 'cancelled';
  performedBy: string;
  arrivedAt?: string;
  completedAt?: string;
  arrivalCoords: SiteVisitCoords | null;
  completionCoords: SiteVisitCoords | null;
  distanceMeters: number | null;
  dwellSeconds: number | null;
  createdAt: string;
  updatedAt: string;
}

// A member books a visit to a property for themselves; a Picker then accepts it. The server posts the
// cards into the builder group and the property group and sends the notifications (HIT_Backend
// services/SiteVisitRequestService.js). The cards arrive over the socket like any group message.
export interface SiteVisitRequestResult {
  request: { _id: string; status: 'pending' | 'accepted'; acceptedByName?: string };
  duplicate?: boolean;
  projectGroupPosted?: boolean;
}

export const siteVisitRequestsApi = {
  async create(input: { projectId: string; date: string; time: string }): Promise<SiteVisitRequestResult> {
    const r = await fetch(`${API_URL}/site-visit-requests`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(input),
    });
    return handleResponse<SiteVisitRequestResult>(r);
  },
  async accept(requestId: string): Promise<{ request: { _id: string; status: 'accepted'; acceptedByName?: string } }> {
    const r = await fetch(`${API_URL}/site-visit-requests/${encodeURIComponent(requestId)}/accept`, {
      method: 'POST',
      headers: await authHeaders(),
    });
    return handleResponse(r);
  },
};

export const siteVisitsApi = {
  /**
   * Start (or resume) a visit. `created` is false when a non-terminal visit for
   * the same (lead, performer) already existed — the server resumes it instead
   * of duplicating, and `target` is then absent, so the caller must already hold
   * the project coordinates.
   *
   * The server refuses to create a visit for a project with no latitude /
   * longitude, so a 400 here is the honest "this project is not trackable"
   * answer rather than a watcher that can never fire.
   */
  async create(input: { leadId: string; projectId?: string }): Promise<{ visit: SiteVisit; created: boolean; target?: { latitude: number; longitude: number }; groupCard?: { posted?: boolean; reason?: string | null } }> {
    const response = await fetch(`${API_URL}/site-visits`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(input),
    });
    const data = await handleResponse<{ visit: SiteVisit; created?: boolean; target?: { latitude: number; longitude: number }; groupCard?: { posted?: boolean; reason?: string | null } }>(response);
    // groupCard is absent on a server without the scheduled-card change; the caller
    // then treats it as "nothing to report" (see scheduleOutcomeNotice).
    return { visit: data.visit, created: data.created === true, target: data.target, groupCard: data.groupCard };
  },

  async list(params?: { leadId?: string; status?: SiteVisit['status'] }): Promise<SiteVisit[]> {
    const query = new URLSearchParams();
    if (params?.leadId) query.set('leadId', params.leadId);
    if (params?.status) query.set('status', params.status);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const response = await fetch(`${API_URL}/site-visits${qs}`, { headers: await authHeaders() });
    const data = await handleResponse<{ visits: SiteVisit[] }>(response);
    return data.visits || [];
  },

  /**
   * Record arrival. Idempotent server-side: calling it on a visit that is
   * already arrived or completed returns the stored document with
   * `posted: false` and creates no second group card. `posted` says whether a
   * site_visit card went into the project room — it is false, legitimately,
   * when the performer is not a member of that room.
   */
  async arrive(id: string, body: { latitude: number; longitude: number; accuracy?: number; distanceMeters?: number }): Promise<{ visit: SiteVisit; posted: boolean }> {
    const response = await fetch(`${API_URL}/site-visits/${encodeURIComponent(id)}/arrive`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(body),
    });
    const data = await handleResponse<{ visit: SiteVisit; posted?: boolean }>(response);
    return { visit: data.visit, posted: data.posted === true };
  },

  /**
   * Complete the visit. Also idempotent. `leadStage` is the lead's stage AFTER
   * the server's one-way advance rule ran: it only moves 'Site Visit Scheduled'
   * to 'Site Visit Done' and never drags a lead backwards from Negotiation or
   * later, so the caller should trust this value over its own optimism.
   */
  async complete(id: string, body: { latitude?: number; longitude?: number; dwellSeconds?: number }): Promise<{ visit: SiteVisit; posted: boolean; leadStage: string | null }> {
    const response = await fetch(`${API_URL}/site-visits/${encodeURIComponent(id)}/complete`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(body),
    });
    const data = await handleResponse<{ visit: SiteVisit; posted?: boolean; leadStage?: string | null }>(response);
    return { visit: data.visit, posted: data.posted === true, leadStage: data.leadStage ?? null };
  },

  /** Abandon a visit. Posts no group card. */
  async cancel(id: string): Promise<SiteVisit> {
    const response = await fetch(`${API_URL}/site-visits/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: await authHeaders(),
    });
    const data = await handleResponse<{ visit: SiteVisit }>(response);
    return data.visit;
  },
};

// ── Users / Profile ─────────────────────────────────────────
export interface UpdateProfileInput {
  name?: string;
  email?: string;
  companyName?: string;
  businessLogoUrl?: string;
}

export const usersApi = {
  // Current user (protected). Returns the full user object.
  async getMe(): Promise<AuthUser> {
    const response = await fetch(`${API_URL}/users/me`, { headers: await authHeaders() });
    const data = await handleResponse<any>(response);
    // Backend may return { user } or the user directly.
    return transformUser(data?.user ?? data);
  },

  async updateProfile(patch: UpdateProfileInput): Promise<AuthUser> {
    const response = await fetch(`${API_URL}/users/profile`, {
      method: 'PATCH',
      headers: await authHeaders(),
      body: JSON.stringify(patch),
    });
    const data = await handleResponse<any>(response);
    return transformUser(data?.user ?? data);
  },
};

// ── Visiting card ───────────────────────────────────────────
// HIT_Backend controllers/cardController.js (be5a995). The public page lives
// at homeintown.in/card/<code> and only shows once `published` is true.
export type CardTemplate = 'classic' | 'dark' | 'minimal';

export interface VisitingCardData {
  code: string | null;
  published: boolean;
  template: CardTemplate;
  name: string;
  phone: string;
  email: string | null;
  companyName: string | null;
  designation: string | null;
  website: string | null;
  reraAgentNo: string | null;
  social: { instagram: string | null; facebook: string | null; youtube: string | null };
  photoUrl: string | null;
  logoUrl: string | null;
  address: { line: string | null; city: string | null; state: string | null; pinCode: string | null };
  verified: boolean;
  role: string;
}

/**
 * The card snapshot carried by a 'visiting_card' group message (HIT_Backend
 * GroupCardMessageService, feat/group-card-message). Same whitelist as the
 * public card plus `published`; no `role`. Null strings may come back as null
 * or be absent, so every field is optional here and read through
 * cardDataFromSnapshot().
 */
export interface GroupVisitingCard {
  code?: string | null;
  template?: CardTemplate | string;
  name?: string | null;
  designation?: string | null;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  reraAgentNo?: string | null;
  social?: Partial<Record<'instagram' | 'facebook' | 'youtube', string | null>> | null;
  photoUrl?: string | null;
  logoUrl?: string | null;
  address?: Partial<Record<'line' | 'city' | 'state' | 'pinCode', string | null>> | null;
  verified?: boolean;
  published?: boolean;
}

/** Only the keys present are changed; empty string or null clears a field. */
export interface VisitingCardPatch {
  designation?: string | null;
  companyName?: string | null;
  reraAgentNo?: string | null;
  website?: string | null;
  social?: Partial<Record<'instagram' | 'facebook' | 'youtube', string | null>>;
  address?: Partial<Record<'line' | 'city' | 'state' | 'pinCode', string | null>>;
  template?: CardTemplate;
  published?: boolean;
}

export const cardApi = {
  // First call creates the card code server-side.
  async getMine(): Promise<VisitingCardData> {
    const r = await fetch(`${API_URL}/users/me/card`, { headers: await authHeaders() });
    const data = await handleResponse<any>(r);
    return data?.card;
  },

  async update(patch: VisitingCardPatch): Promise<VisitingCardData> {
    const r = await fetch(`${API_URL}/users/me/card`, {
      method: 'PATCH',
      headers: await authHeaders(),
      body: JSON.stringify(patch),
    });
    const data = await handleResponse<any>(r);
    return data?.card;
  },
};

// ── Quotations ──────────────────────────────────────────────
// HIT_Backend controllers/quotationController.js (be5a995). The totals are
// always the server's; src/lib/quotationCalc.ts is only the live preview.
export type QuotationRequiredKey = 'ratePerSqFt' | 'carpetSqFt' | 'gstPercent' | 'stampDutyPercent' | 'registrationCharge';
export type QuotationOptionalKey =
  | 'floorRise' | 'plcPerSqFt' | 'parkingCharge' | 'clubCharge' | 'maintenance'
  | 'otherCharges' | 'paymentPlan' | 'termsText' | 'bankDetails';

export interface QuotationSettings {
  ratePerSqFt: number | null;
  gstPercent: number | null;
  stampDutyPercent: number | null;
  registrationCharge: number | null;
  floorRise?: { perSqFt: number | null; fromFloor: number | null } | null;
  plcPerSqFt?: number | null;
  parkingCharge?: number | null;
  clubCharge?: number | null;
  maintenance?: { perSqFt: number | null; months: number | null } | null;
  otherCharges: { label: string; amount: number }[];
  carpetAreaByBhk: { bhk: string; sqft: number }[];
  defaultPaymentPlan: string | null;
  validityDays: number;
  termsText?: string | null;
  bankDetails?: string | null;
  updatedAt?: string;
}

/** A null value CLEARS the project's value (backend mergeSettings deletes on null). */
export type QuotationSettingsPatch = Partial<Omit<QuotationSettings, 'otherCharges' | 'carpetAreaByBhk' | 'validityDays'>> & {
  otherCharges?: { label: string; amount: number }[];
  carpetAreaByBhk?: { bhk: string; sqft: number }[];
  unitCarpetAreas?: { label: string; sqft: number }[];
  validityDays?: number | null;
};

export interface QuotationFlat {
  id: string;
  label: string;
  tower: string | null;
  floor: number | null;
  bhk: string | null;
  status: UnitStatus;
}

export interface QuotationReadiness {
  project: {
    id: string;
    projectName: string;
    city: string | null;
    location: string | null;
    reraNumber: string | null;
    status: string;
    bhkOptions: string[];
  };
  unit: QuotationFlat | null;
  flats: QuotationFlat[];
  settings: QuotationSettings;
  carpet: { sqft: number | null; source: 'unit' | 'bhk' | null };
  missing: { required: QuotationRequiredKey[]; optional: QuotationOptionalKey[] };
  canEditSettings: boolean;
}

export interface QuotationLine {
  key: string;
  label: string;
  amount: number;
}

export interface QuotationTotals {
  gross: number;
  discount: number;
  agreementValue: number;
  gst: number;
  stampDuty: number;
  registration: number;
  maintenance: number;
  grandTotal: number;
}

export type QuotationStatus = 'sent' | 'accepted' | 'rejected' | 'cancelled';
/** `expired` is derived server-side: a `sent` quotation past validUntil. */
export type QuotationEffectiveStatus = QuotationStatus | 'expired';
export type QuotationStatusFilter = QuotationEffectiveStatus;

export interface Quotation {
  id: string;
  number: string;
  project: string;
  createdBy: string;
  projectSnapshot: { projectName?: string; city?: string; location?: string; reraNumber?: string; builderName?: string | null };
  unit: { unitId: string | null; label: string | null; tower: string | null; floor: number | null; bhk: string | null };
  buyer: { name: string | null; phone: string | null };
  sender: { name: string; phone: string; email: string | null; companyName: string | null; designation: string | null; logoUrl: string | null };
  inputs: { carpetSqFt: number; carpetSource: 'input' | 'unit' | 'bhk' | null; ratePerSqFt: number; applyPlc: boolean; discount: number | null };
  lines: QuotationLine[];
  taxes: QuotationLine[];
  totals: QuotationTotals;
  notes: string[];
  paymentPlan: string | null;
  remarks: string | null;
  termsText: string | null;
  bankDetails: string | null;
  validUntil: string;
  status: QuotationStatus;
  effectiveStatus: QuotationEffectiveStatus;
  createdAt: string;
}

export interface QuotationListItem {
  id: string;
  number: string;
  project: string;
  projectSnapshot: Quotation['projectSnapshot'];
  unit: Quotation['unit'];
  buyer: Quotation['buyer'];
  totals: { grandTotal: number };
  status: QuotationStatus;
  effectiveStatus: QuotationEffectiveStatus;
  validUntil: string;
  createdAt: string;
}

export interface CreateQuotationInput {
  projectId: string;
  unitId?: string;
  bhk?: string;
  unitLabel?: string;
  floor?: number;
  carpetSqFt?: number;
  applyPlc?: boolean;
  /** Omit (or null) for no discount: the server then adds no discount line. */
  discount?: number | null;
  buyer: { name?: string; phone?: string };
  paymentPlan?: string;
  remarks?: string;
  overrides?: QuotationSettingsPatch;
  saveToProject?: boolean;
}

// The server sends `id` (toQuotationView) but the raw `_id` and `project` as an
// ObjectId string; normalise once here so screens only ever read `id`.
export function toQuotation(raw: any): Quotation {
  return {
    ...raw,
    id: String(raw?.id || raw?._id || ''),
    project: String(raw?.project?._id || raw?.project || ''),
    createdBy: String(raw?.createdBy?._id || raw?.createdBy || ''),
    effectiveStatus: raw?.effectiveStatus || raw?.status,
  };
}

export function toQuotationListItem(raw: any): QuotationListItem {
  return {
    id: String(raw?.id || raw?._id || ''),
    number: raw?.number || '',
    project: String(raw?.project?._id || raw?.project || ''),
    projectSnapshot: raw?.projectSnapshot || {},
    unit: raw?.unit || { unitId: null, label: null, tower: null, floor: null, bhk: null },
    buyer: raw?.buyer || { name: null, phone: null },
    totals: { grandTotal: Number(raw?.totals?.grandTotal ?? 0) },
    status: raw?.status,
    effectiveStatus: raw?.effectiveStatus || raw?.status,
    validUntil: raw?.validUntil,
    createdAt: raw?.createdAt,
  };
}

export const quotationsApi = {
  async readiness(projectId: string, q?: { unitId?: string; bhk?: string }): Promise<QuotationReadiness> {
    const query = new URLSearchParams();
    if (q?.unitId) query.set('unitId', q.unitId);
    if (q?.bhk) query.set('bhk', q.bhk);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(projectId)}/quotation-readiness${qs}`, {
      headers: await authHeaders(),
    });
    return handleResponse<QuotationReadiness>(r);
  },

  // Typed for completeness; the wizard saves through create({ saveToProject })
  // so one tap is one request (no half-saved state).
  async updateSettings(
    projectId: string,
    patch: QuotationSettingsPatch,
  ): Promise<{ settings: QuotationSettings; unitCarpetAreas: { label: string; sqft: number }[] }> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(projectId)}/quotation-settings`, {
      method: 'PUT',
      headers: await authHeaders(),
      body: JSON.stringify(patch),
    });
    return handleResponse<any>(r);
  },

  // A 429 here is a business rule ("already asked within the hour"), not the
  // rate limiter: handleResponse still rewrites the message, so the screen must
  // check err.status === 429 and show its own copy.
  async requestSettings(projectId: string, missing: string[]): Promise<{ sent: boolean; notified: number }> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(projectId)}/quotation-settings/request`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ missing }),
    });
    return handleResponse<any>(r);
  },

  // 422 → ApiError with .data.missing (RequiredKey[]) for the wizard to ask.
  async create(input: CreateQuotationInput): Promise<Quotation> {
    const r = await fetch(`${API_URL}/quotations`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(input),
    });
    const data = await handleResponse<any>(r);
    return toQuotation(data?.quotation);
  },

  async list(p?: { status?: QuotationStatusFilter; page?: number }): Promise<{ quotations: QuotationListItem[]; page: number; hasMore: boolean }> {
    const query = new URLSearchParams();
    if (p?.status) query.set('status', p.status);
    if (p?.page) query.set('page', String(p.page));
    const qs = query.toString() ? `?${query.toString()}` : '';
    const r = await fetch(`${API_URL}/quotations${qs}`, { headers: await authHeaders() });
    const data = await handleResponse<any>(r);
    const rows: any[] = Array.isArray(data?.quotations) ? data.quotations : [];
    return {
      quotations: rows.filter((q) => q && typeof q === 'object').map(toQuotationListItem),
      page: Number(data?.page ?? p?.page ?? 1),
      hasMore: !!data?.hasMore,
    };
  },

  async get(id: string): Promise<Quotation> {
    const r = await fetch(`${API_URL}/quotations/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    const data = await handleResponse<any>(r);
    return toQuotation(data?.quotation);
  },

  async updateStatus(id: string, status: QuotationStatus): Promise<Quotation> {
    const r = await fetch(`${API_URL}/quotations/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: await authHeaders(),
      body: JSON.stringify({ status }),
    });
    const data = await handleResponse<any>(r);
    return toQuotation(data?.quotation);
  },
};

// ── Notifications ───────────────────────────────────────────
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  reference?: { model?: string; id?: string } | null;
  // Plot-booking notifications carry the deep-link ids here. Previously 'data'
  // was dropped by transformNotification, so a tap could not open the plot.
  data?: {
    projectId?: string; slug?: string; plotId?: string; plotNumber?: string;
    bookingId?: string; layoutId?: string; reason?: string;
  } | null;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
  page?: number;
  pages?: number;
  total?: number;
}

function transformNotification(n: any): AppNotification {
  return {
    id: String(n?.id || n?._id || ''),
    type: n?.type || 'system',
    title: n?.title || '',
    message: n?.message || '',
    read: !!n?.read,
    createdAt: n?.createdAt || n?.updatedAt || new Date().toISOString(),
    reference: n?.reference ?? null,
    data: n?.data && typeof n.data === 'object' ? n.data : null,
  };
}

export const notificationsApi = {
  async list(params?: { page?: number; limit?: number }): Promise<NotificationsResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString() ? `?${query.toString()}` : '';
    const response = await fetch(`${API_URL}/notifications${qs}`, { headers: await authHeaders() });
    const data = await handleResponse<any>(response);
    const rawList: any[] = data?.notifications ?? data?.items ?? (Array.isArray(data) ? data : []);
    return {
      notifications: rawList.map(transformNotification),
      unreadCount: Number(data?.unreadCount ?? 0),
      page: data?.page,
      pages: data?.pages,
      total: data?.total,
    };
  },

  async markRead(id: string): Promise<void> {
    const response = await fetch(`${API_URL}/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PUT',
      headers: await authHeaders(),
    });
    await handleResponse(response);
  },

  async markAllRead(): Promise<void> {
    const response = await fetch(`${API_URL}/notifications/read-all`, {
      method: 'PUT',
      headers: await authHeaders(),
    });
    await handleResponse(response);
  },
};


// ── Analytics ────────────────────────────────────────────────
export interface ProjectAnalyticsOverview {
  projectId: string;
  projectName: string;
  city?: string;
  totalVisits: number;
  uniqueLeads: number;
  totalTimeSpent: number;
  totalCalls: number;
  totalWhatsApp: number;
  totalForms: number;
}

// GET /analytics/projects/:id body (AnalyticsService.getProjectStats): raw
// CtaClick and Visit documents, no projectId/projectName.
// PREVIOUS TYPE (ProjectAnalyticsDetail) declared ctaClicks as {type,count} and
// recentVisits as {date,visits,leads}, which the backend never sends, so any
// reader of it would have got zeros, the same defect 56ee570 fixed for the overview.
export interface ProjectAnalyticsRaw {
  totalVisits: number;
  uniqueLeads: number;
  totalTimeSpent: number;
  ctaClicks: Array<{ _id?: string; ctaType?: string }>;
  recentVisits: Array<{ _id?: string; timestamp?: string; duration?: number }>;
}

// GET /analytics/overview rows come from HIT_Backend AnalyticsService
// (`{ id, name, totalVisits, uniqueLeads, totalTimeSpent, ctaClicks, calls,
// whatsapp, forms }`), the same keys the website's analytics page reads.
// PREVIOUS BEHAVIOUR: the raw body was cast straight to this interface, whose
// projectId / projectName / totalCalls / totalWhatsApp keys the backend never
// sent, so every bar label was "?", every "All Projects" row was nameless,
// Calls / WA always summed to 0 and every row shared key `undefined`. Map the
// backend keys here, still accepting the interface's own names as a fallback.
export function toAnalyticsOverviewRows(data: unknown): ProjectAnalyticsOverview[] {
  if (!Array.isArray(data)) return [];
  const num = (...v: unknown[]) => { for (const x of v) if (typeof x === 'number') return x; return 0; };
  return data
    .filter((p) => p && typeof p === 'object')
    .map((p: any) => ({
      projectId: String(p.id ?? p.projectId ?? p._id ?? ''),
      projectName: p.name || p.projectName || '',
      city: p.city,
      totalVisits: num(p.totalVisits),
      uniqueLeads: num(p.uniqueLeads),
      totalTimeSpent: num(p.totalTimeSpent),
      totalCalls: num(p.calls, p.totalCalls),
      totalWhatsApp: num(p.whatsapp, p.totalWhatsApp),
      totalForms: num(p.forms, p.totalForms),
    }));
}

export const analyticsApi = {
  async overview(): Promise<ProjectAnalyticsOverview[]> {
    const r = await fetch(`${API_URL}/analytics/overview`, { headers: await authHeaders() });
    return toAnalyticsOverviewRows(await handleResponse<unknown>(r));
  },
  async globalOverview(): Promise<any> {
    const r = await fetch(`${API_URL}/analytics/global-overview`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
  async projectDetail(projectId: string): Promise<ProjectAnalyticsRaw> {
    const r = await fetch(`${API_URL}/analytics/projects/${encodeURIComponent(projectId)}`, { headers: await authHeaders() });
    return handleResponse<ProjectAnalyticsRaw>(r);
  },
  async ownerAnalytics(): Promise<any> {
    const r = await fetch(`${API_URL}/analytics/owner`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
};

// ── Projects (full CRUD) ────────────────────────────────────
export interface Project {
  id: string;
  name: string;
  type: string;
  city: string;
  location: string;
  startingPrice: number;
  pricePerSqFt?: number;
  totalPriceRange?: string;
  paymentPlan?: string;
  gstPercentage?: number;
  stampDutyPercentage?: number;
  registrationCharges?: number;
  maintenanceCharges?: string;
  otherCharges?: string;
  bhkOptions: string[];
  carpetAreaRange?: string;
  floorRange?: string;
  plotSizeRange?: string;
  facingOptions?: string[];
  latitude?: number;
  longitude?: number;
  googleMapLink?: string;
  landmarks?: Array<{ name?: string; type?: string; address?: string }>;
  reraApproved: boolean;
  reraNumber?: string;
  projectStatus: string;
  category?: string;
  propertyType?: string;
  /** Plot / land facts. Absent on every project created before project categories. */
  plotDetails?: PlotDetails | null;
  bankLoanAvailable: boolean;
  gatedCommunity: boolean;
  isPublished: boolean;
  slug?: string;
  coverImage?: { url: string } | string | null;
  galleryImages?: any[];
  videos?: any[];
  layoutImage?: { url: string } | string | null;
  brochureUrl?: any;
  amenities?: string[];
  cta?: { buttonText?: string; whatsappNumber?: string; callNumber?: string };
  owner?: { id: string; name: string; role: string; companyName?: string };
  assignedAgent?: { id: string; name: string; role: string } | null;
  // Co-captain ids. Needed by canEditUnits (src/lib/units.ts) to mirror the
  // server's authorizeProjectAccess rule; previously dropped by transformProject.
  coCaptains?: string[];
  // The SAME co-captains, with the identity fields the server already sends.
  // WHY a parallel field instead of widening coCaptains: getAll/getById in
  // HIT_Backend/repositories/ProjectRepository.js populate coCaptains with
  // 'name role companyName phone', so the names are on the wire — but
  // transformProject was collapsing every entry to an id string and throwing the
  // rest away, which left the UI with nothing but ObjectIds to show. coCaptains
  // keeps its string[] shape because canEditUnits (src/lib/units.ts) and
  // GroupChatEmbedded.tsx:3315 compare ids against it.
  coCaptainDetails?: { id: string; name: string; role?: string; companyName?: string }[];
  // Flat unit inventory (server-generated; see HIT_Backend UnitInventoryService).
  units?: ProjectUnit[];
  createdAt?: string;
}

export type UnitStatus = 'available' | 'booked' | 'sold' | 'on-hold';

export interface ProjectUnit {
  _id: string;
  // Flat coordinates. Kept non-optional because transformUnit still always
  // produces them — a plot unit gets '' / 0 here, so every existing flat reader
  // (groupUnits, UnitGrid, the unit_update bubble) is unaffected.
  tower: string;
  floor: number;
  unitNo: number;
  label: string;
  bhk: string;
  status: UnitStatus;
  /**
   * Plot inventory (server revision 00174-4np onwards). Units written before
   * that revision carry no `kind` key at all, which the server's `unitKindOf`
   * reads as 'flat'; transformUnit mirrors that, so `kind` is never undefined
   * on a unit that came through this file.
   */
  kind?: 'flat' | 'plot';
  plotNumber?: string;
  block?: string;
  /**
   * Per-plot facts nobody has while drawing a grid of 120 plots, so the server
   * leaves the keys ABSENT at setup rather than writing 0 / '' (a 0 area would
   * read as a measured zero, an empty facing as an answer). They stay optional
   * here for the same reason, and the grid shows "Area —" instead of "0 sqft".
   */
  areaSqFt?: number;
  dimensions?: string;
  facing?: string;
  cornerPlot?: boolean;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface UnitCounts {
  available: number;
  booked: number;
  sold: number;
  onHold: number;
  total: number;
}

/**
 * What the client posts to PUT /projects/:id/units — the server generates the
 * units from it, a raw unit array is never sent.
 *
 * It was a single flat shape (`{ towers, bhk }`) before land projects got an
 * inventory; it is now the same tagged union the server dispatches on. An
 * ABSENT `mode` means flat there (`unitSetup.mode || 'flat'`), which is what
 * keeps the installed APK working — that build sends no `mode` at all. So the
 * flat member keeps `mode` OPTIONAL and the client must NOT start sending
 * `mode: 'flat'`: the server would accept it, but the compatibility rule stops
 * being visible in the code the moment something writes the key.
 */
export type UnitSetup =
  | { mode?: 'flat'; towers: { name: string; floors: number; unitsPerFloor: number }[]; bhk?: string }
  | { mode: 'plot'; blocks: { name: string; from: number; to: number }[] };

function transformUnit(u: any): ProjectUnit {
  return {
    _id: String(u?._id || u?.id || ''),
    tower: String(u?.tower || ''),
    floor: Number(u?.floor) || 0,
    unitNo: Number(u?.unitNo) || 0,
    label: String(u?.label || ''),
    bhk: u?.bhk || '',
    status: (u?.status || 'available') as UnitStatus,
    // Mirror of the server's unitKindOf: a unit stored before the plot release
    // has no `kind` key, and all of those are flats.
    kind: u?.kind === 'plot' ? 'plot' : 'flat',
    plotNumber: String(u?.plotNumber || ''),
    block: String(u?.block || ''),
    // Deliberately NOT the `Number(x) || 0` idiom used for floor/unitNo above:
    // the server omits areaSqFt until someone actually measures the plot, and
    // `|| 0` would collapse "never measured" into a measured zero. Same reason
    // siteVisit.dwellMinutes below is left optional instead of defaulted.
    areaSqFt: typeof u?.areaSqFt === 'number' && Number.isFinite(u.areaSqFt) ? u.areaSqFt : undefined,
    dimensions: String(u?.dimensions || ''),
    facing: String(u?.facing || ''),
    cornerPlot: !!u?.cornerPlot,
    updatedBy: u?.updatedBy ? String(u.updatedBy?._id || u.updatedBy) : null,
    updatedAt: u?.updatedAt || null,
  };
}

function transformProject(p: any): Project {
  return {
    id: String(p?.id || p?._id || ''),
    name: p?.projectName || p?.name || '',
    type: p?.projectType || p?.type || 'flat',
    city: p?.city || '',
    location: p?.location || '',
    startingPrice: p?.pricing?.startingPrice ?? p?.startingPrice ?? 0,
    pricePerSqFt: p?.pricing?.pricePerSqFt ?? p?.pricePerSqFt,
    totalPriceRange: p?.pricing?.totalPriceRange ?? p?.totalPriceRange,
    paymentPlan: p?.pricing?.paymentPlan ?? p?.paymentPlan,
    gstPercentage: p?.pricing?.gstPercentage ?? p?.gstPercentage,
    stampDutyPercentage: p?.pricing?.stampDutyPercentage ?? p?.stampDutyPercentage,
    registrationCharges: p?.pricing?.registrationCharges ?? p?.registrationCharges,
    maintenanceCharges: p?.pricing?.maintenanceCharges ?? p?.maintenanceCharges,
    otherCharges: p?.pricing?.otherCharges ?? p?.otherCharges,
    bhkOptions: p?.configuration?.bhkOptions ?? p?.bhkOptions ?? [],
    carpetAreaRange: p?.configuration?.carpetAreaRange ?? p?.carpetAreaRange,
    floorRange: p?.configuration?.floorRange ?? p?.floorRange,
    plotSizeRange: p?.configuration?.plotSizeRange ?? p?.plotSizeRange,
    facingOptions: p?.configuration?.facingOptions ?? p?.facingOptions ?? [],
    latitude: p?.latitude,
    longitude: p?.longitude,
    googleMapLink: p?.googleMapLink,
    landmarks: p?.landmarks ?? [],
    reraApproved: p?.reraApproved ?? false,
    reraNumber: p?.reraNumber,
    projectStatus: p?.projectStatus || 'pre-launch',
    category: p?.category,
    propertyType: p?.propertyType,
    plotDetails: p?.plotDetails ?? null,
    bankLoanAvailable: p?.pricing?.bankLoanAvailable ?? p?.bankLoanAvailable ?? false,
    gatedCommunity: p?.configuration?.gatedCommunity ?? p?.gatedCommunity ?? false,
    isPublished: p?.status === 'published' || !!p?.isPublished,
    slug: p?.slug,
    coverImage: p?.media?.coverImage ?? p?.coverImage ?? null,
    galleryImages: p?.media?.galleryImages ?? p?.galleryImages ?? [],
    videos: p?.media?.videos ?? p?.videos ?? [],
    layoutImage: p?.media?.layoutImage ?? p?.layoutImage ?? null,
    brochureUrl: p?.media?.brochurePdf ?? p?.brochureUrl ?? null,
    amenities: p?.amenities ?? [],
    cta: p?.cta ? {
      buttonText: p.cta.buttonText,
      whatsappNumber: p.cta.whatsappNumber,
      callNumber: p.cta.callNumber,
    } : undefined,
    owner: p?.owner ? { ...p.owner, id: String(p.owner.id || p.owner._id || '') } : undefined,
    assignedAgent: p?.assignedAgent ? { ...p.assignedAgent, id: String(p.assignedAgent.id || p.assignedAgent._id || '') } : null,
    // coCaptains arrives populated from getById ({ _id, name, … }) and as bare ids elsewhere.
    coCaptains: Array.isArray(p?.coCaptains) ? p.coCaptains.map((c: any) => String(c?._id || c?.id || c)).filter(Boolean) : [],
    // Same raw array, read for its identity fields instead of just its ids.
    // Only entries that really ARE populated objects with a usable name are kept:
    // ProjectRepository.update() has no .populate(), so an assign response (and
    // any other un-populated path) carries bare id strings — mapping those would
    // fabricate rows named after an ObjectId. An empty list is the honest answer
    // there, and the caller can fall back to coCaptains.length for a count.
    coCaptainDetails: Array.isArray(p?.coCaptains)
      ? p.coCaptains
          .filter((c: any) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim())
          .map((c: any) => ({
            id: String(c._id || c.id || ''),
            name: String(c.name).trim(),
            role: c.role,
            companyName: c.companyName,
          }))
      : [],
    units: Array.isArray(p?.units) ? p.units.map(transformUnit) : [],
    createdAt: p?.createdAt,
  };
}

// ── Project detail cache ────────────────────────────────────
// getById is hit repeatedly for the SAME project from independent places: an
// inventory card's Details button, its Call button (to read the CTA number), and
// AI match cards. On a phone network those were separate round-trips every time.
// A short TTL collapses the bursts, an in-flight map collapses concurrent calls,
// and every write path invalidates the entry so edits are never served stale.
const PROJECT_CACHE_TTL_MS = 60_000;
const projectCache = new Map<string, { at: number; project: Project }>();
const projectInFlight = new Map<string, Promise<Project>>();

// Buyer-match counts, keyed on the sorted project id list. See matchCounts().
const MATCH_COUNTS_TTL_MS = 60_000;
const matchCountsCache = new Map<string, { at: number; counts: Record<string, number> }>();
const matchCountsInFlight = new Map<string, Promise<Record<string, number>>>();
// Same generation guard as publicProjectsGen. invalidateProject() (project
// write, logout via clearSessionCaches) cleared the map, but a request already
// in flight still wrote its counts back when it landed — after logout that was
// the previous account's counts, served as fresh for 60 s.
let matchCountsGen = 0;

function invalidateProject(id?: string) {
  if (id) {
    projectCache.delete(String(id));
    projectInFlight.delete(String(id));
  } else {
    projectCache.clear();
    projectInFlight.clear();
  }
  // A project write also changes the public list and can change who matches it,
  // so those caches go too rather than serving a stale list for up to a minute.
  invalidatePublicProjects();
  matchCountsGen++;
  matchCountsCache.clear();
  matchCountsInFlight.clear();
}

/** One property card inside a builder's company group. */
export interface OwnerPortfolioProject {
  id: string;
  name: string;
  slug?: string;
  city?: string;
  location?: string;
  propertyType?: string;
  projectStatus?: string;
  coverImage: string;
  startingPrice: number;
  bhkOptions: string[];
  carpetAreaRange: string;
  /** For plot cards: the server's projectType, plot size and plot facts instead of BHK / carpet. */
  projectType?: string;
  plotSizeRange?: string;
  plotDetails?: PlotDetails | null;
  // Vacant/booked summary for the card. Counts only — the public endpoint never
  // returns unit-level data. total 0 = no grid set up.
  unitCounts?: UnitCounts;
}

export const projectsApiExtended = {
  /** Drops cached project details. Call after any out-of-band mutation. */
  invalidateProjectCache: invalidateProject,

  async getAll(): Promise<Project[]> {
    const r = await fetch(`${API_URL}/projects`, { headers: await authHeaders() });
    const data = await handleResponse<any[]>(r);
    return data.map(transformProject);
  },
  // Public projects (all published) — returns properly-shaped Project[] with id, cover, price.
  // Shares the cached raw list with projectsApi.getAllPublic().
  async getAllPublic(): Promise<Project[]> {
    const data = await fetchPublicProjectsRaw();
    return data.map(transformProject);
  },
  async getById(id: string, opts?: { force?: boolean }): Promise<Project> {
    const key = String(id);

    if (!opts?.force) {
      const cached = projectCache.get(key);
      if (cached && Date.now() - cached.at < PROJECT_CACHE_TTL_MS) return cached.project;

      const pending = projectInFlight.get(key);
      if (pending) return pending;
    }

    const request = (async () => {
      const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}`, { headers: await authHeaders() });
      const data = await handleResponse<any>(r);
      const project = transformProject(data);
      projectCache.set(key, { at: Date.now(), project });
      return project;
    })();

    projectInFlight.set(key, request);
    try {
      return await request;
    } finally {
      projectInFlight.delete(key);
    }
  },
  async create(payload: any): Promise<Project> {
    const r = await fetch(`${API_URL}/projects`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(payload) });
    return transformProject(await handleResponse<any>(r));
  },
  async update(id: string, payload: any): Promise<Project> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify(payload) });
    invalidateProject(id);
    return transformProject(await handleResponse<any>(r));
  },
  async delete(id: string): Promise<void> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}`, { method: 'DELETE', headers: await authHeaders() });
    invalidateProject(id);
    await handleResponse(r);
  },
  async publish(id: string): Promise<{ trackableLink: string }> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/publish`, { method: 'POST', headers: await authHeaders() });
    invalidateProject(id);
    return handleResponse<{ trackableLink: string }>(r);
  },
  async assignCaptain(id: string, captainId: string): Promise<Project> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/assign-captain`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ captainId }) });
    invalidateProject(id);
    return transformProject(await handleResponse<any>(r));
  },
  async assignAgent(id: string, agentId: string): Promise<Project> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/assign-agent`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ agentId }) });
    invalidateProject(id);
    return transformProject(await handleResponse<any>(r));
  },
  /**
   * Add or remove a co-captain. Field names are taken verbatim from
   * HIT_Backend/controllers/ProjectController.js assignCoCaptain, which reads
   * `const { captainId, action } = req.body` and treats anything other than the
   * literal 'remove' as an add. Route is restrictTo('admin').
   *
   * The returned project is NOT populated — ProjectRepository.update() is a
   * findByIdAndUpdate(...).lean() with no .populate(), unlike getAll/getById — so
   * its coCaptains are bare ids and coCaptainDetails comes back empty. Callers
   * must merge the candidate they picked into local state rather than trusting
   * this response, the same way handleAssignSubmit already does for captain/agent.
   */
  async assignCoCaptain(id: string, captainId: string, action: 'add' | 'remove'): Promise<Project> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/assign-co-captain`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ captainId, action }) });
    invalidateProject(id);
    return transformProject(await handleResponse<any>(r));
  },
  async getCaptains(): Promise<{ id: string; name: string; companyName?: string }[]> {
    const r = await fetch(`${API_URL}/projects/captains`, { headers: await authHeaders() });
    const data = await handleResponse<any[]>(r);
    return data.map((c: any) => ({ id: String(c.id || c._id || ''), name: c.name || '', companyName: c.companyName }));
  },
  async getMyAgents(): Promise<{ id: string; name: string }[]> {
    const r = await fetch(`${API_URL}/projects/my-agents`, { headers: await authHeaders() });
    const data = await handleResponse<any[]>(r);
    return data.map((a: any) => ({ id: String(a.id || a._id || ''), name: a.name || '' }));
  },
  /**
   * Buyer-match counts per project.
   *
   * This is the slowest endpoint in the app — measured at 0.77s to 1.35s, roughly
   * ten times anything else — and four screens call it on mount (PropertyReels,
   * CRM, Marketplace, Projects), each with its own state. Moving between those
   * screens therefore paid ~1s again every time.
   *
   * Keyed on the sorted id list so the same set of projects hits the cache
   * regardless of the order a screen happens to pass them in. Failures are not
   * cached: the endpoint already degrades to {} and a transient error must not
   * pin empty counts for a minute.
   */
  /**
   * A builder's published properties, used for the cards inside their company
   * group. Public endpoint, so it also returns the builder's display identity.
   */
  async getOwnerPortfolio(ownerId: string): Promise<{
    builder: { id: string; name?: string; companyName?: string };
    projects: OwnerPortfolioProject[];
  }> {
    const r = await fetch(`${API_URL}/public/owners/${encodeURIComponent(ownerId)}/projects`, {
      headers: await authHeaders(),
    });
    const data = await handleResponse<{ builder: any; projects: any[] }>(r);
    return {
      builder: {
        id: String(data.builder?.id || data.builder?._id || ownerId),
        name: data.builder?.name,
        companyName: data.builder?.companyName,
      },
      projects: (data.projects || []).map((p: any) => ({
        id: String(p._id || p.id || ''),
        name: p.projectName || 'Property',
        slug: p.slug,
        city: p.city,
        location: p.location,
        propertyType: p.propertyType,
        projectStatus: p.projectStatus,
        coverImage: p.media?.coverImage?.url || '',
        startingPrice: Number(p.pricing?.startingPrice) || 0,
        bhkOptions: p.configuration?.bhkOptions || [],
        carpetAreaRange: p.configuration?.carpetAreaRange || '',
        projectType: p.projectType,
        plotSizeRange: p.configuration?.plotSizeRange || '',
        plotDetails: p.plotDetails ?? null,
        unitCounts: p.unitCounts || undefined,
      })),
    };
  },
  /**
   * Create or regenerate a project's unit grid from a towers/floors setup.
   * The server generates the units; existing unit statuses are preserved by
   * label. A 409 (ApiError.status) carries `data.conflicts` — the booked/sold
   * labels the new setup would have removed.
   */
  async setupUnits(id: string, unitSetup: UnitSetup): Promise<{ units: ProjectUnit[]; counts: UnitCounts }> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/units`, {
      method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ unitSetup }),
    });
    invalidateProject(id);
    const data = await handleResponse<{ units: any[]; counts: UnitCounts }>(r);
    return { units: (data.units || []).map(transformUnit), counts: data.counts };
  },
  /** Change one unit's status. `changed: false` = it already had that status. */
  async updateUnitStatus(id: string, unitId: string, status: UnitStatus): Promise<{ unit: ProjectUnit; counts: UnitCounts; changed: boolean }> {
    const r = await fetch(`${API_URL}/projects/${encodeURIComponent(id)}/units/${encodeURIComponent(unitId)}`, {
      method: 'PATCH', headers: await authHeaders(), body: JSON.stringify({ status }),
    });
    invalidateProject(id);
    const data = await handleResponse<{ unit: any; counts: UnitCounts; changed: boolean }>(r);
    return { unit: transformUnit(data.unit), counts: data.counts, changed: !!data.changed };
  },
  async matchCounts(projectIds: string[]): Promise<Record<string, number>> {
    const ids = (projectIds || []).filter(Boolean).map(String);
    if (ids.length === 0) return {};

    const key = [...ids].sort().join(',');

    const cached = matchCountsCache.get(key);
    if (cached && Date.now() - cached.at < MATCH_COUNTS_TTL_MS) return cached.counts;

    const pending = matchCountsInFlight.get(key);
    if (pending) return pending;

    const gen = matchCountsGen;
    const request = (async () => {
      const r = await fetch(`${API_URL}/lead-matching/match-counts`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ projectIds: ids }) });
      const data = await handleResponse<{ counts: Record<string, number> }>(r);
      const counts = data.counts || {};
      if (gen === matchCountsGen) matchCountsCache.set(key, { at: Date.now(), counts });
      return counts;
    })();

    matchCountsInFlight.set(key, request);
    try {
      return await request;
    } catch {
      return {};
    } finally {
      // Only our own entry: after an invalidation a newer request may own the key.
      if (matchCountsInFlight.get(key) === request) matchCountsInFlight.delete(key);
    }
  },
};

// ── Media upload (cover / gallery / brochure) ───────────────
// Uploads a local file (from expo-image-picker/document-picker) to the backend,
// which streams it to R2 and saves the record. Returns { url, key }.
// NOTE: never set Content-Type manually for multipart — RN sets the boundary.
export const mediaApi = {
  /**
   * Upload a chat attachment to a group-scoped R2 key. Unlike uploadAndSave,
   * this does not require or mutate a Project, so it works in universal and
   * area groups too.
   */
  async uploadGroupAttachment(opts: {
    roomId: string;
    uri: string;
    name: string;
    mimeType: string;
    kind: 'image' | 'file';
  }): Promise<{
    url: string;
    key: string;
    attachment: { name: string; mimeType: string; size: number; key: string };
  }> {
    const token = await tokenStorage.get();
    const form = new FormData();
    form.append('file', {
      uri: opts.uri,
      name: opts.name,
      type: opts.mimeType,
    } as any);
    form.append('kind', opts.kind);

    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(
      `${API_URL}/group-chat/rooms/${encodeURIComponent(opts.roomId)}/attachments`,
      { method: 'POST', headers, body: form },
    );
    const data = await handleResponse<{
      fileUrl: string;
      fileKey: string;
      attachment: { name: string; mimeType: string; size: number; key: string };
    }>(response);
    return { url: data.fileUrl, key: data.fileKey, attachment: data.attachment };
  },

  async uploadAndSave(opts: {
    uri: string;
    name: string;
    mimeType: string;
    projectId: string;
    type: 'cover' | 'gallery' | 'video' | 'brochure' | 'layout';
  }): Promise<{ url: string; key: string }> {
    const token = await tokenStorage.get();
    const form = new FormData();
    // React Native FormData file shape
    form.append('file', {
      uri: opts.uri,
      name: opts.name,
      type: opts.mimeType,
    } as any);
    form.append('projectId', opts.projectId);
    form.append('type', opts.type);

    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const r = await fetch(`${API_URL}/files/proxy-upload`, {
      method: 'POST',
      headers, // no Content-Type — let RN set multipart boundary
      body: form,
    });
    const data = await handleResponse<{ fileUrl?: string; fileKey?: string; url?: string; key?: string }>(r);
    return {
      url: String(data.fileUrl ?? data.url ?? ''),
      key: String(data.fileKey ?? data.key ?? ''),
    };
  },
};

// ── Chat (1:1) ───────────────────────────────────────────────
export interface ChatSession {
  id: string;
  participants: Array<{ id: string; name: string; role: string }>;
  lastMessage?: string;
  unreadCount: number;
  updatedAt: string;
  // Present only on a chat opened from a Posted property card. Absent on every
  // other session, so existing callers see no change.
  cardContext?: CardChatContext;
}

export interface CardChatContext {
  messageId: string;
  roomId: string;
  posterId: string;
  chatterId: string;
  title: string;
  location: string;
  priceLabel: string;
}

export interface ChatMessage {
  id: string;
  sender: { id: string; name: string; role: string };
  content: string;
  messageType: 'text' | 'image' | 'file' | 'system';
  createdAt: string;
}

/**
 * `myId` is needed because the backend's ChatSession.unreadCount is a Mongoose
 * Map keyed by participant id, which serialises to `{ "<userId>": n }`.
 * PREVIOUS BEHAVIOUR: `Number(s.unreadCount || 0)` turned that object into NaN,
 * so the session-list badge (`unreadCount > 0`) never rendered. A plain number
 * is still accepted in case a shaped response ever sends one.
 */
export function transformChatSession(s: any, myId?: string): ChatSession {
  const raw = s?.unreadCount;
  const unreadCount =
    typeof raw === 'number'
      ? raw
      : raw && typeof raw === 'object' && myId
        ? Number(raw[myId] ?? 0) || 0
        : 0;
  return {
    id: String(s?._id || s?.id || ''),
    participants: (s?.participants || []).map((p: any) => ({
      id: String(p?.user?._id || p?.user?.id || p?._id || p?.id || ''),
      name: p?.user?.name || p?.name || '',
      role: p?.user?.role || p?.role || '',
    })),
    // Backend stores lastMessage as an object { content, sender, timestamp }.
    // Older/other shapes may send a plain string — handle both.
    lastMessage:
      typeof s?.lastMessage === 'string'
        ? s.lastMessage
        : (s?.lastMessage?.content ?? ''),
    unreadCount,
    updatedAt: s?.updatedAt || '',
    ...(s?.cardContext?.messageId
      ? {
          cardContext: {
            messageId: String(s.cardContext.messageId),
            roomId: String(s.cardContext.roomId || ''),
            posterId: String(s.cardContext.posterId || ''),
            chatterId: String(s.cardContext.chatterId || ''),
            title: String(s.cardContext.title || ''),
            location: String(s.cardContext.location || ''),
            priceLabel: String(s.cardContext.priceLabel || ''),
          },
        }
      : {}),
  };
}

export const chatApi = {
  async getContacts(): Promise<{ id: string; name: string; role: string; phone: string }[]> {
    const r = await fetch(`${API_URL}/chat/contacts`, { headers: await authHeaders() });
    const data = await handleResponse<{ contacts: any[] }>(r);
    return (data.contacts || []).map((c: any) => ({ id: String(c._id || c.id || ''), name: c.name || '', role: c.role || '', phone: c.phone || '' }));
  },
  // Explicit arrow, not `.map(transformChatSession)`: map's index argument would
  // land in `myId` and read the wrong unread key.
  async getSessions(myId?: string): Promise<ChatSession[]> {
    const r = await fetch(`${API_URL}/chat/sessions`, { headers: await authHeaders() });
    const data = await handleResponse<{ sessions: any[] }>(r);
    return (data.sessions || []).map((s: any) => transformChatSession(s, myId));
  },
  async getMessages(sessionId: string, page = 1): Promise<ChatMessage[]> {
    const r = await fetch(`${API_URL}/chat/sessions/${encodeURIComponent(sessionId)}/messages?page=${page}`, { headers: await authHeaders() });
    const data = await handleResponse<{ messages: any[] }>(r);
    return (data.messages || []).map((m: any) => ({
      id: String(m._id || m.id || ''),
      sender: { id: String(m.sender?._id || m.sender?.id || ''), name: m.sender?.name || '', role: m.sender?.role || '' },
      content: m.content || '',
      messageType: m.messageType || 'text',
      createdAt: m.createdAt || '',
    }));
  },
  // qualify removed: zero callers, and it sent `qualificationData` while
  // chatController.qualifyAndConnect reads `answers`, so it could never have
  // worked. A future qualify flow must use the backend's key.
  // markRead removed: it called PUT /chat/sessions/:id/read, a route the backend
  // never had (chat.routes.js), so every call 404'd and was swallowed by the
  // callers' .catch. Read state is reset by GET .../messages and by the socket
  // `mark_read` event (useSocket().markRead), which is what callers use now.
  async getBuildersNetwork(params?: { search?: string; limit?: number }): Promise<any> {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.limit) q.set('limit', String(params.limit));
    const r = await fetch(`${API_URL}/chat/builders-network${q.toString() ? '?' + q.toString() : ''}`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
};

// Chats about one Posted property card (POST/GET /chat/card-chats/*).
// handleResponse already throws ApiError(message = server `error`), so `open`
// surfaces e.g. "You cannot chat about your own card" without extra code.
export const cardChatApi = {
  async open(messageId: string, myId?: string): Promise<{ session: ChatSession; isNew: boolean }> {
    const r = await fetch(`${API_URL}/chat/card-chats/open`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ messageId }),
    });
    const data = await handleResponse<{ session: any; isNew?: boolean }>(r);
    return { session: transformChatSession(data.session, myId), isNew: !!data.isNew };
  },
  async list(messageId: string, myId?: string): Promise<{ count: number; sessions: ChatSession[] }> {
    const r = await fetch(`${API_URL}/chat/card-chats/${encodeURIComponent(messageId)}`, { headers: await authHeaders() });
    const data = await handleResponse<{ count?: number; sessions?: any[] }>(r);
    const sessions = (data.sessions || []).map((s: any) => transformChatSession(s, myId));
    return { count: Number(data.count ?? sessions.length) || 0, sessions };
  },
  async counts(messageIds: string[]): Promise<Record<string, number>> {
    const r = await fetch(`${API_URL}/chat/card-chats/counts`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ messageIds }),
    });
    const data = await handleResponse<{ counts?: Record<string, number> }>(r);
    return data.counts || {};
  },
};

// ── Lead Chat (AI slot-filling assistant) ───────────────────
// ── Places (Google autocomplete, proxied by our backend) ────────────────────
// The API key lives only on the server, so the app never carries it.
export interface PlacePrediction {
  placeId: string;
  text: string;
  mainText: string;
  secondaryText: string;
  types: string[];
}

export interface PlaceDetails {
  placeId: string;
  name: string;
  formattedAddress: string;
  latitude: number | null;
  longitude: number | null;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  types: string[];
}

export const placesApi = {
  // kind: 'city' → cities only · 'area' → localities. lat/lng bias area results
  // to the already-chosen city. Never throws — returns [] so typing still works.
  async autocomplete(opts: {
    input: string;
    kind?: 'city' | 'area';
    lat?: number | null;
    lng?: number | null;
    sessionToken?: string;
  }): Promise<PlacePrediction[]> {
    const q = new URLSearchParams({ input: opts.input });
    if (opts.kind) q.set('kind', opts.kind);
    if (opts.lat != null && opts.lng != null) { q.set('lat', String(opts.lat)); q.set('lng', String(opts.lng)); }
    if (opts.sessionToken) q.set('sessionToken', opts.sessionToken);
    try {
      const r = await fetch(`${API_URL}/places/autocomplete?${q.toString()}`, { headers: await authHeaders() });
      const data = await handleResponse<{ predictions?: PlacePrediction[] }>(r);
      return data.predictions || [];
    } catch {
      return [];
    }
  },

  // Resolves a prediction into a storable address + coordinates.
  async details(placeId: string, sessionToken?: string): Promise<PlaceDetails | null> {
    const q = new URLSearchParams({ placeId });
    if (sessionToken) q.set('sessionToken', sessionToken);
    try {
      const r = await fetch(`${API_URL}/places/details?${q.toString()}`, { headers: await authHeaders() });
      const data = await handleResponse<{ place?: PlaceDetails }>(r);
      return data.place || null;
    } catch {
      return null;
    }
  },
};

export const leadChatApi = {
  async open(): Promise<any> {
    const r = await fetch(`${API_URL}/lead-chat/open`, { method: 'POST', headers: await authHeaders() });
    return handleResponse<any>(r);
  },
  async answer(data: { sessionId: string; slotId: string; value: any }): Promise<any> {
    const r = await fetch(`${API_URL}/lead-chat/answer`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    return handleResponse<any>(r);
  },
  // Re-open a previously answered slot for editing (from the summary card).
  async edit(data: { sessionId: string; slotId: string }): Promise<any> {
    const r = await fetch(`${API_URL}/lead-chat/edit`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    return handleResponse<any>(r);
  },
  async confirm(sessionId: string): Promise<any> {
    const r = await fetch(`${API_URL}/lead-chat/confirm`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ sessionId }) });
    return handleResponse<any>(r);
  },
  async newLead(sessionId: string): Promise<any> {
    const r = await fetch(`${API_URL}/lead-chat/new`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ sessionId }) });
    return handleResponse<any>(r);
  },
};

// ── Group Chat ───────────────────────────────────────────────
export interface GroupRoom {
  id: string;
  name: string;
  roomType: 'project' | 'builder' | 'area' | 'universal';
  /**
   * Set on builder rooms — the company-level group. The Groups list is organised
   * by company, so this is what the row shows.
   */
  builder?: {
    id: string;
    name?: string;
    companyName?: string;
    role?: string;
    isVerified?: boolean;
  };
  // Fully populated by GET /group-chat/rooms and POST .../join so a property
  // group can render every available detail of its linked project.
  project?: {
    id: string;
    projectName: string;
    projectType?: string;
    category?: string;
    propertyType?: string;
    city?: string;
    location?: string;
    latitude?: number;
    longitude?: number;
    googleMapLink?: string;
    slug?: string;
    status?: string;
    projectStatus?: string;
    reraApproved?: boolean;
    reraNumber?: string;
    amenities?: string[];
    pricing?: {
      startingPrice?: number;
      pricePerSqFt?: number;
      totalPriceRange?: string;
      paymentPlan?: string;
      bankLoanAvailable?: boolean;
      maintenanceCharges?: string;
    };
    configuration?: {
      bhkOptions?: string[];
      carpetAreaRange?: string;
      floorRange?: string;
      plotSizeRange?: string;
      facingOptions?: string[];
      gatedCommunity?: boolean;
    };
    media?: {
      coverImage?: { url: string };
      galleryImages?: Array<{ url: string }>;
      brochurePdf?: { url: string };
      layoutImage?: { url: string };
      /**
       * Always was on the wire — ROOM_PROJECT_FIELDS selects the whole `media`
       * subdocument and transformGroupRoom spreads `{ ...raw.project }` — this
       * type simply omitted it, so the property drawer could not read the
       * project's videos without an `as any`. Type-only addition, no runtime
       * change.
       */
      videos?: Array<{ url: string }>;
    };
    /**
     * `isVerified` was always on the wire — ROOM_PROJECT_POPULATE in
     * groupChatController.js selects `name companyName role isVerified
     * verificationStatus` — but transformGroupRoom narrowed the owner down to
     * `{ id, name, companyName }` and threw the flag away, so the client had no
     * way to tell a verified owner from an unverified one on a project room even
     * though a builder room right next to it could. The loss was in the
     * transform, not the API; no backend change was needed to recover it.
     */
    owner?: { id: string; name?: string; companyName?: string; isVerified?: boolean };
  };
  area?: { city: string; location: string };
  createdBy?: { id: string; name?: string };
  /**
   * Builder rooms only — how many PUBLISHED projects that builder has. Supplied
   * by the server from a single aggregation over the whole room list, never a
   * count per room (that would be an N+1 on a list that routinely holds dozens
   * of groups). Optional because the server field lands in the backend phase:
   * until then the client simply omits the segment that renders it.
   */
  projectCount?: number;
  /**
   * `phone` is only sent for rooms where the member list is a contact list —
   * builder and project groups. The server strips it everywhere else (universal
   * and area rooms), so the client must treat it as "may be absent" and only
   * render Call / WhatsApp when it is actually present.
   */
  // groupRole is the display role within this group (sales_manager | picker/site_visit |
  // support_team | legal_team | banking_team | null). The picker value has a slash because that is the backend enum;
  // mobile used to send picker_site_visit and got a 400, so Picker never saved. Previously absent from this type, so every check that read it
  // used `(m as any).groupRole` and always saw undefined — transformGroupRoom was not
  // passing it through. Now mapped explicitly in the transformer.
  members: Array<{ user: { id: string; name: string; role: string; companyName?: string; phone?: string }; role: string; groupRole?: string | null; joinedAt?: string }>;
  description: string;
  isUniversal?: boolean;
  canLeave?: boolean;
  isAutoCreated?: boolean;
  lastActivity: string;
  /**
   * Messages in this room the user has not read yet. Sent by the backend for
   * joined rooms only (discoverable rooms are always 0) and cleared by
   * `markRoomRead`.
   */
  unreadCount?: number;
  /**
   * The group's profile picture, and the SERVER's copy of it — which is now the
   * source of truth. It used to live only in the mobile app's own AsyncStorage
   * map (`room_profile_pictures`), so a picture sat on one device, never
   * followed the user and was invisible to every other member of the group.
   *
   * `type: 'icon'` means `value` is one of the fifteen allowed emoji; `type:
   * 'image'` means `value` is a public, cache-immutable R2 URL that can be
   * rendered directly (the key is unique per upload, so no cache busting). The
   * whole path is ABSENT — not `{}` — on a room that never had a picture and
   * absent again after a clear, so `room.avatar == null` is the documented
   * "render the default room-type icon" signal.
   *
   * Already present on every room-bearing response (GET /rooms for both arrays,
   * create, both joins, and all three avatar endpoints), so nothing needs an
   * extra fetch. Contract:
   * HIT_Backend/.agents/tasks/group-avatar-backend/api-contract.md
   */
  avatar?: RoomAvatar;
}

/**
 * The avatar sub-document as the server serialises it. `key` is the R2 object
 * key and is null for icons; `updatedBy` is null when the server could not
 * attribute the change.
 */
export interface RoomAvatar {
  type: 'icon' | 'image';
  value: string;
  key?: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface InventoryCard {
  /** Populated project object on reads, ObjectId string on freshly posted cards. */
  project?: string | {
    _id?: string;
    id?: string;
    projectName?: string;
    slug?: string;
    media?: { coverImage?: { url?: string } };
  };
  projectName?: string;
  propertyType?: string;
  carpetAreaRange?: string;
  bhkOptions?: string[];
  /** Price is stored in lakhs, matching the existing inventory form. */
  priceRange?: { min?: number; max?: number };
  /** Locality / area name, not floor area. */
  area?: string;
  city?: string;
  possessionStatus?: string;
  urgency?: 'normal' | 'urgent' | 'very_urgent';
  bankLoanAvailable?: boolean;
  commissionPercent?: number;
  callNumber?: string;
  description?: string;

  // AI-shared match variant
  aiMatch?: boolean;
  score?: number;
}

export interface GroupMessage {
  id: string;
  room: string;
  sender: {
    id: string;
    name: string;
    role: string;
    companyName?: string;
    isVerified?: boolean;
    verificationStatus?: { builder?: string };
    /** Profile photo URL for the chat avatar. Absent for most users (and on a backend that does not populate it yet), so initials are the main path. */
    profilePictureUrl?: string;
    /**
     * Only sent for inventory cards — it powers the card's Call button, which
     * dials whoever posted the property. Absent on every other message type.
     */
    phone?: string;
  };
  /**
   * 'site_visit' and 'project_announcement' were both already in the server's
   * GroupMessage enum with no client member here, so a message of either type
   * arrived typed as the union it was not in. 'project_announcement' is the
   * older of the two gaps — the server has posted it for a while and the client
   * had no branch at all, so it rendered as a stray text bubble.
   */
  messageType: 'text' | 'requirement_card' | 'inventory_card' | 'system' | 'image' | 'file' | 'unit_update' | 'site_visit' | 'site_visit_request' | 'project_announcement' | 'visiting_card';
  content: string;
  /**
   * Sender's visiting card, snapshotted by the SERVER from their own User
   * document when they tap "Visiting Card bhejo" (builder/project rooms only).
   * The client sends only `{ messageType: 'visiting_card' }`; it never supplies
   * these fields. Present only on 'visiting_card' messages.
   */
  visitingCard?: GroupVisitingCard;
  attachment?: { name?: string; mimeType?: string; size?: number; key?: string };
  requirementCard?: any;
  inventoryCard?: InventoryCard;
  matchResults?: any[];
  /**
   * Set by the server on the pinned project-summary system message that every
   * project room gets (`upsertProjectDetailsMessage`). Mobile HIDES it: the dump
   * is a long plain-text block of the same fields the property drawer now shows
   * in a structured section, and it rendered as a wall of grey text at the top of
   * every project thread. It was always on the wire — `sanitizeMessage` returns
   * the whole document — but both client mappers dropped it, so the client was
   * left trying to recognise the message by its text.
   */
  isProjectDetails?: boolean;
  // Server auto-message when a unit's status changes (snapshot, never edited).
  unitUpdate?: {
    project: string;
    projectName?: string;
    unitId?: string;
    label: string;
    tower?: string;
    floor?: number;
    bhk?: string;
    // Plot side of the same snapshot. tower/floor/bhk are absent for a plot and
    // block/plotNumber/areaSqFt are absent for a flat, so all of them stay
    // optional; `label` is already plotLabel() output for a plot, which is why
    // the pill wording ("B-37 · Booked · by Ramesh") needed no new branch.
    kind?: 'flat' | 'plot';
    block?: string;
    plotNumber?: string;
    areaSqFt?: number;
    fromStatus?: UnitStatus;
    toStatus: UnitStatus;
    updatedByName?: string;
  };
  /**
   * Server auto-message when an agent arrives at / finishes a site visit.
   * Snapshot for the same reason unitUpdate is one: the card must stay readable
   * after the lead is renamed or the project edited, and after the SiteVisit
   * document itself is gone.
   *
   * `dwellMinutes` is deliberately optional rather than defaulted to 0 — the
   * server leaves it undefined when the dwell was never measured, which is a
   * different thing from a 0-minute visit.
   *
   * Previously the collaborator's build posted this as messageType 'text' with
   * an emoji blob in `content`, which could not be styled, filtered or counted,
   * and which any client could forge.
   */
  /** Server-built card for a member's site visit request (builder group and property group). */
  siteVisitRequest?: {
    request: string;
    audience: 'builder' | 'project';
    project: string;
    projectName?: string;
    requesterId?: string;
    requesterName?: string;
    scheduledFor?: string;
    scheduledTime?: string;
    status: 'pending' | 'accepted';
    acceptedBy?: string;
    acceptedByName?: string;
    acceptedAt?: string;
  };
  siteVisit?: {
    visit: string;
    // 'scheduled' and 'cancelled' are new (backend feat/plot-flat-split). An older
    // server never sends them; an unknown kind falls back to the message text.
    kind: 'scheduled' | 'arrived' | 'completed' | 'cancelled';
    project: string;
    projectName?: string;
    leadName?: string;
    performedByName?: string;
    /** scheduled cards only: the lead's visit date (ISO) and the free-text time. */
    scheduledFor?: string;
    scheduledTime?: string;
    arrivedAt?: string;
    completedAt?: string;
    dwellMinutes?: number;
    distanceMeters?: number;
  };
  /**
   * Server auto-message when a project is published or updated. The server has
   * carried this snapshot (and `messageType: 'project_announcement'`) for a
   * while, but the client had NO field for it and no render branch, so every
   * announcement arrived as a stray grey text bubble built from `content`.
   *
   * Only the four fields the card actually draws are typed. The server snapshot
   * is wider (cover image, price, BHK options, RERA, builder identity); adding
   * them here would imply a richer card than exists, so they stay off the wire
   * type until something renders them.
   */
  projectAnnouncement?: {
    project: string;
    projectName?: string;
    location?: string;
    city?: string;
  };
  createdAt: string;
}

function transformGroupRoom(raw: any): GroupRoom {
  return {
    id: String(raw?._id || raw?.id || ''),
    name: raw?.name || '',
    roomType: raw?.roomType || 'area',
    project: raw?.project ? {
      ...raw.project,
      id: String(raw.project._id || raw.project.id || ''),
      owner: raw.project.owner
        ? (typeof raw.project.owner === 'object'
          ? {
            id: String(raw.project.owner._id || raw.project.owner.id || ''),
            name: raw.project.owner.name,
            companyName: raw.project.owner.companyName,
            // Compared against `true` the same way builder.isVerified is below,
            // so a missing field reads as "not verified" rather than undefined
            // and every caller gets a plain boolean.
            isVerified: raw.project.owner.isVerified === true,
          }
          : { id: String(raw.project.owner) })
        : undefined,
    } : undefined,
    builder: raw?.builder
      ? (typeof raw.builder === 'object'
        ? {
          id: String(raw.builder._id || raw.builder.id || ''),
          name: raw.builder.name,
          companyName: raw.builder.companyName,
          role: raw.builder.role,
          isVerified: raw.builder.isVerified === true,
        }
        : { id: String(raw.builder) })
      : undefined,
    area: raw?.area,
    createdBy: raw?.createdBy
      ? (typeof raw.createdBy === 'object'
        ? { id: String(raw.createdBy._id || raw.createdBy.id || ''), name: raw.createdBy.name }
        : { id: String(raw.createdBy) })
      : undefined,
    members: (raw?.members || []).map((m: any) => ({
      // phone is left undefined when the server did not send one, so a member row
      // can distinguish "no number available" from an empty string.
      user: { id: String(m?.user?._id || m?.user?.id || ''), name: m?.user?.name || '', role: m?.user?.role || '', companyName: m?.user?.companyName || '', phone: m?.user?.phone || undefined },
      role: m?.role || 'member',
      // groupRole was previously stripped here, so (m as any).groupRole in the UI
      // always returned undefined — role badges, support-team filter, and button
      // layout were silently broken. Now passed through explicitly.
      groupRole: m?.groupRole ?? null,
      joinedAt: m?.joinedAt,
    })),
    description: raw?.description || '',
    isUniversal: !!raw?.isUniversal,
    canLeave: raw?.canLeave !== false,
    isAutoCreated: !!raw?.isAutoCreated,
    lastActivity: raw?.lastActivity || raw?.updatedAt || '',
    unreadCount: Number(raw?.unreadCount) || 0,
    // undefined (not 0) when the server has not sent the field, so the UI can
    // omit the segment entirely instead of rendering a misleading "0 projects".
    projectCount: Number(raw?.projectCount) || undefined,
    // Mapped defensively on purpose: the renderer branches on `type`, so a
    // half-formed object (a type outside the enum, or an empty value) would
    // reach it as a truthy avatar and draw an empty circle. Only a fully-formed
    // pair survives; anything else collapses to undefined, which is exactly the
    // shape the contract guarantees for a room with no picture, so the default
    // room-type icon path handles both cases with one check.
    avatar: transformRoomAvatar(raw?.avatar),
  };
}

/**
 * Shared by `transformGroupRoom` and the three avatar endpoints, so the room on
 * the list and the `avatar` envelope returned alongside it can never be
 * normalised differently.
 */
function transformRoomAvatar(raw: any): RoomAvatar | undefined {
  const type = raw?.type;
  const value = raw?.value;
  if ((type !== 'icon' && type !== 'image') || typeof value !== 'string' || !value) return undefined;
  return {
    type,
    value,
    key: typeof raw.key === 'string' ? raw.key : null,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
    updatedBy: raw.updatedBy ? String(raw.updatedBy) : null,
  };
}

/**
 * One photo / document shared in a group. Returned by the room-media endpoint,
 * which the group-info sheet reads — the thread itself still renders media from
 * the message list.
 */
export interface GroupMedia {
  id: string;
  messageType: 'image' | 'file';
  url: string;
  name?: string;
  mimeType?: string;
  size?: number;
  createdAt: string;
  sender?: { id: string; name: string; role?: string };
}

/** A link someone pasted into a group's chat. */
export interface GroupLink {
  id: string;
  url: string;
  createdAt: string;
  sender?: { id: string; name: string; role?: string };
}

export const groupChatApi = {
  async getRooms(params?: { search?: string }): Promise<{ myRooms: GroupRoom[]; discoverRooms: GroupRoom[] }> {
    const q = params?.search ? `?search=${encodeURIComponent(params.search)}` : '';
    const r = await fetch(`${API_URL}/group-chat/rooms${q}`, { headers: await authHeaders() });
    const data = await handleResponse<{ myRooms: any[]; discoverRooms: any[] }>(r);
    return { myRooms: (data.myRooms || []).map(transformGroupRoom), discoverRooms: (data.discoverRooms || []).map(transformGroupRoom) };
  },
  async createRoom(data: { name: string; roomType: 'project' | 'area'; projectId?: string; area?: { city: string; location: string }; description?: string }): Promise<GroupRoom> {
    const r = await fetch(`${API_URL}/group-chat/rooms`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    const res = await handleResponse<{ room: any }>(r);
    return transformGroupRoom(res.room);
  },
  async joinRoom(roomId: string): Promise<GroupRoom> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/join`, { method: 'POST', headers: await authHeaders() });
    const res = await handleResponse<{ room: any }>(r);
    return transformGroupRoom(res.room);
  },
  /**
   * Join the group of a property when all we have is its projectId — the case
   * for every inventory card, which never carries a roomId. Also returns the
   * room when the user is already a member, so the caller can just open it.
   */
  async joinProjectRoom(projectId: string): Promise<{ room: GroupRoom; joined: boolean }> {
    const r = await fetch(`${API_URL}/group-chat/projects/${encodeURIComponent(projectId)}/join`, { method: 'POST', headers: await authHeaders() });
    const res = await handleResponse<{ room: any; joined?: boolean }>(r);
    return { room: transformGroupRoom(res.room), joined: res.joined !== false };
  },
  /**
   * Clears this room's unread badge for the caller. Fired when a room is opened;
   * failures are not surfaced to the user because a stale badge is harmless.
   */
  async markRoomRead(roomId: string): Promise<void> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/read`, { method: 'POST', headers: await authHeaders() });
    await handleResponse(r);
  },
  async leaveRoom(roomId: string): Promise<void> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/leave`, { method: 'POST', headers: await authHeaders() });
    await handleResponse(r);
  },
  async getMessages(roomId: string): Promise<GroupMessage[]> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/messages`, { headers: await authHeaders() });
    const data = await handleResponse<{ messages: any[] }>(r);
    // One mapper for history, socket arrivals and post echoes. This used to be a
    // hand-copied twin of normalizeMsg, and every typed message (unitUpdate,
    // siteVisit, projectAnnouncement) had to be added to both — the copy that
    // was missed is how history-loaded cards fell back to plain text bubbles.
    // Only difference absorbed: an id-less/date-less message now gets a unique
    // tmp_ id and 'now' instead of '' (the server always sends both).
    return (data.messages || []).map((m: any) => normalizeMsg(m, roomId));
  },
  /**
   * Photos / documents / links shared in a room, for the group-info sheet.
   *
   * The endpoint itself is added in the backend phase of this feature, so a 404
   * here is expected on current production. Callers MUST treat any failure as
   * "no media yet" (empty section) rather than surfacing an error — the sheet's
   * other sections are useful on their own.
   */
  async getRoomMedia(roomId: string, params?: { page?: number; limit?: number }): Promise<{ media: GroupMedia[]; links: GroupLink[]; page: number; limit: number }> {
    const q = new URLSearchParams();
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const r = await fetch(
      `${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/media${q.toString() ? `?${q.toString()}` : ''}`,
      { headers: await authHeaders() },
    );
    const data = await handleResponse<{ media?: any[]; links?: any[]; page?: number; limit?: number }>(r);
    const sender = (s: any) => (s ? { id: String(s._id || s.id || ''), name: s.name || '', role: s.role } : undefined);
    return {
      media: (data.media || []).map((m: any) => ({
        id: String(m._id || m.id || ''),
        messageType: m.messageType === 'file' ? 'file' : 'image',
        url: m.attachment?.url || m.content || '',
        name: m.attachment?.name,
        mimeType: m.attachment?.mimeType,
        size: m.attachment?.size,
        createdAt: m.createdAt || '',
        sender: sender(m.sender),
      })),
      links: (data.links || []).map((l: any) => ({
        id: String(l._id || l.id || ''),
        // The server sends the whole text message; the first URL in it is the link.
        url: (String(l.content || '').match(/https?:\/\/\S+/i) || [''])[0],
        createdAt: l.createdAt || '',
        sender: sender(l.sender),
      })),
      page: Number(data.page) || 1,
      limit: Number(data.limit) || 30,
    };
  },
  async postMessage(roomId: string, data: {
    messageType: string;
    content?: string;
    attachment?: { name?: string; mimeType?: string; size?: number; key?: string };
    requirementCard?: any;
    inventoryCard?: any;
  }): Promise<any> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/messages`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    return handleResponse<any>(r);
  },
  /**
   * Removes a message from a group. Allowed for the sender, and for whoever owns
   * the group (their company group / their property group). Media messages also
   * have their stored file deleted server-side.
   */
  async deleteMessage(roomId: string, messageId: string): Promise<void> {
    const r = await fetch(
      `${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE', headers: await authHeaders() },
    );
    await handleResponse(r);
  },
  /**
   * Admin only. Soft-deletes every message in the universal (community) group
   * for all users; members and the room are kept. Returns how many were cleared.
   */
  async restartUniversalGroup(): Promise<{ cleared: number }> {
    const r = await fetch(`${API_URL}/group-chat/universal/restart`, { method: 'POST', headers: await authHeaders() });
    const body = await handleResponse<any>(r);
    return { cleared: Number(body?.cleared) || 0 };
  },
  async showInterest(data: { projectId: string; messageId: string; roomId?: string }): Promise<any> {
    const r = await fetch(`${API_URL}/group-chat/interested`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    return handleResponse<any>(r);
  },
  // Delete (deactivate) a room — allowed for room creator, room-admin, or platform admin.
  async deleteRoom(roomId: string): Promise<void> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE', headers: await authHeaders() });
    await handleResponse(r);
  },

  /* ── GROUP AVATAR (group profile picture) ─────────────────────────────
     Three endpoints, one envelope: all of them answer `{ room, avatar }` where
     `room` is the full populated, phone-sanitised room serialised exactly like
     the join response — so every caller can drop the returned room straight
     into its cached list with no follow-up fetch. That is why these live in
     groupChatApi and not mediaApi: the response has to go through
     transformGroupRoom.

     Authorization is enforced SERVER-side (room admin, or the room's creator, or
     a platform admin; the universal/community room is refused for everyone).
     A client-side permission check exists only to avoid offering a button that
     would come back 403 — it is never the boundary.

     The authority for paths, the multipart field name and every error code is
     the written contract, NOT the controller:
     HIT_Backend/.agents/tasks/group-avatar-backend/api-contract.md
     ── */

  /**
   * Set the group's picture to one of the fifteen allowed emoji. The server
   * trims whitespace and strips a trailing U+FE0F, so the value it echoes back
   * is the canonical one and is what should be stored — not the string sent.
   * An icon outside the allow-list is a 400.
   */
  async setRoomAvatarIcon(roomId: string, value: string): Promise<{ room: GroupRoom; avatar: RoomAvatar | undefined }> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/avatar`, {
      method: 'PUT',
      headers: await authHeaders(),
      body: JSON.stringify({ type: 'icon', value }),
    });
    const res = await handleResponse<{ room: any; avatar: any }>(r);
    return { room: transformGroupRoom(res.room), avatar: transformRoomAvatar(res.avatar) };
  },

  /**
   * Upload a photo as the group's picture. Multipart field name is `file` and
   * exactly one file is accepted; JPEG/PNG/WebP only, 5 MB ceiling, and the
   * server sniffs magic bytes so a mislabelled file is refused.
   *
   * The headers are built by hand — only Authorization — rather than through
   * authHeaders(), which forces 'Content-Type: application/json'. Setting any
   * Content-Type here would stop React Native generating the multipart
   * boundary and the upload would arrive unparseable. This deliberately mirrors
   * mediaApi.uploadGroupAttachment, where the same note is recorded.
   */
  async uploadRoomAvatarImage(opts: { roomId: string; uri: string; name: string; mimeType: string }): Promise<{ room: GroupRoom; avatar: RoomAvatar | undefined }> {
    const token = await tokenStorage.get();
    const form = new FormData();
    form.append('file', { uri: opts.uri, name: opts.name, type: opts.mimeType } as any);

    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const r = await fetch(
      `${API_URL}/group-chat/rooms/${encodeURIComponent(opts.roomId)}/avatar/image`,
      { method: 'POST', headers, body: form },
    );
    const res = await handleResponse<{ room: any; avatar: any }>(r);
    return { room: transformGroupRoom(res.room), avatar: transformRoomAvatar(res.avatar) };
  },

  /**
   * Clear the group's picture, returning it to the client's own default
   * room-type icon. Idempotent per the contract — a room that never had a
   * picture also answers 200 — and the returned room carries no `avatar` key at
   * all, so `avatar` here is always undefined. The server deliberately does not
   * substitute a default, because choosing the default is a rendering decision.
   */
  async clearRoomAvatar(roomId: string): Promise<{ room: GroupRoom; avatar: RoomAvatar | undefined }> {
    const r = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/avatar`, {
      method: 'DELETE',
      headers: await authHeaders(),
    });
    const res = await handleResponse<{ room: any; avatar: any }>(r);
    return { room: transformGroupRoom(res.room), avatar: transformRoomAvatar(res.avatar) };
  },
};

// ── Lead Matching (NLP) ─────────────────────────────────────

// Extracted-leads list cache. Same Map-pair shape as the project detail cache
// above: a short TTL collapses repeat opens, an in-flight map collapses
// concurrent callers, and the write paths invalidate it.
//
// Why it is needed. GroupChatEmbedded asks for the SAME page of the same list
// twice: the mount-time match-count prefetch (loadMyMatches page 1) and My Posts
// (loadPostedLeads). Only the query string differed, so the two could not share a
// response and every My Post open was a second uncached round trip on top of a
// request the component had already made. The key is the built query string, so
// callers asking different questions (the admin Leads tab's unfiltered list) keep
// their own entries.
const LEADS_CACHE_TTL_MS = 60_000;
const leadsCache = new Map<string, { at: number; data: { leads: any[]; pagination: any } }>();
const leadsInFlight = new Map<string, Promise<{ leads: any[]; pagination: any }>>();
// Generation guard (same as publicProjectsGen). Clearing the maps alone let a
// request started BEFORE the invalidation write its list back when it landed:
// after posting a lead that hid the new post from My Posts for 60 s, and after
// logout it served the previous account's mineOnly list to the next one.
let leadsGen = 0;

/**
 * Drop cached lead lists. Must be called by anything that CREATES a lead, or the
 * user's own freshly posted property would be hidden from My Posts for up to a
 * minute — a worse bug than the duplicate request this cache removes.
 */
export function invalidateLeadsCache() {
  leadsGen++;
  leadsCache.clear();
  leadsInFlight.clear();
}

/**
 * Drop every module-level response cache. Called by authContext on logout.
 *
 * P6 (logout cleanup). These caches live for the whole JS process, and logout
 * used to clear only the token and the socket. A second account signing in on
 * the same phone within the 60 s TTL was served the FIRST account's responses:
 * the `mineOnly=true` leads list (My Posts) and match counts are per-user, and
 * the /public/projects list was fetched with the previous user's Bearer (owner
 * phones are only sent to signed-in callers). Clearing them all on logout is
 * cheap: the next screen simply refetches.
 */
export function clearSessionCaches() {
  invalidateProject();   // project detail + /public/projects + match counts
  invalidateLeadsCache();
}

export const leadMatchingApi = {
  /** Drops cached lead lists. Exposed on the api object too, for symmetry with projectsApiExtended.invalidateProjectCache. */
  invalidateLeadsCache,

  async getLeads(params?: { page?: number; limit?: number; status?: string; source?: string; mineOnly?: boolean }): Promise<{ leads: any[]; pagination: any }> {
    const q = new URLSearchParams();
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.status) q.set('status', params.status);
    if (params?.source) q.set('source', params.source);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const query = q.toString();

    const cached = leadsCache.get(query);
    if (cached && Date.now() - cached.at < LEADS_CACHE_TTL_MS) return cached.data;

    const pending = leadsInFlight.get(query);
    if (pending) return pending;

    const gen = leadsGen;
    const request = (async () => {
      const r = await fetch(`${API_URL}/lead-matching/leads${query ? '?' + query : ''}`, { headers: await authHeaders() });
      const data = await handleResponse<{ leads: any[]; pagination: any }>(r);
      if (gen === leadsGen) leadsCache.set(query, { at: Date.now(), data });
      return data;
    })();

    leadsInFlight.set(query, request);
    try {
      return await request;
    } finally {
      // Only our own entry: after an invalidation a newer request may own the key.
      if (leadsInFlight.get(query) === request) leadsInFlight.delete(query);
    }
  },
  async getStats(): Promise<any> {
    const r = await fetch(`${API_URL}/lead-matching/stats`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
  async extract(text: string): Promise<any> {
    const r = await fetch(`${API_URL}/lead-matching/extract`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ text }) });
    return handleResponse<any>(r);
  },
  async confirm(payload: any): Promise<any> {
    const r = await fetch(`${API_URL}/lead-matching/confirm`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(payload) });
    // Confirming writes a lead (and its matches), so every cached page of the
    // list is now stale. Invalidated here rather than at each call site so no
    // caller can forget and serve the user a list without their own new lead.
    invalidateLeadsCache();
    return handleResponse<any>(r);
  },
  async updateStatus(id: string, status: string): Promise<any> {
    const r = await fetch(`${API_URL}/lead-matching/leads/${encodeURIComponent(id)}/status`, { method: 'PATCH', headers: await authHeaders(), body: JSON.stringify({ status }) });
    invalidateLeadsCache();
    return handleResponse<any>(r);
  },
  async testMatch(text: string): Promise<any> {
    const r = await fetch(`${API_URL}/lead-matching/test-match`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ text }) });
    return handleResponse<any>(r);
  },
  async matchRequirement(params: any): Promise<any> {
    // Convert AI-collected params into a search query text for matching
    const parts: string[] = [];
    if (params.bhkType) parts.push(params.bhkType);
    if (params.propertyType) parts.push(params.propertyType);
    if (params.location || params.locationRaw) parts.push(`near ${params.location || params.locationRaw}`);
    if (params.city) parts.push(params.city);
    if (params.budget) parts.push(`${params.budget} lakh budget`);
    
    const text = parts.join(' ');
    const r = await fetch(`${API_URL}/lead-matching/test-match`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ text }) });
    return handleResponse<any>(r);
  },
};

// ── Marketplace ─────────────────────────────────────────────
export interface MarketplaceListing {
  id: string;
  project?: { id: string; projectName: string; city?: string; pricing?: { startingPrice?: number }; media?: { coverImage?: { url: string } }; configuration?: { bhkOptions?: string[] } };
  listedBy: { id: string; name: string; companyName?: string; role: string };
  listingType: 'selling' | 'buying';
  commissionType: 'percentage' | 'fixed';
  commissionValue: number;
  description: string;
  status: 'Active' | 'Paused' | 'Closed' | 'Sold';
  expectedValue: number;
  createdAt: string;
}

function transformListing(l: any): MarketplaceListing {
  return {
    id: String(l?._id || l?.id || ''),
    project: l?.project ? { ...l.project, id: String(l.project._id || l.project.id || '') } : undefined,
    listedBy: { id: String(l?.listedBy?._id || l?.listedBy?.id || ''), name: l?.listedBy?.name || '', companyName: l?.listedBy?.companyName, role: l?.listedBy?.role || '' },
    listingType: l?.listingType || 'selling',
    commissionType: l?.commissionType || 'percentage',
    commissionValue: Number(l?.commissionValue || 0),
    description: l?.description || '',
    status: l?.status || 'Active',
    expectedValue: Number(l?.expectedValue || 0),
    createdAt: l?.createdAt || '',
  };
}

export const marketplaceApi = {
  async getListings(filters?: { listingType?: string; status?: string; search?: string }): Promise<MarketplaceListing[]> {
    const q = new URLSearchParams();
    if (filters?.listingType) q.set('listingType', filters.listingType);
    if (filters?.status) q.set('status', filters.status);
    if (filters?.search) q.set('search', filters.search);
    const r = await fetch(`${API_URL}/marketplace/listings${q.toString() ? '?' + q.toString() : ''}`, { headers: await authHeaders() });
    const data = await handleResponse<{ listings: any[] }>(r);
    return (data.listings || []).map(transformListing);
  },
  async getMyListings(): Promise<MarketplaceListing[]> {
    const r = await fetch(`${API_URL}/marketplace/listings/my`, { headers: await authHeaders() });
    const data = await handleResponse<{ listings: any[] }>(r);
    return (data.listings || []).map(transformListing);
  },
  async createListing(data: { project?: string; listingType: 'selling' | 'buying'; commissionType: 'percentage' | 'fixed'; commissionValue: number; description?: string; expectedValue?: number }): Promise<MarketplaceListing> {
    const r = await fetch(`${API_URL}/marketplace/listings`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    const res = await handleResponse<{ listing: any }>(r);
    return transformListing(res.listing);
  },
  async doAction(listingId: string, actionType: string): Promise<any> {
    const r = await fetch(`${API_URL}/marketplace/listings/${encodeURIComponent(listingId)}/action`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ actionType }) });
    return handleResponse<any>(r);
  },
  async getMyCommissions(): Promise<any[]> {
    const r = await fetch(`${API_URL}/marketplace/commissions`, { headers: await authHeaders() });
    const data = await handleResponse<any>(r);
    return data.commissions || data.actions || [];
  },
  async getAdminActions(): Promise<any[]> {
    const r = await fetch(`${API_URL}/marketplace/admin/actions`, { headers: await authHeaders() });
    const data = await handleResponse<{ actions: any[] }>(r);
    return data.actions || [];
  },
  async updateActionStatus(actionId: string, status: 'approved' | 'rejected'): Promise<any> {
    const r = await fetch(`${API_URL}/marketplace/admin/actions/${encodeURIComponent(actionId)}/status`, { method: 'PATCH', headers: await authHeaders(), body: JSON.stringify({ status }) });
    return handleResponse<any>(r);
  },
};

// ── Organizations ────────────────────────────────────────────
export interface Organization {
  id: string;
  name: string;
  description?: string;
  projects: Array<{ id: string; name: string; city?: string; status?: string }>;
  agents: Array<{ id: string; name: string; role: string }>;
  createdBy?: { id: string; name: string };
}

function transformOrg(o: any): Organization {
  return {
    id: String(o?._id || o?.id || ''),
    name: o?.name || '',
    description: o?.description,
    projects: (o?.projects || []).map((p: any) => ({ id: String(p._id || p.id || ''), name: p.projectName || p.name || '', city: p.city, status: p.status })),
    agents: (o?.agents || []).map((a: any) => ({ id: String(a._id || a.id || ''), name: a.name || '', role: a.role || '' })),
    createdBy: o?.createdBy ? { id: String(o.createdBy._id || o.createdBy.id || ''), name: o.createdBy.name || '' } : undefined,
  };
}

export const organizationsApi = {
  async getAll(type?: 'all' | 'assigned' | 'created'): Promise<Organization[]> {
    const q = type ? `?type=${type}` : '';
    const r = await fetch(`${API_URL}/organizations${q}`, { headers: await authHeaders() });
    const data = await handleResponse<any>(r);
    const list = Array.isArray(data) ? data : (data.organizations || []);
    return list.map(transformOrg);
  },
  async create(data: { name: string; description?: string; projects?: string[]; agents?: string[] }): Promise<Organization> {
    const r = await fetch(`${API_URL}/organizations`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(data) });
    const res = await handleResponse<any>(r);
    return transformOrg(res.organization || res);
  },
  async update(id: string, data: any): Promise<Organization> {
    const r = await fetch(`${API_URL}/organizations/${encodeURIComponent(id)}`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify(data) });
    const res = await handleResponse<any>(r);
    return transformOrg(res.organization || res);
  },
  async delete(id: string): Promise<void> {
    const r = await fetch(`${API_URL}/organizations/${encodeURIComponent(id)}`, { method: 'DELETE', headers: await authHeaders() });
    await handleResponse(r);
  },
};

// captainTeamApi removed — captain role no longer exists after DB migration
// (captain→builder). The /captain-team/* backend routes are unused from mobile.

// ── Employee (extended) ─────────────────────────────────────
export interface EmployeeListItem {
  id: string;
  name: string;
  phone: string;
  role: string;
  isEmployerConfirmed: boolean;
}

// employeeController.getMyEmployees answers `res.json(employees)`, a BARE
// array. PREVIOUS BEHAVIOUR: getMyEmployees read `data.employees || []`, which
// is undefined on an array, so the Employees screen was always empty. Accept
// the bare array plus the `{ employees }` / `{ data }` envelopes so a future
// envelope change does not silently blank the list again.
export function toEmployeeList(data: unknown): EmployeeListItem[] {
  const d: any = data;
  const rows: unknown = Array.isArray(d)
    ? d
    : Array.isArray(d?.employees)
      ? d.employees
      : Array.isArray(d?.data)
        ? d.data
        : Array.isArray(d?.data?.employees)
          ? d.data.employees
          : [];
  return (rows as any[])
    .filter((e) => e && typeof e === 'object')
    .map((e: any) => ({ id: String(e._id || e.id || ''), name: e.name || '', phone: e.phone || '', role: e.role || '', isEmployerConfirmed: !!e.isEmployerConfirmed }));
}

export const employeeApiExtended = {
  async searchByPhone(phone: string): Promise<any> {
    const r = await fetch(`${API_URL}/employee/search?phone=${encodeURIComponent(phone)}`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
  async requestAssignment(employeeId: string): Promise<any> {
    const r = await fetch(`${API_URL}/employee/request-assignment`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ employeeId }) });
    return handleResponse<any>(r);
  },
  async confirmAssignment(employerId: string): Promise<any> {
    const r = await fetch(`${API_URL}/employee/confirm-assignment`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ employerId }) });
    return handleResponse<any>(r);
  },
  async getMyEmployees(): Promise<EmployeeListItem[]> {
    const r = await fetch(`${API_URL}/employee/my-employees`, { headers: await authHeaders() });
    return toEmployeeList(await handleResponse<unknown>(r));
  },
  async getHistory(employeeId: string): Promise<{ locations: any[]; meetings: any[] }> {
    const r = await fetch(`${API_URL}/employee/history/${encodeURIComponent(employeeId)}`, { headers: await authHeaders() });
    return handleResponse<any>(r);
  },
};

// ── Share ────────────────────────────────────────────────────
export const shareApi = {
  async generateToken(projectId: string, type: 'link' | 'pdf' | 'qr'): Promise<{ token: string; shareUrl: string }> {
    const r = await fetch(`${API_URL}/share/generate`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ projectId, type }) });
    return handleResponse<{ token: string; shareUrl: string }>(r);
  },
  async getMyContact(): Promise<any> {
    const r = await fetch(`${API_URL}/share/my-contact`, { headers: await authHeaders() });
    const data = await handleResponse<{ contactInfo: any }>(r);
    return data.contactInfo;
  },
  async getMyShares(): Promise<any[]> {
    const r = await fetch(`${API_URL}/share/my-shares`, { headers: await authHeaders() });
    const data = await handleResponse<{ shares: any[] }>(r);
    return data.shares || [];
  },
  // The authenticated gallery-ZIP endpoint + the current bearer token, so the
  // caller can download it with expo-file-system (which supports auth headers).
  async galleryDownload(projectId: string): Promise<{ url: string; token: string | null }> {
    const token = await tokenStorage.get();
    return { url: `${API_URL}/share/gallery/${encodeURIComponent(projectId)}`, token };
  },
};

// ── Admin Users ──────────────────────────────────────────────
// 4 roles after DB migration: captain→builder, employee→agent, unassigned→user.
// Kept as a union so a typo in a caller is a compile error instead of a 400.
export type AdminUserRole = 'admin' | 'builder' | 'agent' | 'user';

// The enum on models/User.js `verificationStatus.{builder,agent}` and the only
// values PUT /users/:id/verify accepts in its `{ status }` body.
export type VerificationState = 'unverified' | 'pending' | 'verified';

// What GET /api/users actually returns per row. PREVIOUS BEHAVIOUR: getUsers
// was typed `Promise<any[]>`, so the admin screen indexed an untyped bag and a
// misspelled field read as `undefined` silently.
export interface AdminUser {
  id: string;
  _id?: string;
  name: string;
  email?: string;
  role: AdminUserRole;
  companyName?: string;
  phone: string;
  isActive: boolean;
  rating?: number;
  ratingCount?: number;
  // PREVIOUS BEHAVIOUR: typed `string`, which was simply wrong — models/User.js
  // declares verificationStatus as a nested object and GET /users sends
  // `u.verificationStatus || {}`, so `user.verificationStatus === 'verified'`
  // type-checked and was always false. The per-user route (PUT /users/:id/verify)
  // writes `{ ...status, builder }` from the same three-value enum.
  verificationStatus?: { builder?: VerificationState; agent?: VerificationState };
  businessCity?: string;
  businessLogoUrl?: string;
  profilePictureUrl?: string;
  createdAt?: string;
  // Not in the documented list projection, but the admin screen's Verify toggle
  // reads it, so it stays optional rather than being asserted into existence.
  isVerified?: boolean;
}

export const adminApi = {
  async getUsers(role?: AdminUserRole): Promise<AdminUser[]> {
    const q = role ? `?role=${encodeURIComponent(role)}` : '';
    const r = await fetch(`${API_URL}/users${q}`, { headers: await authHeaders() });
    // The endpoint answers with a bare array; the `{ users: [] }` fallback is
    // cheap defence in case that envelope ever comes back.
    const data = await handleResponse<AdminUser[] | { users?: AdminUser[] }>(r);
    return Array.isArray(data) ? data : (data.users || []);
  },
  async setRole(userId: string, role: AdminUserRole): Promise<AdminUser> {
    const r = await fetch(`${API_URL}/users/${encodeURIComponent(userId)}/role`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ role }) });
    return handleResponse<AdminUser>(r);
  },
  // PUT /users/:id/verify (user.routes.js) only accepts `{ status }` from the
  // VerificationState enum and writes it to verificationStatus.builder.
  // PREVIOUS BEHAVIOUR: the body was `{ verified }`, so every Verify tap was a
  // 400 "Status must be 'verified', 'pending', or 'unverified'". A non
  // captain/builder target still gets the server's own 400 text.
  async setVerified(userId: string, verified: boolean): Promise<{ message?: string; user?: { id?: string; name?: string; verificationStatus?: AdminUser['verificationStatus'] } }> {
    const r = await fetch(`${API_URL}/users/${encodeURIComponent(userId)}/verify`, { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ status: verified ? 'verified' : 'unverified' }) });
    return handleResponse<any>(r);
  },
};

export { API_URL };

// groupInfoApi: Group Info page endpoints (Group Info UI, Oct 2026).
// POST /api/group-chat/join/:inviteCode exists for joining via QR but is not called from this UI.
export const groupInfoApi = {
  async assignGroupRole(roomId: string, userId: string, groupRole: string | null): Promise<void> {
    // PATCH /api/group-chat/rooms/:roomId/members/:userId/group-role
    const response = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}/group-role`, {
      method: 'PATCH',
      headers: await authHeaders(),
      body: JSON.stringify({ groupRole }),
    });
    await handleResponse<void>(response);
  },
  async getGroupInvite(roomId: string): Promise<{ inviteCode: string; inviteUrl: string }> {
    // GET /api/group-chat/rooms/:roomId/invite
    const response = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/invite`, {
      headers: await authHeaders(),
    });
    return handleResponse<{ inviteCode: string; inviteUrl: string }>(response);
  },
  async scheduleSiteVisit(data: { roomId: string; date: string; time: string; address: string; notes: string }): Promise<{ _id: string }> {
    // POST /api/group-chat/rooms/:roomId/site-visit
    const { roomId, ...body } = data;
    const response = await fetch(`${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/site-visit`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(body),
    });
    return handleResponse<{ _id: string }>(response);
  },
};

// Group "Documentation" (builder and property groups). Contract: plan.md 'Backend API
// contract'. Write calls are multipart because the backend's PUT shares the upload
// middleware; like uploadGroupAttachment, no manual Content-Type so fetch sets the boundary.
export type GroupDocument = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  uploadedBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
};

async function groupDocsForm(
  fields: { name?: string; file?: { uri: string; name: string; mimeType: string } },
): Promise<{ headers: Record<string, string>; form: FormData }> {
  const token = await tokenStorage.get();
  const form = new FormData();
  if (fields.file) {
    form.append('file', { uri: fields.file.uri, name: fields.file.name, type: fields.file.mimeType } as any);
  }
  if (fields.name) form.append('name', fields.name);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers, form };
}

const groupDocsUrl = (roomId: string, docId?: string) =>
  `${API_URL}/group-chat/rooms/${encodeURIComponent(roomId)}/documents${docId ? `/${encodeURIComponent(docId)}` : ''}`;

export const groupDocsApi = {
  async list(roomId: string): Promise<{ documents: GroupDocument[]; canManage: boolean }> {
    const response = await fetch(groupDocsUrl(roomId), { headers: await authHeaders() });
    return handleResponse<{ documents: GroupDocument[]; canManage: boolean }>(response);
  },
  async upload(opts: { roomId: string; uri: string; name: string; mimeType: string }): Promise<GroupDocument> {
    const { headers, form } = await groupDocsForm({ file: { uri: opts.uri, name: opts.name, mimeType: opts.mimeType }, name: opts.name });
    const response = await fetch(groupDocsUrl(opts.roomId), { method: 'POST', headers, body: form });
    return (await handleResponse<{ document: GroupDocument }>(response)).document;
  },
  async replace(opts: { roomId: string; docId: string; uri: string; name: string; mimeType: string }): Promise<GroupDocument> {
    // The document's display name is kept; only the stored file changes.
    const { headers, form } = await groupDocsForm({ file: { uri: opts.uri, name: opts.name, mimeType: opts.mimeType } });
    const response = await fetch(groupDocsUrl(opts.roomId, opts.docId), { method: 'PUT', headers, body: form });
    return (await handleResponse<{ document: GroupDocument }>(response)).document;
  },
  async rename(roomId: string, docId: string, name: string): Promise<GroupDocument> {
    const { headers, form } = await groupDocsForm({ name });
    const response = await fetch(groupDocsUrl(roomId, docId), { method: 'PUT', headers, body: form });
    return (await handleResponse<{ document: GroupDocument }>(response)).document;
  },
  async remove(roomId: string, docId: string): Promise<void> {
    const response = await fetch(groupDocsUrl(roomId, docId), { method: 'DELETE', headers: await authHeaders() });
    await handleResponse<unknown>(response);
  },
};

// Push notifications (FCM). The server sends; this only registers the phone and the on/off switch.
export const pushApi = {
  async registerToken(token: string, appVersion?: string): Promise<void> {
    const r = await fetch(`${API_URL}/notifications/push-token`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ token, platform: 'android', appVersion }),
    });
    await handleResponse<any>(r);
  },
  async unregisterToken(token: string): Promise<void> {
    const r = await fetch(`${API_URL}/notifications/push-token/unregister`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ token }),
    });
    await handleResponse<any>(r);
  },
  async getPreference(): Promise<boolean> {
    const r = await fetch(`${API_URL}/notifications/push-preference`, { headers: await authHeaders() });
    const d = await handleResponse<{ enabled?: boolean }>(r);
    return d?.enabled !== false;
  },
  async setPreference(enabled: boolean): Promise<boolean> {
    const r = await fetch(`${API_URL}/notifications/push-preference`, {
      method: 'PUT',
      headers: await authHeaders(),
      body: JSON.stringify({ enabled }),
    });
    const d = await handleResponse<{ enabled?: boolean }>(r);
    return d?.enabled !== false;
  },
};
