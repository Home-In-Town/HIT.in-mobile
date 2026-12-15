// plotStatusApi.ts — PATCH /projects/:id/plots/:plotId/status and how its
// response is classified for PlotDetailSheet.
//
// WHY a pure helper: the sheet used to treat every non-OK response alike (any
// 4xx became lastError 'network', which hid the status control) and read
// `data.status`, which the backend never sends. Keeping the mapping here makes
// each HTTP outcome testable without rendering the sheet.
import type { PlotStatus } from '../types/plots';

// Backend summarizeUnits() shape; `onHold` is camelCase, unlike PlotStatus.
export type ServerPlotCounts = {
  available: number;
  booked: number;
  sold: number;
  onHold: number;
  total?: number;
};

export type PlotStatusResult =
  | { kind: 'ok'; status: PlotStatus; counts: ServerPlotCounts | null }
  | { kind: 'auth'; code: '401' | '403' }
  | { kind: 'conflict' }
  | { kind: 'client'; message: string }
  | { kind: 'server' }
  | { kind: 'network' };

export async function patchPlotStatus(args: {
  baseUrl: string;
  projectId: string;
  plotId: string;
  status: PlotStatus;
  token: string | null;
  fetchImpl?: typeof fetch;
}): Promise<PlotStatusResult> {
  const doFetch = args.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(
      `${args.baseUrl}/projects/${args.projectId}/plots/${args.plotId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(args.token ? { Authorization: `Bearer ${args.token}` } : {}),
        },
        body: JSON.stringify({ status: args.status }),
      },
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.status === 401 || res.status === 403) {
    return { kind: 'auth', code: res.status === 401 ? '401' : '403' };
  }
  if (res.status === 409) return { kind: 'conflict' };
  if (res.status >= 500) return { kind: 'server' };
  if (!res.ok) {
    let message = 'Could not update status.';
    try {
      const body = await res.json();
      if (typeof body?.message === 'string') message = body.message;
    } catch {
      // non-JSON error body: keep the generic message
    }
    return { kind: 'client', message };
  }
  try {
    const data = await res.json();
    // Backend answers { plot: { status }, counts, changed }. No `?? newStatus`
    // fallback: a response without plot.status is not a confirmed change.
    const status = data?.plot?.status as PlotStatus | undefined;
    if (!status) return { kind: 'server' };
    return { kind: 'ok', status, counts: data?.counts ?? null };
  } catch {
    return { kind: 'server' };
  }
}

// Legend on the screen is keyed by PlotStatus ('on-hold'), the server by onHold.
export function toLegendCounts(c: ServerPlotCounts): Record<PlotStatus, number> {
  return {
    available: c.available ?? 0,
    booked: c.booked ?? 0,
    sold: c.sold ?? 0,
    'on-hold': c.onHold ?? 0,
  };
}
