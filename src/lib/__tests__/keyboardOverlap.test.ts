import { keyboardOverlap } from '../keyboardOverlap';

describe('keyboardOverlap', () => {
  it('returns the covered height when the keyboard overlaps the container', () => {
    expect(keyboardOverlap(800, 500)).toBe(300);
  });

  it('returns 0 when the keyboard is below the container', () => {
    expect(keyboardOverlap(400, 500)).toBe(0);
  });

  it('returns 0 when the window was already resized so the container ends at the keyboard', () => {
    expect(keyboardOverlap(500, 500)).toBe(0);
  });

  it('returns 0 for non-finite input', () => {
    expect(keyboardOverlap(NaN, 500)).toBe(0);
    expect(keyboardOverlap(800, NaN)).toBe(0);
    expect(keyboardOverlap(undefined as unknown as number, 500)).toBe(0);
    expect(keyboardOverlap(Infinity, 500)).toBe(0);
  });
});
