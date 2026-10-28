// UGC moderation: the canonical deletion text (design §8.5) stays complete and
// keeps the facts the backend table depends on.
import { DELETED_ITEMS, KEPT_ITEMS, TIMELINE_ITEMS } from '../accountDeletionText';

describe('accountDeletionText', () => {
  it('every item has non-empty hi and en', () => {
    for (const item of [...DELETED_ITEMS, ...KEPT_ITEMS, ...TIMELINE_ITEMS]) {
      expect(item.hi.trim().length).toBeGreaterThan(0);
      expect(item.en.trim().length).toBeGreaterThan(0);
    }
    expect(DELETED_ITEMS).toHaveLength(6);
    expect(KEPT_ITEMS).toHaveLength(7);
    expect(TIMELINE_ITEMS).toHaveLength(3);
  });

  it('deleted list says projects are unpublished; kept list mentions 1:1 and storage', () => {
    expect(DELETED_ITEMS.map(i => i.en).join(' ')).toMatch(/unpublished/);
    const kept = KEPT_ITEMS.map(i => `${i.hi} ${i.en}`).join(' ');
    expect(kept).toMatch(/1:1/);
    expect(kept).toMatch(/storage/);
    expect(TIMELINE_ITEMS[2].en).toMatch(/30 days/);
  });
});
