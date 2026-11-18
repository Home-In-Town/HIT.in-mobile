// REST client for the plot-booking map (addendum section 8, endpoints E1, E2,
// E11-E19). Uses the app's own authHeaders / handleResponse so a 401 still
// triggers the normal session-expiry path.
//
// WHY the error class: handleResponse puts `body.error` (a human sentence) into
// ApiError.code, but the plotmap routes answer { error, code }. PlotMapError
// reads the real machine code from the body, so screens can switch on it.
import { API_URL, ApiError, authHeaders, handleResponse } from './api';
import type {
  BookingForOwner,
  BookingForRequester,
  BookingListStatus,
  PlotMapPayload,
  PlotMapPollResponse,
  PlotRef,
} from '../types/plotmap';

export class PlotMapError extends Error {
  status: number;
  code: string | null;
  reason: string | null;
  data: any;
  /** Seconds from Retry-After on a 429 (handleResponse reads it); undefined otherwise. */
  retryAfterSeconds?: number;
  constructor(message: string, status: number, code: string | null, reason: string | null, data: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.data = data;
  }
}

const TIMEOUT_MS = 15_000;

export function toPlotMapError(err: unknown): PlotMapError {
  if (err instanceof PlotMapError) return err;
  if (err instanceof ApiError) {
    const body = err.data ?? {};
    const out = new PlotMapError(
      err.message,
      err.status,
      typeof body.code === 'string' ? body.code : err.status === 429 ? 'RATE_LIMITED' : null,
      typeof body.reason === 'string' ? body.reason : null,
      body,
    );
    // The editor needs the wait on a 429; before this it was dropped here.
    if (typeof err.retryAfterSeconds === 'number') out.retryAfterSeconds = err.retryAfterSeconds;
    return out;
  }
  // fetch itself failed (offline, DNS, abort): status 0 means "retry with the same key".
  return new PlotMapError('Network request failed', 0, 'NETWORK', null, null);
}

// `timeoutMs` is optional (default 15 s) so generate/publish can wait 60 s without
// changing any existing caller.
export async function call<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; auth: boolean; timeoutMs?: number },
): Promise<{ data: T; status: number }> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), init.timeoutMs ?? TIMEOUT_MS) : null;
  try {
    const headers = init.auth
      ? await authHeaders(init.headers)
      : { 'Content-Type': 'application/json', ...(init.headers || {}) };
    const res = await fetch(`${API_URL}${path}`, {
      method: init.method || 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    const status = res.status;
    // The public route never 401s, and an expired token must not log the user
    // out just because they opened a public map.
    const data = await handleResponse<T>(res, init.auth ? undefined : { noSessionExpiry: true });
    return { data, status };
  } catch (e) {
    throw toPlotMapError(e);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function qs(params: Record<string, string | number | undefined>): string {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return q ? `?${q}` : '';
}

export const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/plotmap`;

// ─── Map fetch ───────────────────────────────────────────────────────────────

/**
 * E1. 404 PLOTMAP_NOT_AVAILABLE means "use the legacy viewer".
 *
 * `?sheets=1` asks for the multi-sheet fields (`sheets`, per-plot `sheet`).
 * Previous behaviour: no parameter, so a multi-sheet layout would have arrived as
 * sheet 0 only (the server keeps that shape for old clients). The poll below
 * stays parameter-free: it is a layout-wide status map either way.
 */
export async function fetchPublicPlotMap(slug: string): Promise<PlotMapPayload> {
  const { data } = await call<PlotMapPayload>(
    `/public/projects/${encodeURIComponent(slug)}/plotmap${qs({ sheets: 1 })}`,
    { auth: false },
  );
  return data;
}

export async function pollPublicPlotMap(slug: string, since: number): Promise<PlotMapPollResponse> {
  const { data } = await call<PlotMapPollResponse>(
    `/public/projects/${encodeURIComponent(slug)}/plotmap${qs({ since })}`,
    { auth: false },
  );
  return data;
}

/** E2 (broker or owner-side payload, chosen by the server from the token). Same `?sheets=1` as E1. */
export async function fetchPlotMap(projectId: string): Promise<PlotMapPayload> {
  const { data } = await call<PlotMapPayload>(`${base(projectId)}${qs({ sheets: 1 })}`, { auth: true });
  return data;
}

export async function pollPlotMap(projectId: string, since: number): Promise<PlotMapPollResponse> {
  const { data } = await call<PlotMapPollResponse>(`${base(projectId)}${qs({ since })}`, { auth: true });
  return data;
}

// ─── Broker ──────────────────────────────────────────────────────────────────

/** E11. `replayed` is true when the server answered 200 for a repeated key. */
export async function createBooking(
  projectId: string,
  plotId: string,
  idempotencyKey: string,
  note?: string,
): Promise<{ booking: BookingForRequester; replayed: boolean }> {
  const { data, status } = await call<{ booking: BookingForRequester }>(
    `${base(projectId)}/plots/${encodeURIComponent(plotId)}/bookings`,
    {
      method: 'POST',
      auth: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: note && note.trim() ? { note: note.trim() } : {},
    },
  );
  return { booking: data.booking, replayed: status === 200 };
}

/** E12 */
export async function cancelBooking(projectId: string, bookingId: string) {
  const { data } = await call<{ booking: BookingForRequester; changed: boolean }>(
    `${base(projectId)}/bookings/${encodeURIComponent(bookingId)}/cancel`,
    { method: 'POST', auth: true, body: {} },
  );
  return data;
}

/** E18 */
export async function listMyBookings(projectId: string, page = 1, limit = 20) {
  const { data } = await call<{
    bookings: BookingForRequester[]; page: number; limit: number; total: number;
  }>(`${base(projectId)}/bookings/mine${qs({ page, limit })}`, { auth: true });
  return data;
}

// ─── Owner side ──────────────────────────────────────────────────────────────

/** E17 */
export async function listOwnerBookings(
  projectId: string,
  opts: { status?: BookingListStatus; plotId?: string; page?: number; limit?: number } = {},
) {
  const { data } = await call<{
    bookings: BookingForOwner[];
    page: number; limit: number; total: number;
    counts: { pending: number; approved: number };
  }>(
    `${base(projectId)}/bookings${qs({
      status: opts.status, plotId: opts.plotId, page: opts.page, limit: opts.limit,
    })}`,
    { auth: true },
  );
  return data;
}

/** E13 */
export async function approveBooking(projectId: string, bookingId: string) {
  const { data } = await call<{
    booking: BookingForOwner; plot: PlotRef; rejectedCount: number; changed: boolean;
  }>(`${base(projectId)}/bookings/${encodeURIComponent(bookingId)}/approve`, {
    method: 'POST', auth: true, body: {},
  });
  return data;
}

/** E14 */
export async function rejectBooking(projectId: string, bookingId: string, reason?: string) {
  const { data } = await call<{ booking: BookingForOwner; changed: boolean }>(
    `${base(projectId)}/bookings/${encodeURIComponent(bookingId)}/reject`,
    { method: 'POST', auth: true, body: reason && reason.trim() ? { reason: reason.trim() } : {} },
  );
  return data;
}

/** E15 */
export async function releasePlot(projectId: string, plotId: string, expectedStatusVersion?: number) {
  const { data } = await call<{ plot: PlotRef; changed: boolean; releasedBookingId?: string | null }>(
    `${base(projectId)}/plots/${encodeURIComponent(plotId)}/release`,
    {
      method: 'POST', auth: true,
      body: expectedStatusVersion === undefined ? {} : { expectedStatusVersion },
    },
  );
  return data;
}

/** E16 */
export async function markPlotSold(projectId: string, plotId: string, expectedStatusVersion?: number) {
  const { data } = await call<{ plot: PlotRef; changed: boolean; rejectedCount: number }>(
    `${base(projectId)}/plots/${encodeURIComponent(plotId)}/mark-sold`,
    {
      method: 'POST', auth: true,
      body: expectedStatusVersion === undefined ? {} : { expectedStatusVersion },
    },
  );
  return data;
}
