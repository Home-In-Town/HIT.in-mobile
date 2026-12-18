import { initialsOf, senderColor, SENDER_COLORS } from '../senderStyle';

describe('senderColor', () => {
  it('is stable for the same seed and always from the palette', () => {
    expect(senderColor('user-1')).toBe(senderColor('user-1'));
    expect(SENDER_COLORS).toContain(senderColor('user-1'));
    expect(SENDER_COLORS).toContain(senderColor(''));
  });
  it('keeps the original brokerColor hash result', () => {
    // djb2 of 'a' = 5381*33 + 97 = 177670; 177670 % 8 = 6
    expect(senderColor('a')).toBe(SENDER_COLORS[6]);
  });
});

describe('initialsOf', () => {
  it('uses first and last word', () => {
    expect(initialsOf('Aniket Sharma')).toBe('AS');
    expect(initialsOf('  aniket   kumar  sharma ')).toBe('AS');
  });
  it('handles a single name', () => {
    expect(initialsOf('aniket')).toBe('A');
  });
  it('handles empty input', () => {
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('   ')).toBe('?');
    expect(initialsOf(undefined as any)).toBe('?');
  });
  it('does not split an emoji into a lone surrogate', () => {
    expect(initialsOf('😀 Sam')).toBe('😀S');
  });
});
