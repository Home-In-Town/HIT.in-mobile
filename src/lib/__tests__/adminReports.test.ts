// UGC moderation: admin Reports availability, query and detail reducer (§9.8).
import {
  adminActionsFor, adminReportsQuery, hasMorePages, adminDetailReducer, initialAdminDetailState,
  adminSuccessMessage, ADMIN_CONFIRM_TEXT, STATUS_CHIPS, ReportDTO, LiveTarget,
} from '../moderation';

function report(p: Partial<ReportDTO> = {}): ReportDTO {
  return {
    id: 'r1', targetType: 'group_message', targetId: 't1', roomId: 'room', sessionId: null, reason: 'spam',
    note: '', status: 'open', actionTaken: null, actionNote: '', createdAt: '2026-10-27T00:00:00Z', reviewedAt: null,
    reporter: { id: 'rep', name: 'R', role: 'agent' },
    targetUser: { id: 'bad', name: 'B', role: 'agent', isActive: true },
    reviewedBy: null, contentSnapshot: { text: 'hi' }, ...p,
  };
}

describe('adminActionsFor', () => {
  const live: LiveTarget = { exists: true, deleted: false };
  it('message report: dismiss + delete + deactivate', () => {
    expect(adminActionsFor(report(), live, 'me')).toEqual(['dismiss', 'delete_message', 'deactivate_user']);
  });
  it('deleted / missing message: no delete_message', () => {
    expect(adminActionsFor(report(), { exists: true, deleted: true }, 'me')).not.toContain('delete_message');
    expect(adminActionsFor(report(), { exists: false }, 'me')).not.toContain('delete_message');
  });
  it('inactive target user: no deactivate', () => {
    expect(adminActionsFor(report({ targetUser: { id: 'bad', name: 'B', isActive: false } }), live, 'me')).not.toContain('deactivate_user');
    expect(adminActionsFor(report({ targetType: 'user', targetUser: { id: 'bad', name: 'B', isActive: true } }), { exists: true, isActive: false }, 'me'))
      .toEqual(['dismiss']);
  });
  it('project: unpublish only when published', () => {
    const r = report({ targetType: 'project' });
    expect(adminActionsFor(r, { exists: true, status: 'published' }, 'me')).toEqual(['dismiss', 'deactivate_user', 'unpublish_project']);
    expect(adminActionsFor(r, { exists: true, status: 'draft' }, 'me')).toEqual(['dismiss', 'deactivate_user']);
  });
  it('closed report ⇒ none; report about me (L6) ⇒ none', () => {
    expect(adminActionsFor(report({ status: 'dismissed' }), live, 'me')).toEqual([]);
    expect(adminActionsFor(report({ targetUser: { id: 'me', name: 'Me', isActive: true } }), live, 'me')).toEqual([]);
  });
});

describe('query / pagination / text', () => {
  it('status chip → query param', () => {
    expect(STATUS_CHIPS.map(c => c.key)).toEqual(['open', 'actioned', 'dismissed']);
    expect(adminReportsQuery('open', 1)).toBe('?status=open&page=1&limit=20');
    expect(adminReportsQuery('dismissed', 3)).toBe('?status=dismissed&page=3&limit=20');
    expect(adminReportsQuery('actioned', 0)).toBe('?status=actioned&page=1&limit=20');
  });
  it('hasMorePages', () => {
    expect(hasMorePages(1, 20, 21)).toBe(true);
    expect(hasMorePages(2, 20, 40)).toBe(false);
  });
  it('L3 line on Unpublish; success text with cascade', () => {
    expect(ADMIN_CONFIRM_TEXT.unpublish_project).toContain('Groups mein share kiye gaye property cards rehte hain');
    expect(adminSuccessMessage('dismiss', 0)).toBe('Report dismiss kar diya');
    expect(adminSuccessMessage('delete_message', 2)).toBe('Action ho gaya · 2 aur reports bhi close hui');
  });
});

describe('adminDetailReducer', () => {
  it('ask → confirm; cancel → view with no status', () => {
    const a = adminDetailReducer(initialAdminDetailState, { type: 'ask', action: 'dismiss' });
    expect(a).toEqual({ step: 'confirm', pending: 'dismiss', status: null });
    expect(adminDetailReducer(a, { type: 'cancel' })).toEqual({ step: 'view', pending: null, status: null });
  });
  it('confirm ignored in view and sending (no double submit)', () => {
    expect(adminDetailReducer(initialAdminDetailState, { type: 'confirm' })).toBe(initialAdminDetailState);
    const sending = adminDetailReducer(adminDetailReducer(initialAdminDetailState, { type: 'ask', action: 'dismiss' }), { type: 'confirm' });
    expect(sending.step).toBe('sending');
    expect(adminDetailReducer(sending, { type: 'confirm' })).toBe(sending);
  });
  it('succeeded / failed → view with status; reset clears', () => {
    const ok = adminDetailReducer({ step: 'sending', pending: 'dismiss', status: null }, { type: 'succeeded', message: 'done' });
    expect(ok).toEqual({ step: 'view', pending: null, status: { kind: 'success', message: 'done' } });
    const bad = adminDetailReducer({ step: 'sending', pending: 'dismiss', status: null }, { type: 'failed', message: 'no' });
    expect(bad).toEqual({ step: 'view', pending: null, status: { kind: 'error', message: 'no' } });
    expect(adminDetailReducer(bad, { type: 'reset' })).toEqual(initialAdminDetailState);
  });
});
