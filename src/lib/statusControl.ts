// statusControlMode — whether the plot detail sheet shows the status control
// (interactive-plot-layout R9.17–R9.19, decision D11).
//
// The Public_Plot_Page on the web is read-only for everyone (R9.16). Only the
// HIT_Mobile viewer may edit, and only for a signed-in user whose project GET
// returned canEditStatus: true. A Customer (signed out, or canEditStatus false)
// sees the sheet read-only with NO control (R9.18).
//
// WHY a pure function: the gate is small but has an easy-to-get-wrong matrix
// (signed-in × canEditStatus × last error). Testing it in isolation (15.8)
// pins every cell; the sheet just renders what this returns.
//
// lastError is the result of the LAST status PATCH this session:
//  - 401 / 403: the server refused the edit, so hide the control for the rest
//    of the session (R9.19) even though canEditStatus said yes — the token may
//    have expired or the role changed under us.
//  - network / 5xx: a transient failure. Keep the control; the user retries.
//  - none: no failure yet.

export type StatusLastError = 'none' | '401' | '403' | 'network' | '5xx';
export type StatusControlMode = 'edit' | 'readonly';

export interface StatusControlInput {
  /** A session token exists (the user is signed in). */
  signedIn: boolean;
  /**
   * canEditStatus from GET /api/projects/:projectId for this user+project.
   * `undefined` = the GET has not answered, or failed, or was never made
   * (signed out). A missing/unknown value is treated as NOT allowed (R9.18):
   * the PATCH is the real boundary, so a hidden control never loses an edit.
   */
  canEditStatus: boolean | undefined;
  /** The last status PATCH outcome this session. */
  lastError: StatusLastError;
}

export function statusControlMode(input: StatusControlInput): StatusControlMode {
  const { signedIn, canEditStatus, lastError } = input;
  // R9.19: a 401/403 this session hides the control for good, whatever the GET said.
  if (lastError === '401' || lastError === '403') return 'readonly';
  // R9.17: signed in AND explicitly allowed → edit. Everything else read-only (R9.18).
  if (signedIn && canEditStatus === true) return 'edit';
  return 'readonly';
}

/** An HTTP status → the StatusLastError bucket statusControlMode expects. */
export function classifyStatusError(httpStatus: number): StatusLastError {
  if (httpStatus === 401) return '401';
  if (httpStatus === 403) return '403';
  if (httpStatus >= 500) return '5xx';
  return 'network'; // 0 (offline/abort) and any other non-2xx we keep retryable
}

/**
 * Read canEditStatus for a project — but ONLY when the user is signed in
 * (R9.9: the Customer_Viewer makes no authenticated layout calls; the one
 * exception is a signed-in user reading canEditStatus). A signed-out viewer
 * resolves to `undefined` WITHOUT calling `read`, so no authenticated request
 * leaves the device. A failed read also resolves to `undefined` (→ read-only),
 * since the PATCH is the real boundary.
 *
 * `read` is injected (projectsApiExtended.getById in the screen) so this stays
 * unit-testable with a fetch mock.
 */
export async function loadCanEditStatus(
  signedIn: boolean,
  projectId: string,
  read: (id: string) => Promise<{ canEditStatus?: boolean | null }>,
): Promise<boolean | undefined> {
  if (!signedIn || !projectId) return undefined;
  try {
    const p = await read(projectId);
    return typeof p.canEditStatus === 'boolean' ? p.canEditStatus : undefined;
  } catch {
    return undefined;
  }
}
