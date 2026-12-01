import { isWideCard, panClearOfCard, pickSelection, WIDE_BREAKPOINT } from '../plotMapCard';

describe('pickSelection', () => {
  it('a plot opens the card, tapping another updates it, empty map closes it', () => {
    expect(pickSelection('p1')).toEqual({ selectedId: 'p1', open: true });
    expect(pickSelection('p2')).toEqual({ selectedId: 'p2', open: true });
    expect(pickSelection(null)).toEqual({ selectedId: null, open: false });
  });
});

describe('isWideCard', () => {
  it('docks to the side only on wide windows', () => {
    expect(isWideCard(WIDE_BREAKPOINT - 1)).toBe(false);
    expect(isWideCard(WIDE_BREAKPOINT)).toBe(true);
  });
});

describe('panClearOfCard', () => {
  const view = { w: 400, h: 700 };
  it('does nothing when the plot is above the card', () => {
    expect(panClearOfCard({ left: 50, top: 100, right: 120, bottom: 160 }, view, { bottom: 240, right: 0 })).toEqual({ dx: 0, dy: 0 });
  });
  it('pans a plot under the card up into the free area', () => {
    const r = panClearOfCard({ left: 50, top: 500, right: 120, bottom: 560 }, view, { bottom: 240, right: 0 });
    expect(r.dy).toBe(700 - 240 - 12 - 560);
    expect(r.dx).toBe(0);
  });
  it('pans left when the side card covers the plot', () => {
    const r = panClearOfCard({ left: 400, top: 100, right: 460, bottom: 160 }, { w: 600, h: 700 }, { bottom: 0, right: 352 });
    expect(r.dx).toBe(600 - 352 - 12 - 460);
    expect(r.dy).toBe(0);
  });
  it('keeps the top edge visible when the plot is taller than the free area', () => {
    const r = panClearOfCard({ left: 50, top: 100, right: 120, bottom: 900 }, view, { bottom: 240, right: 0 });
    expect(100 + r.dy).toBe(12);
  });
});
