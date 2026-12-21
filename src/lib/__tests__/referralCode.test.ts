import { extractReferralCode, normalizeReferralCode } from '../referralCode';

describe('normalizeReferralCode', () => {
  test('trims and uppercases a valid code', () => {
    expect(normalizeReferralCode(' hit-abc234 ')).toBe('HIT-ABC234');
  });
  test('accepts the longer timestamp fallback code', () => {
    expect(normalizeReferralCode('HIT-LX9K2M7Q')).toBe('HIT-LX9K2M7Q');
  });
  test('rejects junk', () => {
    expect(normalizeReferralCode('hello')).toBe('');
    expect(normalizeReferralCode('HIT-')).toBe('');
    expect(normalizeReferralCode('HIT-AB<script>')).toBe('');
    expect(normalizeReferralCode(undefined)).toBe('');
  });
});

describe('extractReferralCode', () => {
  test('bare code', () => {
    expect(extractReferralCode('hit-abc234')).toBe('HIT-ABC234');
  });
  test('App Link URL', () => {
    expect(extractReferralCode('https://www.homeintown.in/join?ref=HIT-ABC234')).toBe('HIT-ABC234');
  });
  test('App Link URL with other params and encoded value', () => {
    expect(extractReferralCode('https://www.homeintown.in/join?utm=wa&ref=HIT%2DABC234')).toBe('HIT-ABC234');
  });
  test('Play Install Referrer string', () => {
    expect(extractReferralCode('ref=HIT-ABC234&utm_source=homeintown&utm_medium=join')).toBe('HIT-ABC234');
  });
  test('double-encoded Play referrer', () => {
    expect(extractReferralCode('ref%3DHIT-ABC234%26utm_source%3Dhomeintown')).toBe('HIT-ABC234');
  });
  test('organic install referrer has no code', () => {
    expect(extractReferralCode('utm_source=google-play&utm_medium=organic')).toBe('');
  });
  test('empty / non-string', () => {
    expect(extractReferralCode('')).toBe('');
    expect(extractReferralCode(null)).toBe('');
  });
});
