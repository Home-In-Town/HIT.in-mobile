import { parseIsoDate, startOfToday, toIsoDate } from '../visitDate';

describe('toIsoDate', () => {
  it('zero-pads month and day', () => {
    expect(toIsoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
  it('handles month boundaries from local fields', () => {
    expect(toIsoDate(new Date(2026, 10, 1, 0, 0, 0))).toBe('2026-11-01');
    expect(toIsoDate(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
  });
});

describe('parseIsoDate', () => {
  it('parses a valid date to local midnight', () => {
    const d = parseIsoDate('2026-03-09')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 2, 9, 0]);
  });
  it('rejects invalid strings', () => {
    for (const s of ['', '2026-3-9', '09-03-2026', '2026-02-30', '2026-13-01', 'abc', null, undefined]) {
      expect(parseIsoDate(s as any)).toBeNull();
    }
  });
  it('round-trips', () => {
    expect(toIsoDate(parseIsoDate('2027-02-28')!)).toBe('2027-02-28');
  });
});

describe('startOfToday', () => {
  it('drops the time part', () => {
    const d = startOfToday(new Date(2026, 5, 15, 17, 45, 10));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 5, 15, 0, 0]);
  });
});