// visitingCard.ts imports publicCardUrl from cardImage, whose native modules
// jest does not transform, so they are mocked exactly as in cardImage.test.ts.
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn(async () => 'file:///tmp/card.png') }), { virtual: true });
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-file-system', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { UTF8: 'utf8' },
  writeAsStringAsync: jest.fn(async () => undefined),
}));
import {
  CARD_NOT_LIVE_MESSAGE, cardDataFromSnapshot, isCardIncomplete, telUrl, visitingCardSendError, visitingCardView,
} from '../visitingCard';
import { buildVCard } from '../../cardImage';
import type { GroupVisitingCard } from '../../api';

const snap = (over: Partial<GroupVisitingCard> = {}): GroupVisitingCard => ({
  code: 'rahul-sharma-ab12',
  template: 'dark',
  name: 'Rahul Sharma',
  designation: 'Founder',
  companyName: 'Sharma Estates',
  phone: '98765 43210',
  verified: true,
  published: true,
  ...over,
});

describe('telUrl', () => {
  it('keeps digits and a leading plus', () => {
    expect(telUrl('98765 43210')).toBe('tel:9876543210');
    expect(telUrl('+91 98765-43210')).toBe('tel:+919876543210');
  });
  it('is empty without a number', () => {
    expect(telUrl('')).toBe('');
    expect(telUrl(null)).toBe('');
  });
});

describe('visitingCardView', () => {
  it('builds the wa.me link with 91 for a 10-digit number', () => {
    expect(visitingCardView(snap()).waHref).toBe('https://wa.me/919876543210');
  });
  it('passes a 12-digit number through unchanged', () => {
    expect(visitingCardView(snap({ phone: '919876543210' })).waHref).toBe('https://wa.me/919876543210');
  });
  it('has no WhatsApp/Call link without a phone', () => {
    const v = visitingCardView(snap({ phone: null }));
    expect(v.waHref).toBeNull();
    expect(v.telHref).toBe('');
  });
  it('draws initials, subtitle and the verified flag', () => {
    const v = visitingCardView(snap());
    expect(v.initials).toBe('RS');
    expect(v.subtitle).toBe('Founder · Sharma Estates');
    expect(v.verified).toBe(true);
  });
  it('drops empty subtitle parts', () => {
    expect(visitingCardView(snap({ designation: null })).subtitle).toBe('Sharma Estates');
    expect(visitingCardView(snap({ designation: null, companyName: '' })).subtitle).toBe('');
  });
  it('offers the public link only when published and coded', () => {
    expect(visitingCardView(snap()).publicUrl).toBe('https://homeintown.in/card/rahul-sharma-ab12');
    expect(visitingCardView(snap({ published: false })).publicUrl).toBeNull();
    expect(visitingCardView(snap({ code: null })).publicUrl).toBeNull();
  });
  it('prefers a safe logo, then photo, and drops unsafe schemes', () => {
    expect(visitingCardView(snap({ logoUrl: 'javascript:alert(1)', photoUrl: 'https://cdn.x/p.jpg' })).imageUrl).toBe('https://cdn.x/p.jpg');
    expect(visitingCardView(snap({ logoUrl: 'https://cdn.x/l.png', photoUrl: 'https://cdn.x/p.jpg' })).imageUrl).toBe('https://cdn.x/l.png');
    expect(visitingCardView(snap({ logoUrl: 'intent://x' })).imageUrl).toBeNull();
  });
  it('falls back to the sender name, then "Contact"', () => {
    expect(visitingCardView(snap({ name: '' }), 'Amit').name).toBe('Amit');
    expect(visitingCardView(undefined).name).toBe('Contact');
  });
});

describe('cardDataFromSnapshot', () => {
  it('fills every missing field with null and fixes a bad template', () => {
    const c = cardDataFromSnapshot({ name: 'A', template: 'neon' as any });
    expect(c.template).toBe('classic');
    expect(c.email).toBeNull();
    expect(c.social).toEqual({ instagram: null, facebook: null, youtube: null });
    expect(c.address).toEqual({ line: null, city: null, state: null, pinCode: null });
    expect(c.verified).toBe(false);
    expect(c.published).toBe(false);
    expect(c.phone).toBe('');
  });
  it('keeps a valid template and produces a vCard the existing builder accepts', () => {
    const c = cardDataFromSnapshot(snap());
    expect(c.template).toBe('dark');
    const v = buildVCard(c);
    expect(v).toContain('FN:Rahul Sharma');
    expect(v).toContain('TEL;TYPE=CELL:98765 43210');
  });
});

describe('isCardIncomplete', () => {
  it('flags a card missing designation or company', () => {
    expect(isCardIncomplete({ designation: 'Founder', companyName: 'X' })).toBe(false);
    expect(isCardIncomplete({ designation: '', companyName: 'X' })).toBe(true);
    expect(isCardIncomplete({ designation: 'Founder', companyName: null })).toBe(true);
    expect(isCardIncomplete(null)).toBe(true);
  });
});

describe('visitingCardSendError', () => {
  it('maps the not-deployed 500 enum error to the "not live" message', () => {
    const err = { status: 500, message: 'GroupMessage validation failed: messageType: `visiting_card` is not a valid enum value for path `messageType`.' };
    expect(visitingCardSendError(err)).toBe(CARD_NOT_LIVE_MESSAGE);
  });
  it('maps 404 to the "not live" message', () => {
    expect(visitingCardSendError({ status: 404, message: 'Not found' })).toBe(CARD_NOT_LIVE_MESSAGE);
  });
  it('shows the server reason for 400 and 403', () => {
    expect(visitingCardSendError({ status: 400, message: 'Visiting cards can only be shared in builder or project groups' }))
      .toBe('Visiting cards can only be shared in builder or project groups');
    expect(visitingCardSendError({ status: 403, message: 'Not a member of this room' })).toBe('Not a member of this room');
  });
  it('falls back to the generic line for network errors and other 500s', () => {
    expect(visitingCardSendError(new TypeError('Network request failed'))).toBe('Message not sent. Check your connection and try again.');
    expect(visitingCardSendError({ status: 500, message: 'boom' })).toBe('Message not sent. Check your connection and try again.');
  });
});
