import { cardProjectIdOf, inventoryCardKind } from '../inventoryCardKind';

describe('cardProjectIdOf', () => {
  it('reads a string id, a populated _id or id, and falls back to the room project', () => {
    expect(cardProjectIdOf('p1')).toBe('p1');
    expect(cardProjectIdOf({ _id: 'p2' })).toBe('p2');
    expect(cardProjectIdOf({ id: 'p3' })).toBe('p3');
    expect(cardProjectIdOf(undefined, 'room-p')).toBe('room-p');
    expect(cardProjectIdOf(undefined)).toBe('');
  });
});

describe('inventoryCardKind', () => {
  it('is uploaded when linked and the project has a group', () => {
    expect(inventoryCardKind('p1', new Set(['p1']))).toBe('uploaded');
  });
  it('is posted when linked but the project has no group', () => {
    expect(inventoryCardKind('p1', new Set(['p2']))).toBe('posted');
  });
  it('is posted when there is no project', () => {
    expect(inventoryCardKind('', new Set(['p1']))).toBe('posted');
    expect(inventoryCardKind('')).toBe('posted');
  });
  it('treats every linked card as having a group when the set is absent', () => {
    expect(inventoryCardKind('p1')).toBe('uploaded');
  });
});
