// UGC moderation: ModerationSheet state machine (design §9.5).
import { moderationSheetReducer, initialModerationSheetState, ModerationSheetState } from '../moderation';

describe('moderationSheetReducer', () => {
  const open = (): ModerationSheetState => moderationSheetReducer(initialModerationSheetState, { type: 'open', mode: 'report' });

  it("open('report') → report/idle", () => {
    expect(open()).toMatchObject({ mode: 'report', phase: 'idle', error: null });
  });

  it('submit → sending; a second submit is a no-op', () => {
    const s1 = moderationSheetReducer(open(), { type: 'submit' });
    expect(s1.phase).toBe('sending');
    expect(moderationSheetReducer(s1, { type: 'submit' })).toBe(s1);
  });

  it('failed keeps mode, reason and note', () => {
    let s = moderationSheetReducer(open(), { type: 'setReason', reason: 'fraud' });
    s = moderationSheetReducer(s, { type: 'setNote', note: 'scam call' });
    s = moderationSheetReducer(s, { type: 'submit' });
    s = moderationSheetReducer(s, { type: 'failed', message: 'nope' });
    expect(s).toMatchObject({ mode: 'report', phase: 'error', error: 'nope', reason: 'fraud', note: 'scam call' });
    // retry is allowed again
    expect(moderationSheetReducer(s, { type: 'submit' }).phase).toBe('sending');
  });

  it('succeeded → done with the message', () => {
    const s = moderationSheetReducer(moderationSheetReducer(open(), { type: 'submit' }), { type: 'succeeded', message: 'Report bhej diya gaya' });
    expect(s).toMatchObject({ mode: 'done', doneMessage: 'Report bhej diya gaya', phase: 'idle' });
  });

  it("pick('block') clears error; reset → initial", () => {
    const err = moderationSheetReducer(open(), { type: 'failed', message: 'x' });
    const b = moderationSheetReducer(err, { type: 'pick', mode: 'block' });
    expect(b).toMatchObject({ mode: 'block', error: null, phase: 'idle' });
    expect(moderationSheetReducer(b, { type: 'reset' })).toEqual(initialModerationSheetState);
  });

  it('note is capped at 500', () => {
    expect(moderationSheetReducer(open(), { type: 'setNote', note: 'a'.repeat(600) }).note).toHaveLength(500);
  });
});
