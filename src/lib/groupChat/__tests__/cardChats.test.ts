import { cardChatMode, cardChatsLabel, cardChatContextLine, createCardChatCountStore } from '../cardChats';

const base = { chatVariant: true, kind: 'posted', senderId: 'u2', meId: 'u1', hasHandler: true };

describe('cardChatMode', () => {
  it('start on someone else\'s posted card', () => expect(cardChatMode(base)).toBe('start'));
  it('list on own card', () => expect(cardChatMode({ ...base, senderId: 'u1' })).toBe('list'));
  it('none outside chat variant, for uploaded, empty sender, no handler', () => {
    expect(cardChatMode({ ...base, chatVariant: false })).toBe('none');
    expect(cardChatMode({ ...base, kind: 'uploaded' })).toBe('none');
    expect(cardChatMode({ ...base, senderId: '' })).toBe('none');
    expect(cardChatMode({ ...base, hasHandler: false })).toBe('none');
  });
});

describe('cardChatsLabel', () => {
  it('plain Chats for start and unknown count', () => {
    expect(cardChatsLabel('start')).toBe('Chats');
    expect(cardChatsLabel('list')).toBe('Chats');
  });
  it('Chats (N) once known, including 0', () => {
    expect(cardChatsLabel('list', 3)).toBe('Chats (3)');
    expect(cardChatsLabel('list', 0)).toBe('Chats (0)');
  });
});

describe('cardChatContextLine', () => {
  it('joins all parts', () => {
    expect(cardChatContextLine({ title: '2BHK Flat', location: 'Besa, Nagpur', priceLabel: '₹56L' }))
      .toBe('Is property ke baare mein: 2BHK Flat - Besa, Nagpur, ₹56L');
  });
  it('omits empty parts', () => {
    expect(cardChatContextLine({ title: '2BHK Flat', location: '', priceLabel: '' })).toBe('Is property ke baare mein: 2BHK Flat');
    expect(cardChatContextLine({ title: 'X', location: '', priceLabel: '₹1Cr' })).toBe('Is property ke baare mein: X, ₹1Cr');
  });
  it('empty for nothing', () => {
    expect(cardChatContextLine(undefined)).toBe('');
    expect(cardChatContextLine({})).toBe('');
  });
});

describe('createCardChatCountStore', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('coalesces same-tick requests into one call and caches', async () => {
    const fetchCounts = jest.fn(async (ids: string[]) => ({ a: 2 } as Record<string, number>));
    const s = createCardChatCountStore(fetchCounts);
    const ps = [s.get('a'), s.get('b'), s.get('a')];
    jest.runAllTimers();
    expect(await Promise.all(ps)).toEqual([2, 0, 2]);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
    expect(fetchCounts.mock.calls[0][0].sort()).toEqual(['a', 'b']);
    expect(s.peek('a')).toBe(2);
    await s.get('a');
    expect(fetchCounts).toHaveBeenCalledTimes(1);
  });

  it('chunks at 100', async () => {
    const fetchCounts = jest.fn(async () => ({} as Record<string, number>));
    const s = createCardChatCountStore(fetchCounts);
    const ps = Array.from({ length: 250 }, (_, i) => s.get('m' + i));
    jest.runAllTimers();
    await Promise.all(ps);
    expect(fetchCounts.mock.calls.map((c: any) => c[0].length)).toEqual([100, 100, 50]);
  });

  it('expires after 30 s and refetches', async () => {
    const fetchCounts = jest.fn(async () => ({ a: 1 } as Record<string, number>));
    const s = createCardChatCountStore(fetchCounts);
    const p = s.get('a');
    jest.runAllTimers();
    await p;
    jest.setSystemTime(Date.now() + 31_000);
    const p2 = s.get('a');
    jest.runAllTimers();
    await p2;
    expect(fetchCounts).toHaveBeenCalledTimes(2);
  });

  it('invalidate drops the cache and notifies subscribers; unsubscribe stops it', async () => {
    const fetchCounts = jest.fn(async () => ({ a: 1 } as Record<string, number>));
    const s = createCardChatCountStore(fetchCounts);
    const p = s.get('a');
    jest.runAllTimers();
    await p;
    const fn = jest.fn();
    const off = s.subscribe(fn);
    s.invalidate(['a']);
    expect(s.peek('a')).toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    s.invalidate();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a failed fetch resolves undefined, is not cached, and does not notify or loop', async () => {
    const fetchCounts = jest.fn(async () => { throw new Error('404'); });
    const s = createCardChatCountStore(fetchCounts as any);
    // Mirrors PostedCardActions: re-pull whenever notified with nothing cached.
    const pull = () => { void s.get('a'); };
    s.subscribe(() => { if (s.peek('a') === undefined) pull(); });
    const p = s.get('a');
    jest.runAllTimers();
    expect(await p).toBeUndefined();
    expect(s.peek('a')).toBeUndefined();
    for (let i = 0; i < 5; i++) { jest.runAllTimers(); await Promise.resolve(); }
    expect(fetchCounts).toHaveBeenCalledTimes(1);
  });
});