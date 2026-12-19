import { isCleanIntentStart, lastTemplate } from '../aiIntentStart';

const q = (slotId: string, inputType = 'choice') => ({ messageType: 'system', template: { slotId, inputType } });
const greet = { messageType: 'system' };
const answer = { messageType: 'text' };

describe('lastTemplate', () => {
  test('returns the newest system template', () => {
    expect(lastTemplate([q('intent'), answer, q('city')])?.slotId).toBe('city');
  });
  test('undefined when no template', () => {
    expect(lastTemplate([greet, answer])).toBeUndefined();
  });
});

describe('isCleanIntentStart', () => {
  test('a lone intent question is a clean start', () => {
    expect(isCleanIntentStart([q('intent')])).toBe(true);
  });
  test('greeting plus intent question is still clean', () => {
    expect(isCleanIntentStart([greet, q('intent')])).toBe(true);
  });
  test('empty conversation is not clean (nothing to answer yet)', () => {
    expect(isCleanIntentStart([])).toBe(false);
  });
  test('mid-flow (city question) needs a reset', () => {
    expect(isCleanIntentStart([q('intent'), answer, q('city')])).toBe(false);
  });
  test('old answers above a fresh intent question need a reset', () => {
    // This is the bug: the chip used to answer here and the old chat stayed visible.
    expect(isCleanIntentStart([q('intent'), answer, q('budget'), answer, q('intent')])).toBe(false);
  });
  test('old results / actions tray above a fresh intent question need a reset', () => {
    expect(isCleanIntentStart([q('done', 'results'), q('done', 'actions'), q('intent')])).toBe(false);
  });
});
