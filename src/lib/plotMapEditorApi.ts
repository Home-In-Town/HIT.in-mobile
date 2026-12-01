// Layout Editor REST wrappers (design 5.2: E4-E10, E25, E26). All Bearer, all
// through plotMapApi.call so errors are PlotMapError {status, code, ...}.
//
// WHY nothing here is reachable from a mount effect: the owner screen only reads
// (E5/E6/E2) on load. Every function below is a write and is called from a button
// handler behind a busy flag, so merely opening the editor can never regenerate,
// publish or discard a live layout.
import { PlotMapError, base, call } from './plotMapApi';
import type {
  GenerateResponse,
  GetLayoutResponse,
  ListLayoutsResponse,
  PlotEdit,
  PlotEditResponse,
  PublishResponse,
} from '../types/plotmapEditor';

const LONG_TIMEOUT_MS = 60_000;

const layoutPath = (projectId: string, layoutId: string) =>
  `${base(projectId)}/layouts/${encodeURIComponent(layoutId)}`;

// The server CASes on expectedVersion; a missing or fractional value would be a
// client bug, so fail here instead of sending a request that can only 400.
function assertVersion(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new PlotMapError('expectedVersion must be an integer', 400, 'INVALID_BODY', null, null);
  }
  return v;
}

/** E4. Only `imageKey` per sheet: `pdfPage` is never sent (PDF is not supported in v1). */
export async function generateLayout(projectId: string, imageKeys: string[]): Promise<GenerateResponse> {
  const { data } = await call<GenerateResponse>(`${base(projectId)}/generate`, {
    method: 'POST',
    auth: true,
    timeoutMs: LONG_TIMEOUT_MS,
    body: { sheets: imageKeys.map((imageKey) => ({ imageKey })) },
  });
  return data;
}

/** E5 */
export async function listLayouts(projectId: string): Promise<ListLayoutsResponse> {
  const { data } = await call<ListLayoutsResponse>(`${base(projectId)}/layouts`, { auth: true });
  return data;
}

/** E6. A read, also on a failed or published layout. */
export async function getLayout(projectId: string, layoutId: string): Promise<GetLayoutResponse> {
  const { data } = await call<GetLayoutResponse>(layoutPath(projectId, layoutId), { auth: true });
  return data;
}

/** E7 */
export async function cancelLayout(projectId: string, layoutId: string): Promise<{ changed?: boolean }> {
  const { data } = await call<{ changed?: boolean }>(`${layoutPath(projectId, layoutId)}/cancel`, {
    method: 'POST', auth: true, body: {},
  });
  return data;
}

/** E8. Exactly one of number | deleted | kind | area(+areaUnit), plus expectedVersion. */
export async function editPlot(
  projectId: string,
  layoutId: string,
  plotId: string,
  edit: PlotEdit,
  expectedVersion: number,
): Promise<PlotEditResponse> {
  const version = assertVersion(expectedVersion);
  let body: Record<string, unknown>;
  if ('number' in edit) body = { number: edit.number };
  else if ('deleted' in edit) body = { deleted: true };
  else if ('kind' in edit) body = { kind: edit.kind };
  else body = edit.areaUnit ? { area: edit.area, areaUnit: edit.areaUnit } : { area: edit.area };
  const { data } = await call<PlotEditResponse>(
    `${layoutPath(projectId, layoutId)}/plots/${encodeURIComponent(plotId)}`,
    { method: 'PATCH', auth: true, body: { ...body, expectedVersion: version } },
  );
  return data;
}

/** E9. `expectedVersion` is always an integer. 60 s because publish carries bookings over. */
export async function publishLayout(
  projectId: string,
  layoutId: string,
  expectedVersion: number,
): Promise<PublishResponse> {
  const { data } = await call<PublishResponse>(`${layoutPath(projectId, layoutId)}/publish`, {
    method: 'POST',
    auth: true,
    timeoutMs: LONG_TIMEOUT_MS,
    body: { expectedVersion: assertVersion(expectedVersion) },
  });
  return data;
}

/** E10. Draft only. */
export async function discardLayout(projectId: string, layoutId: string): Promise<{ deleted?: boolean }> {
  const { data } = await call<{ deleted?: boolean }>(layoutPath(projectId, layoutId), {
    method: 'DELETE', auth: true,
  });
  return data;
}

/** E25. Body `{}`; allowed while `generating` or `review`. */
export async function retrySheet(
  projectId: string,
  layoutId: string,
  idx: number,
): Promise<{ sheet?: { idx: number; state?: string }; runId?: string }> {
  const { data } = await call<{ sheet?: { idx: number; state?: string }; runId?: string }>(
    `${layoutPath(projectId, layoutId)}/sheets/${encodeURIComponent(String(idx))}/retry`,
    { method: 'POST', auth: true, body: {} },
  );
  return data;
}

/** E26. No body and no expectedVersion (the server ignores it). `review` state only. */
export async function removeSheet(projectId: string, layoutId: string, idx: number) {
  const { data } = await call<{ removed?: boolean; layout?: { version: number } }>(
    `${layoutPath(projectId, layoutId)}/sheets/${encodeURIComponent(String(idx))}`,
    { method: 'DELETE', auth: true },
  );
  return data;
}
