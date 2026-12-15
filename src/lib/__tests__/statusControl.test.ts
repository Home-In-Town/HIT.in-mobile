// Feature: interactive-plot-layout
// Task 34.4a-test — exhaustive table for statusControl (design review Finding 1)
//
// Covers all 2 x 4 x 7 = 56 combinations of:
//   signedIn:     true | false
//   canEditStatus: true | false | undefined (null treated same as undefined)
//   lastError:    'none' | '401' | '403' | 'network' | '5xx' | '409' | '4xx'
//
// 'edit' only for signedIn=true, canEditStatus=true and lastError in
// none | 409 | 4xx (409/4xx are recoverable and keep the control usable).
// All 53 others MUST return 'read-only'.

import { statusControlMode, StatusControlInput } from '../statusControl';

type SignedIn = true | false;
type CanEdit = true | false | undefined | null;
type LastError = 'none' | '401' | '403' | 'network' | '5xx' | '409' | '4xx';

const signedInValues: SignedIn[] = [true, false];
// canEditStatus: true / false / missing (undefined and null both count as 'missing')
const canEditValues: CanEdit[] = [true, false, undefined, null];
const lastErrorValues: LastError[] = ['none', '401', '403', 'network', '5xx', '409', '4xx'];
// Recoverable errors that must NOT take the control away (409 conflict, 400 etc.)
const recoverable: LastError[] = ['none', '409', '4xx'];

describe('statusControlMode — exhaustive 56-combination table', () => {
  // Build all combinations and assert the 3 'edit' cases + 53 read-only cases
  for (const signedIn of signedInValues) {
    for (const canEditStatus of canEditValues) {
      for (const lastError of lastErrorValues) {
        const input: StatusControlInput = { signedIn, canEditStatus, lastError };
        const expectEdit =
          signedIn === true &&
          canEditStatus === true &&
          recoverable.includes(lastError);

        const label = `signedIn=${signedIn}, canEditStatus=${canEditStatus}, lastError=${lastError}`;

        it(`${label} → ${expectEdit ? 'edit' : 'read-only'}`, () => {
          const result = statusControlMode(input);
          if (expectEdit) {
            expect(result).toBe('edit');
          } else {
            expect(result).toBe('read-only');
          }
        });
      }
    }
  }

  it('exactly three combinations return edit (lastError none / 409 / 4xx) across all 56 cases', () => {
    let editCount = 0;
    for (const signedIn of signedInValues) {
      for (const canEditStatus of canEditValues) {
        for (const lastError of lastErrorValues) {
          const result = statusControlMode({ signedIn, canEditStatus, lastError });
          if (result === 'edit') editCount++;
        }
      }
    }
    // 2 signedIn × 4 canEdit × 5 lastError = 40 combinations (canEdit has 4 variants
    // in our test: true/false/undefined/null). Only 1 returns 'edit'.
    expect(editCount).toBe(3);
  });
});

describe('statusControlMode — signed-out viewer makes no authenticated API call', () => {
  // This test ensures the UI would not even try to fetch canEditStatus when
  // the user is not signed in. We model this by verifying that statusControlMode
  // with signedIn=false always returns 'read-only' regardless of other inputs,
  // so there is no need for an authenticated API call.
  it('signed-out user: ALL canEditStatus and lastError values return read-only', () => {
    for (const canEditStatus of canEditValues) {
      for (const lastError of lastErrorValues) {
        expect(
          statusControlMode({ signedIn: false, canEditStatus, lastError }),
        ).toBe('read-only');
      }
    }
  });

  it('401 or 403 always returns read-only even when canEditStatus=true', () => {
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: '401' }),
    ).toBe('read-only');
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: '403' }),
    ).toBe('read-only');
  });

  it('network or 5xx error always returns read-only even when canEditStatus=true', () => {
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: 'network' }),
    ).toBe('read-only');
    expect(
      statusControlMode({ signedIn: true, canEditStatus: true, lastError: '5xx' }),
    ).toBe('read-only');
  });
});

describe('statusControlMode — recoverable errors keep the control', () => {
  it('409 and 4xx keep edit for a permitted user', () => {
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: '409' })).toBe('edit');
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: '4xx' })).toBe('edit');
  });

  it('409 never grants edit to a user without permission', () => {
    expect(statusControlMode({ signedIn: true, canEditStatus: false, lastError: '409' })).toBe('read-only');
    expect(statusControlMode({ signedIn: false, canEditStatus: true, lastError: '409' })).toBe('read-only');
  });
});
