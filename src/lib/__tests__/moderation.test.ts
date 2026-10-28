// UGC moderation: pure helpers (design §9, §11.2).
import {
  isHiddenByBlock, buildMessageActions, buildUserActions, isAdminRole, validateReportNote,
  classifyDeleteAccountError, deleteAccountSuccessOutcome, deleteAccountSuccessMessage,
  reportErrorMessage, blockErrorMessage, adminActionErrorMessage, SUPPORT_EMAIL, REPORT_REASONS,
} from '../moderation';

const apiErr = (status: number, body: Record<string, unknown> = {}, message?: string) => ({
  status,
  code: typeof body.error === 'string' ? body.error : undefined,
  data: body,
  message: message ?? (typeof body.message === 'string' ? body.message : String(body.error || '')),
});

describe('isHiddenByBlock', () => {
  const ids = new Set(['b1']);
  it('hides a blocked sender, keeps system notices and others', () => {
    expect(isHiddenByBlock({ messageType: 'text', sender: { id: 'b1' } }, ids)).toBe(true);
    expect(isHiddenByBlock({ messageType: 'system', sender: { id: 'b1' } }, ids)).toBe(false);
    expect(isHiddenByBlock({ messageType: 'text', sender: { id: 'x' } }, ids)).toBe(false);
    expect(isHiddenByBlock({ messageType: 'text', sender: { id: 'b1' } }, new Set())).toBe(false);
  });
});

describe('buildMessageActions', () => {
  it('own ⇒ [delete]', () => {
    expect(buildMessageActions({ isMe: true, canDelete: true, isBlocked: false, messageType: 'text' })).toEqual(['delete']);
  });
  it('other ⇒ [report, block] (+delete when canDelete)', () => {
    expect(buildMessageActions({ isMe: false, canDelete: false, isBlocked: false, messageType: 'text', senderRole: 'agent' })).toEqual(['report', 'block']);
    expect(buildMessageActions({ isMe: false, canDelete: true, isBlocked: false, messageType: 'image', senderRole: 'agent' })).toEqual(['report', 'block', 'delete']);
  });
  it('blocked ⇒ unblock; admin sender ⇒ no block entry', () => {
    expect(buildMessageActions({ isMe: false, canDelete: false, isBlocked: true, messageType: 'text' })).toEqual(['report', 'unblock']);
    expect(buildMessageActions({ isMe: false, canDelete: false, isBlocked: false, messageType: 'text', senderRole: ' Admin ' })).toEqual(['report']);
  });
  it('system / server-generated ⇒ []', () => {
    for (const t of ['system', 'unit_update', 'site_visit', 'project_announcement']) {
      expect(buildMessageActions({ isMe: false, canDelete: true, isBlocked: false, messageType: t })).toEqual([]);
    }
  });
  it('user menu', () => {
    expect(buildUserActions({ isMe: false, role: 'agent', isBlocked: false })).toEqual(['report', 'block']);
    expect(buildUserActions({ isMe: false, role: 'admin', isBlocked: false })).toEqual(['report']);
    expect(buildUserActions({ isMe: true, role: 'agent', isBlocked: false })).toEqual([]);
  });
});

describe('isAdminRole / validateReportNote / reasons', () => {
  it('role pattern', () => {
    expect(isAdminRole(' Admin ')).toBe(true);
    expect(isAdminRole('agent')).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
  });
  it('note: trimmed, ≤500', () => {
    expect(validateReportNote('  hi  ')).toEqual({ ok: true, value: 'hi' });
    expect(validateReportNote('a'.repeat(500)).ok).toBe(true);
    expect(validateReportNote('a'.repeat(501)).ok).toBe(false);
    expect(validateReportNote(`  ${'a'.repeat(500)}  `).ok).toBe(true);
  });
  it('reasons map to the backend enum in the spec order', () => {
    expect(REPORT_REASONS.map(r => r.value)).toEqual(['spam', 'abuse', 'fraud', 'inappropriate', 'other']);
    expect(REPORT_REASONS.map(r => r.label)).toEqual(['Spam', 'Abusive or harassment', 'Fraud or scam', 'Inappropriate or sexual', 'Other']);
  });
});

describe('classifyDeleteAccountError', () => {
  it('200 ⇒ deleted', () => {
    expect(deleteAccountSuccessOutcome({ phoneReleased: true })).toEqual({ kind: 'deleted', phoneReleased: true });
  });
  it('500 DELETION_INCOMPLETE with accountDeleted ⇒ deleted, phoneReleased both ways', () => {
    expect(classifyDeleteAccountError(apiErr(500, { error: 'DELETION_INCOMPLETE', accountDeleted: true, phoneReleased: true })))
      .toEqual({ kind: 'deleted', phoneReleased: true });
    expect(classifyDeleteAccountError(apiErr(500, { error: 'DELETION_INCOMPLETE', accountDeleted: true, phoneReleased: false })))
      .toEqual({ kind: 'deleted', phoneReleased: false });
    expect(deleteAccountSuccessMessage(false)).toMatch(/Cleanup kuch der mein/);
    expect(deleteAccountSuccessMessage(true)).toBe('Aapka account delete ho gaya');
  });
  it('maps every error branch', () => {
    expect(classifyDeleteAccountError(apiErr(403, { error: 'INVALID_MPIN' })).kind).toBe('wrong_mpin');
    const deact = classifyDeleteAccountError(apiErr(403, { error: 'Account is deactivated' }));
    expect(deact.kind).toBe('deactivated');
    expect((deact as { message: string }).message).toContain(SUPPORT_EMAIL);
    const un = classifyDeleteAccountError(apiErr(404, { error: 'Route not found' }));
    expect(un.kind).toBe('unavailable');
    expect((un as { message: string }).message).toContain(SUPPORT_EMAIL);
    expect(classifyDeleteAccountError(apiErr(409, { error: 'LAST_ADMIN' })).kind).toBe('last_admin');
    expect(classifyDeleteAccountError(apiErr(401, { error: 'Not authorized - Invalid token' })).kind).toBe('session');
    expect(classifyDeleteAccountError(apiErr(429, { error: 'x' }, 'Too many requests. Please try again in 60 seconds.')))
      .toEqual({ kind: 'rate_limited', message: 'Too many requests. Please try again in 60 seconds.' });
    expect(classifyDeleteAccountError(new TypeError('Network request failed')).kind).toBe('network');
    expect(classifyDeleteAccountError(apiErr(500, { error: 'DELETION_FAILED' })).kind).toBe('failed');
  });
});

describe('reportErrorMessage / blockErrorMessage / adminActionErrorMessage', () => {
  it('report strings', () => {
    expect(reportErrorMessage(apiErr(400, { error: 'CANNOT_REPORT_SELF' }), 'project')).toBe('Aap apni khud ki listing report nahi kar sakte.');
    expect(reportErrorMessage(apiErr(400, { error: 'CANNOT_REPORT_SELF' }), 'user')).toBe('Aap khud ko report nahi kar sakte.');
    expect(reportErrorMessage(apiErr(400, { error: 'NOT_REPORTABLE' }))).toBe('Isse report nahi kiya ja sakta.');
    expect(reportErrorMessage(apiErr(404, { error: 'NOT_FOUND' }))).toBe('Yeh content ab available nahi hai.');
    expect(reportErrorMessage(apiErr(404, { error: 'Route not found' }))).toBe('Report abhi bheja nahi ja saka. Thodi der baad try karein.');
    expect(reportErrorMessage(apiErr(429, { error: 'x' }, 'Too many requests. Please try again in 60 seconds.'))).toBe('Too many requests. Please try again in 60 seconds.');
    expect(reportErrorMessage(new TypeError('x'))).toBe('Network error. Dobara try karein.');
    expect(reportErrorMessage(apiErr(500, { error: 'Failed to submit report' }))).toBe('Report nahi bhej paye. Dobara try karein.');
  });
  it('block strings incl. L4 limit', () => {
    expect(blockErrorMessage(apiErr(400, { error: 'BLOCK_LIMIT_REACHED' }))).toBe('Aap 500 se zyada log block nahi kar sakte.');
    expect(blockErrorMessage(apiErr(400, { error: 'CANNOT_BLOCK_ADMIN' }))).toBe('Admin ko block nahi kiya ja sakta. Aap report kar sakte hain.');
    expect(blockErrorMessage(apiErr(400, { error: 'CANNOT_BLOCK_SELF' }))).toBe('Aap khud ko block nahi kar sakte.');
    expect(blockErrorMessage(apiErr(404, { error: 'USER_NOT_FOUND' }))).toBe('Yeh user ab available nahi hai.');
    expect(blockErrorMessage(apiErr(404, { error: 'Route not found' }))).toBe('Block feature abhi available nahi hai.');
    expect(blockErrorMessage(apiErr(500, {}), 'unblock')).toBe('Unblock nahi ho paya. Dobara try karein.');
  });
  it('admin strings incl. L6 own report', () => {
    expect(adminActionErrorMessage(apiErr(403, { error: 'CANNOT_REVIEW_OWN' }))).toBe('Apne baare mein report kisi aur admin ko review karne dein.');
    expect(adminActionErrorMessage(apiErr(409, { error: 'ALREADY_REVIEWED' }))).toMatch(/pehle hi/);
    expect(adminActionErrorMessage(apiErr(409, { error: 'LAST_ADMIN' }))).toMatch(/Last active admin/);
    expect(adminActionErrorMessage(apiErr(404, { error: 'TARGET_NOT_FOUND' }))).toMatch(/maujood nahi/);
  });
});
