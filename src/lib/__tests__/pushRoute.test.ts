import { parsePushTap, resolvePushTap } from '../pushRoute';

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

describe('resolvePushTap', () => {
  it('opens the group for a group message', () => {
    expect(resolvePushTap({ type: 'group_message', roomId: ID, isUniversal: '0' })).toEqual({ kind: 'room', roomId: ID, isUniversal: false });
  });

  it('sends lead events to the CRM tab and referral progress too', () => {
    for (const type of ['lead_assigned', 'lead_stage_change', 'lead_follow_up', 'referral']) {
      expect(resolvePushTap({ type })).toEqual({ kind: 'tab', tab: 'crm' });
    }
  });

  it('sends matches to the Lead Match tab', () => {
    for (const type of ['lead_match', 'property_match', 'new_listing']) {
      expect(resolvePushTap({ type })).toEqual({ kind: 'tab', tab: 'leadmatch' });
    }
  });

  it('opens chats for 1:1 chat messages', () => {
    expect(resolvePushTap({ type: 'chat_message' })).toEqual({ kind: 'screen', path: '/(dashboard)/chat' });
    expect(resolvePushTap({ type: 'new_chat_message' })).toEqual({ kind: 'screen', path: '/(dashboard)/chat' });
  });

  it('falls back to the Notifications screen for any other or future type', () => {
    expect(resolvePushTap({ type: 'plot_booking_approved' })).toEqual({ kind: 'screen', path: '/(dashboard)/notifications' });
    expect(resolvePushTap({ type: 'brand_new_server_type' })).toEqual({ kind: 'screen', path: '/(dashboard)/notifications' });
    // A group push whose room id is unusable still lands somewhere sensible.
    expect(resolvePushTap({ type: 'group_message', roomId: 'bad' })).toEqual({ kind: 'screen', path: '/(dashboard)/notifications' });
  });

  it('does nothing for a push with no type or no data', () => {
    expect(resolvePushTap({})).toBeNull();
    expect(resolvePushTap(null)).toBeNull();
    expect(resolvePushTap({ type: 123 })).toBeNull();
  });
});
