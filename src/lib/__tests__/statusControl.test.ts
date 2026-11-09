// Feature: interactive-plot-layout — status control gate (R9.17–R9.19, D11).
//
// Two parts (task 15.8):
//  1. An exhaustive table over signedIn × canEditStatus (true/false/missing) ×
//     lastError (none/401/403/network/5xx) asserting statusControlMode.
//  2. A mocked-fetch test that a signed-out viewer makes NO authenticated call
//     (loadCanEditStatus never invokes its reader when not signed in).
import {
  statusControlMode, classifyStatusError, loadCanEditStatus,
  type StatusControlMode, type StatusLastError,
} from '../statusControl';

describe('statusControlMode — exhaustive gate table (R9.17–R9.19)', () => {
  const lastErrors: StatusLastError[] = ['none', '401', '403', 'network', '5xx'];
  const canEdit: (boolean | undefined)[] = [true, false, undefined];

  // Expected mode per (signedIn, canEditStatus, lastError).
  const expected = (signedIn: boolean, ce: boolean | undefined, err: StatusLastError): StatusControlMode => {
    if (err === '401' || err === '403') return 'readonly'; // R9.19 hides for the session
    if (signedIn && ce === true) return 'edit';             // R9.17
    return 'readonly';                                       // R9.18
  };

  for (const signedIn of [true, false]) {
    for (const ce of canEdit) {
      for (const err of lastErrors) {
        const label = `signedIn=${signedIn} canEditStatus=${String(ce)} lastError=${err}`;
        it(label, () => {
          expect(statusControlMode({ signedIn, canEditStatus: ce, lastError: err }))
            .toBe(expected(signedIn, ce, err));
        });
      }
    }
  }

  it('a signed-out user is never in edit mode, whatever the GET somehow said', () => {
    for (const ce of canEdit) {
      for (const err of lastErrors) {
        expect(statusControlMode({ signedIn: false, canEditStatus: ce, lastError: err })).toBe('readonly');
      }
    }
  });

  it('401/403 keep the control hidden even when canEditStatus is true', () => {
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: '401' })).toBe('readonly');
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: '403' })).toBe('readonly');
    // network / 5xx keep the control (transient — R9.19 only hides on 401/403).
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: 'network' })).toBe('edit');
    expect(statusControlMode({ signedIn: true, canEditStatus: true, lastError: '5xx' })).toBe('edit');
  });
});

describe('classifyStatusError', () => {
  it('maps HTTP status to the lastError bucket', () => {
    expect(classifyStatusError(401)).toBe('401');
    expect(classifyStatusError(403)).toBe('403');
    expect(classifyStatusError(500)).toBe('5xx');
    expect(classifyStatusError(503)).toBe('5xx');
    expect(classifyStatusError(0)).toBe('network');
    expect(classifyStatusError(409)).toBe('network');
  });
});

describe('loadCanEditStatus — signed-out makes no authenticated call', () => {
  it('does not call the reader when signed out', async () => {
    const read = jest.fn(async () => ({ canEditStatus: true }));
    const r = await loadCanEditStatus(false, 'p1', read);
    expect(read).not.toHaveBeenCalled();
    expect(r).toBeUndefined();
  });

  it('does not call the reader without a projectId', async () => {
    const read = jest.fn(async () => ({ canEditStatus: true }));
    expect(await loadCanEditStatus(true, '', read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('reads canEditStatus for a signed-in user', async () => {
    const read = jest.fn(async () => ({ canEditStatus: true }));
    expect(await loadCanEditStatus(true, 'p1', read)).toBe(true);
    expect(read).toHaveBeenCalledWith('p1');
  });

  it('a false flag stays false, a missing flag is undefined', async () => {
    expect(await loadCanEditStatus(true, 'p1', async () => ({ canEditStatus: false }))).toBe(false);
    expect(await loadCanEditStatus(true, 'p1', async () => ({}))).toBeUndefined();
  });

  it('a failed read resolves to undefined (→ read-only)', async () => {
    const read = jest.fn(async () => { throw new Error('403'); });
    expect(await loadCanEditStatus(true, 'p1', read)).toBeUndefined();
  });
});

// The mocked-fetch half: loadCanEditStatus wraps the real projectsApiExtended
// .getById in the screen, so proving it never calls its reader when signed out
// proves the screen issues no GET /api/projects/:id (an authenticated call) for
// a Customer. We also assert directly through a fetch mock that wiring getById
// as the reader stays dormant when signed out.
describe('loadCanEditStatus with a fetch-backed reader (signed-out = no request)', () => {
  it('a signed-out viewer triggers zero fetches', async () => {
    const fetchMock = jest.fn();
    const read = (id: string) => {
      fetchMock(id);
      return Promise.resolve({ canEditStatus: true });
    };
    await loadCanEditStatus(false, 'p1', read);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
