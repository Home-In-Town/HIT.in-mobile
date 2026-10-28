// T9: the viewer's pure state. (1) "Status badlo" is optimistic: the tap must
// repaint the plot AND the legend counts at once, and a failed PATCH must put
// both back — but must NOT overwrite a newer status a socket refetch brought
// in meanwhile. (2) The entry-point gate: the row/menu item only appears when
// the public layout route can return plots, so it is never a dead end.
import {
  applyOptimisticStatus, rollbackStatus, canShowPlotLayout, normalizePublicLayout, RECT_16x9,
  statusSuccessNotice, statusErrorNotice, feedbackTarget, noticeForPlot, PLOT_NO_PERMISSION,
} from '../plotLayout';

const base = () => normalizePublicLayout({
  plots: [
    { id: 'a', plotNumber: '1', path: RECT_16x9, status: 'available' },
    { id: 'b', plotNumber: '2', path: RECT_16x9, status: 'sold' },
  ],
});

describe('applyOptimisticStatus / rollbackStatus', () => {
  it('sets the status, recomputes counts and returns the previous status', () => {
    const l = base();
    const { layout, previous } = applyOptimisticStatus(l, 'a', 'booked');
    expect(previous).toBe('available');
    expect(layout.plots.find(p => p.id === 'a')!.status).toBe('booked');
    expect(layout.counts).toEqual({ available: 0, booked: 1, sold: 1, onHold: 0, total: 2 });
    // Input is not mutated (React state).
    expect(l.plots[0].status).toBe('available');
  });
  it('unknown plot id → same layout, previous null', () => {
    const l = base();
    const r = applyOptimisticStatus(l, 'zz', 'sold');
    expect(r.layout).toBe(l);
    expect(r.previous).toBeNull();
  });
  it('rollback restores status and counts', () => {
    const { layout, previous } = applyOptimisticStatus(base(), 'a', 'on-hold');
    const back = rollbackStatus(layout, 'a', 'on-hold', previous!);
    expect(back.plots[0].status).toBe('available');
    expect(back.counts).toEqual({ available: 1, booked: 0, sold: 1, onHold: 0, total: 2 });
  });
  it('rollback leaves a newer status from a refetch alone', () => {
    const { layout, previous } = applyOptimisticStatus(base(), 'a', 'booked');
    // A socket refetch landed before the PATCH failed and says "sold".
    const refetched = applyOptimisticStatus(layout, 'a', 'sold').layout;
    const after = rollbackStatus(refetched, 'a', 'booked', previous!);
    expect(after).toBe(refetched);
    expect(after.plots[0].status).toBe('sold');
  });
});

// B1: the sheet is an RN Modal (own Android window), so the root toast is
// hidden while it is open. Status results for the open plot must go to the
// in-sheet notice; the toast is only for when that sheet is closed.
describe('status feedback notice', () => {
  it('success names the plot and the confirmed status', () => {
    expect(statusSuccessNotice('a', '12', 'Booked')).toEqual({ plotId: 'a', kind: 'success', message: 'Plot 12: Booked' });
    expect(statusSuccessNotice('a', '', 'Sold').message).toBe('Plot ?: Sold');
  });
  it('403 always shows the fixed permission text, no reload', () => {
    const r = statusErrorNotice('a', 403, 'Forbidden');
    expect(r.notice).toEqual({ plotId: 'a', kind: 'error', message: PLOT_NO_PERMISSION });
    expect(PLOT_NO_PERMISSION).toBe('Is project ka status badalne ki permission nahi');
    expect(r.reload).toBe(false);
  });
  it('409 / 404 keep the server message (or a default) and ask for a reload', () => {
    expect(statusErrorNotice('a', 409, 'Plot is not saved')).toEqual({ notice: { plotId: 'a', kind: 'error', message: 'Plot is not saved' }, reload: true });
    expect(statusErrorNotice('a', 404, '  ')).toEqual({ notice: { plotId: 'a', kind: 'error', message: 'Plot changed, reloading' }, reload: true });
  });
  it('network / other errors: server message or default, no reload', () => {
    expect(statusErrorNotice('a', 0, null)).toEqual({ notice: { plotId: 'a', kind: 'error', message: 'Could not update status' }, reload: false });
    expect(statusErrorNotice('a', 500, 'Server error').notice.message).toBe('Server error');
  });
  it('feedbackTarget: sheet only while that same plot is open', () => {
    expect(feedbackTarget('a', 'a')).toBe('sheet');
    expect(feedbackTarget('b', 'a')).toBe('toast');
    expect(feedbackTarget(null, 'a')).toBe('toast');
  });
  it('noticeForPlot: a notice never leaks into another plot\'s sheet', () => {
    const n = statusSuccessNotice('a', '1', 'Sold');
    expect(noticeForPlot(n, 'a')).toBe(n);
    expect(noticeForPlot(n, 'b')).toBeNull();
    expect(noticeForPlot(null, 'a')).toBeNull();
    expect(noticeForPlot(n, null)).toBeNull();
  });
});

describe('canShowPlotLayout', () => {
  it('needs published + slug + at least one saved plot', () => {
    expect(canShowPlotLayout({ isPublished: true, slug: 'gv', layoutPlotCount: 3 })).toBe(true);
    expect(canShowPlotLayout({ isPublished: false, slug: 'gv', layoutPlotCount: 3 })).toBe(false);
    expect(canShowPlotLayout({ isPublished: true, slug: '  ', layoutPlotCount: 3 })).toBe(false);
    expect(canShowPlotLayout({ isPublished: true, slug: 'gv', layoutPlotCount: 0 })).toBe(false);
    expect(canShowPlotLayout({ isPublished: true, slug: 'gv' })).toBe(false);
    expect(canShowPlotLayout(null)).toBe(false);
  });
});
