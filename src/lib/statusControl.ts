// statusControl.ts — determines whether the plot status editor is interactive
// or read-only for the current session.
//
// WHY: D11 requires that the status control is hidden on 401/403 for the
// entire session, not just on the failing request. Previous behaviour
// (Phase 1 branch feat/plot-layout-viewer) checked for lastError only
// implicitly via try/catch in the component. A pure function here makes the
// rule explicit, testable in isolation, and impossible to accidentally bypass.

export type StatusControlInput = {
  signedIn: boolean;
  canEditStatus: boolean | null | undefined;
  lastError: 'none' | '401' | '403' | 'network' | '5xx';
};

export type StatusControlMode = 'edit' | 'read-only';

/**
 * Returns 'edit' ONLY when the user is signed in, has explicit edit-status
 * permission, and no authorisation error has occurred this session.
 *
 * ALL other combinations (30 total minus this one = 29) return 'read-only'.
 * This guarantees the control is never shown to anonymous viewers or to users
 * whose session was rejected by the server.
 */
export function statusControlMode(input: StatusControlInput): StatusControlMode {
  if (
    input.signedIn === true &&
    input.canEditStatus === true &&
    input.lastError === 'none'
  ) {
    return 'edit';
  }
  return 'read-only';
}
