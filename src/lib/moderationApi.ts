// UGC moderation: API client for reports, blocks, admin reports and account
// deletion (backend branch feat/ugc-report-block, design §4.1).
//
// Kept out of api.ts on purpose: feat/plot-layout-viewer modifies api.ts, so
// this change only adds `export` to authHeaders / handleResponse there and puts
// every new call here. None of these routes exist on today's production
// backend; callers degrade on isEndpointMissing (the server's generic
// `{ error: 'Route not found' }` 404) instead of crashing.

import { API_URL, authHeaders, handleResponse } from './api';
import type {
  ReportReason, ReportTargetType, ReportAction, ReportStatus, ReportDTO, LiveTarget,
} from './moderation';

export type { ReportReason, ReportTargetType, ReportAction, ReportStatus, ReportDTO, LiveTarget } from './moderation';
export { isEndpointMissing, isNetworkError } from './moderation';

export interface BlockEntry {
  userId: string;
  name: string;
  role: string;
  companyName: string;
  createdAt: string | null;
}

export type DeleteAccountResult = { deleted: true; alreadyDeleted: boolean; phoneReleased: boolean };

export interface CreateReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  note?: string;
  roomId?: string;
  sessionId?: string;
}

export const reportsApi = {
  /** 201 (new) and 200 (duplicate, idempotent) both resolve. */
  async create(input: CreateReportInput): Promise<{ report: { id: string; status: ReportStatus }; duplicate: boolean }> {
    const body: Record<string, string> = {
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      note: input.note || '',
    };
    if (input.roomId) body.roomId = input.roomId;
    if (input.sessionId) body.sessionId = input.sessionId;
    const r = await fetch(`${API_URL}/reports`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify(body) });
    const data = await handleResponse<{ report?: { id?: string; status?: ReportStatus }; duplicate?: boolean }>(r);
    return {
      report: { id: String(data?.report?.id || ''), status: data?.report?.status || 'open' },
      duplicate: !!data?.duplicate,
    };
  },
};

function toBlockEntry(b: Partial<BlockEntry> | null | undefined): BlockEntry {
  return {
    userId: String(b?.userId || ''),
    name: b?.name || '',
    role: b?.role || '',
    companyName: b?.companyName || '',
    createdAt: b?.createdAt || null,
  };
}

export const blocksApi = {
  async list(): Promise<BlockEntry[]> {
    const r = await fetch(`${API_URL}/blocks`, { headers: await authHeaders() });
    const data = await handleResponse<{ blocks?: Partial<BlockEntry>[] }>(r);
    return (data?.blocks || []).map(toBlockEntry).filter(b => !!b.userId);
  },
  async block(userId: string): Promise<{ created: boolean; createdAt: string | null }> {
    const r = await fetch(`${API_URL}/blocks`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ userId }) });
    const data = await handleResponse<{ block?: { createdAt?: string | null }; created?: boolean }>(r);
    return { created: !!data?.created, createdAt: data?.block?.createdAt || null };
  },
  async unblock(userId: string): Promise<{ removed: boolean }> {
    const r = await fetch(`${API_URL}/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: await authHeaders() });
    const data = await handleResponse<{ removed?: boolean }>(r);
    return { removed: !!data?.removed };
  },
};

export const adminReportsApi = {
  async list(query: string): Promise<{ reports: ReportDTO[]; page: number; limit: number; total: number }> {
    const r = await fetch(`${API_URL}/admin/reports${query}`, { headers: await authHeaders() });
    const data = await handleResponse<{ reports?: ReportDTO[]; page?: number; limit?: number; total?: number }>(r);
    return {
      reports: data?.reports || [],
      page: Number(data?.page) || 1,
      limit: Number(data?.limit) || 20,
      total: Number(data?.total) || 0,
    };
  },
  async get(id: string): Promise<{ report: ReportDTO; liveTarget: LiveTarget | null; openReportsForTarget: number }> {
    const r = await fetch(`${API_URL}/admin/reports/${encodeURIComponent(id)}`, { headers: await authHeaders() });
    const data = await handleResponse<{ report: ReportDTO; liveTarget?: LiveTarget | null; openReportsForTarget?: number }>(r);
    return { report: data.report, liveTarget: data?.liveTarget || null, openReportsForTarget: Number(data?.openReportsForTarget) || 0 };
  },
  async act(id: string, action: ReportAction, note?: string): Promise<{ report: ReportDTO; cascaded: number }> {
    const body: Record<string, string> = { action };
    if (note && note.trim()) body.note = note.trim();
    const r = await fetch(`${API_URL}/admin/reports/${encodeURIComponent(id)}`, { method: 'PATCH', headers: await authHeaders(), body: JSON.stringify(body) });
    const data = await handleResponse<{ report: ReportDTO; cascaded?: number }>(r);
    return { report: data.report, cascaded: Number(data?.cascaded) || 0 };
  },
};

export const accountApi = {
  /**
   * POST /auth/delete-account { mpin }. `authFlow` so a 401/403 here (wrong
   * MPIN, dead token) never fires the global session-expired logout in the
   * middle of the flow — the screen decides what each answer means.
   */
  async deleteAccount(mpin: string): Promise<DeleteAccountResult> {
    const r = await fetch(`${API_URL}/auth/delete-account`, { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ mpin }) });
    const data = await handleResponse<Partial<DeleteAccountResult>>(r, { authFlow: true });
    return { deleted: true, alreadyDeleted: !!data?.alreadyDeleted, phoneReleased: data?.phoneReleased !== false };
  },
};
