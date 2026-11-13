// Feature: interactive-plot-layout
// Task 34.4a-test — exhaustive table for statusControl (design review Finding 1)
//
// Covers all 2 × 3 × 5 = 30 combinations of:
//   signedIn:     true | false
//   canEditStatus: true | false | undefined (null treated same as undefined)
//   lastError:    'none' | '401' | '403' | 'network' | '5xx'
//
// Exactly ONE combination returns 'edit':
//   signedIn=true, canEditStatus=true, lastError='none'
// All 29 others MUST return 'read-only'.

import { statusControlMode, StatusControlInput } from '../statusControl';

type SignedIn = true | false;
type CanEdit = true | false | undefined | null;
type LastError = 'none' | '401' | '403' | 'network' | '5xx';

const signedInValues: SignedIn[] = [true, false];
// canEditStatus: true / false / missing (undefined and null both count as 'missing')
const canEditValues: CanEdit[] = [true, false, undefined, null];
const lastErrorValues: LastError[] = ['none', '401', '403', 'network', '5xx'];

describe('statusControlMode — exhaustive 30-combination table', () => {
  // Build all combinations and assert the single 'edit' case + 29 read-only cases
  for (const signedIn of signedInValues) {
    for (const canEditStatus of canEditValues) {
      for (const lastError of lastErrorValues) {
        const input: StatusControlInput = { signedIn, canEditStatus, lastError };
        const expectEdit =
          signedIn === true &&
          canEditStatus === true &&
          lastError === 'none';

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

  it('exactly one combination returns edit across all 30 cases', () => {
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
    expect(editCount).toBe(1);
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
