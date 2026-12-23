import { parsePushTap } from '../pushRoute';

const ID = '64b7f0c2a1b2c3d4e5f60718';

describe('parsePushTap', () => {
  it('maps a group message push to its room', () => {
    expect(parsePushTap({ type: 'group_message', roomId: ID, isUniversal: '0' })).toEqual({ roomId: ID, isUniversal: false });
  });

  it('flags the universal room so the app picks the Lead Match tab', () => {
    expect(parsePushTap({ type: 'group_message', roomId: ID, isUniversal: '1' })?.isUniversal).toBe(true);
  });

  it('treats a missing isUniversal as a normal room', () => {
    expect(parsePushTap({ type: 'group_message', roomId: ID })?.isUniversal).toBe(false);
  });

  it('ignores other push types and malformed data', () => {
    expect(parsePushTap({ type: 'something_else', roomId: ID })).toBeNull();
    expect(parsePushTap({ type: 'group_message' })).toBeNull();
    expect(parsePushTap({ type: 'group_message', roomId: 'not-an-id' })).toBeNull();
    expect(parsePushTap({ type: 'group_message', roomId: 123 })).toBeNull();
    expect(parsePushTap(null)).toBeNull();
    expect(parsePushTap('x')).toBeNull();
  });

  it('rejects an id that is not exactly 24 hex characters', () => {
    expect(parsePushTap({ type: 'group_message', roomId: `${ID}0` })).toBeNull();
    expect(parsePushTap({ type: 'group_message', roomId: '../../etc' })).toBeNull();
  });
});
